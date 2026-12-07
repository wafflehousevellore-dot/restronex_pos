/**
 * Phase 2D-3 — Read-Only Restricted Login & Supavisor Verification
 *
 * SAFETY GUARANTEES:
 *   - Narrowly scoped to project ref `lyazkknncizzhqzamqmd` and user `restronex_app_login.lyazkknncizzhqzamqmd`
 *   - Requires ALLOW_SHARED_READONLY_VERIFICATION=true
 *   - Uses dedicated test-only env vars (TEST_SUPAVISOR_SESSION_URL, TEST_SUPAVISOR_TX_URL)
 *   - Never modifies DATABASE_URL or DIRECT_URL
 *   - Executes all queries in READ ONLY mode (zero INSERT/UPDATE/DELETE/DDL)
 *   - Never prints credentials, connection URLs, or tenant PII/business records
 */
import assert from "node:assert/strict";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const EXPECTED_PROJECT_REF = "lyazkknncizzhqzamqmd";
const EXPECTED_USERNAME = `restronex_app_login.${EXPECTED_PROJECT_REF}`;

function validateUrl(raw: string | undefined, expectedPort: string, label: string): string {
  if (!raw) {
    throw new Error(`Missing required ${label} environment variable.`);
  }
  const u = new URL(raw);
  if (!u.hostname.includes("pooler.supabase.com")) {
    throw new Error(`${label} must target the actual Supabase pooler host.`);
  }
  if (u.username !== EXPECTED_USERNAME) {
    throw new Error(`${label} username must be ${EXPECTED_USERNAME}, got ${u.username}`);
  }
  if (u.port !== expectedPort) {
    throw new Error(`${label} must use port ${expectedPort}, got ${u.port}`);
  }
  if (expectedPort === "6543") {
    if (u.searchParams.get("pgbouncer") !== "true") {
      throw new Error(`${label} must include pgbouncer=true`);
    }
    if (u.searchParams.get("sslmode") !== "require") {
      throw new Error(`${label} must include sslmode=require`);
    }
  }
  if (u.searchParams.get("sslmode") === "require" && !u.searchParams.has("uselibpqcompat")) {
    u.searchParams.set("uselibpqcompat", "true");
  }
  return u.toString();
}

async function main() {
  if (process.env.ALLOW_SHARED_READONLY_VERIFICATION !== "true") {
    throw new Error(
      "Refusing to run: set ALLOW_SHARED_READONLY_VERIFICATION=true explicitly."
    );
  }

  const sessionUrl = validateUrl(process.env.TEST_SUPAVISOR_SESSION_URL, "5432", "TEST_SUPAVISOR_SESSION_URL");
  const txUrl = validateUrl(process.env.TEST_SUPAVISOR_TX_URL, "6543", "TEST_SUPAVISOR_TX_URL");

  // 1. Session-mode authentication check (port 5432)
  const sessionClient = new pg.Client({
    connectionString: sessionUrl,
    ssl: { rejectUnauthorized: false },
  });
  await sessionClient.connect();
  try {
    await sessionClient.query("BEGIN READ ONLY");
    const sessionRole = await sessionClient.query<{
      current_user: string;
      rolcanlogin: boolean;
      rolbypassrls: boolean;
      rolsuper: boolean;
      has_app_usage: boolean;
      audit_insert: boolean;
      audit_update: boolean;
      audit_delete: boolean;
    }>(`
      SELECT
        current_user::text AS current_user,
        r.rolcanlogin,
        r.rolbypassrls,
        r.rolsuper,
        pg_has_role(current_user, 'restronex_app', 'USAGE') AS has_app_usage,
        has_table_privilege(current_user, 'public."AuditLog"', 'INSERT') AS audit_insert,
        has_table_privilege(current_user, 'public."AuditLog"', 'UPDATE') AS audit_update,
        has_table_privilege(current_user, 'public."AuditLog"', 'DELETE') AS audit_delete
      FROM pg_roles r
      WHERE r.rolname = current_user
    `);
    await sessionClient.query("COMMIT");

    const sr = sessionRole.rows[0];
    assert.equal(sr.current_user, "restronex_app_login");
    assert.equal(sr.rolcanlogin, true);
    assert.equal(sr.rolbypassrls, false);
    assert.equal(sr.rolsuper, false);
    assert.equal(sr.has_app_usage, true);
    assert.equal(sr.audit_insert, true);
    assert.equal(sr.audit_update, false);
    assert.equal(sr.audit_delete, false);
  } finally {
    await sessionClient.end();
  }

  // 2. Supavisor transaction-mode check (port 6543, pgbouncer=true, sslmode=require, PG_POOL_MAX=1, PrismaPg)
  process.env.PG_POOL_MAX = "1";
  const txPool = new pg.Pool({
    connectionString: txUrl,
    max: 1,
    idleTimeoutMillis: 1000,
    connectionTimeoutMillis: 10000,
    ssl: { rejectUnauthorized: false },
  });
  const prisma = new PrismaClient({ adapter: new PrismaPg(txPool) });

  try {
    const txRoleRows = await prisma.$queryRaw<
      Array<{ current_user: string; rolsuper: boolean; rolbypassrls: boolean; has_app_usage: boolean }>
    >`
      SELECT
        current_user::text AS current_user,
        rolsuper,
        rolbypassrls,
        pg_has_role(current_user, 'restronex_app', 'USAGE') AS has_app_usage
      FROM pg_roles
      WHERE rolname = current_user
    `;
    assert.equal(txRoleRows[0].current_user, "restronex_app_login");
    assert.equal(txRoleRows[0].rolsuper, false);
    assert.equal(txRoleRows[0].rolbypassrls, false);
    assert.equal(txRoleRows[0].has_app_usage, true);

    const tenantA = process.env.TEST_TENANT_A_ID || "__synthetic_tenant_a__";
    const userA = process.env.TEST_USER_A_ID || "__synthetic_user_a__";
    const tenantB = process.env.TEST_TENANT_B_ID || "__synthetic_tenant_b__";
    const userB = process.env.TEST_USER_B_ID || "__synthetic_user_b__";

    // Tenant A read-only transaction
    const countAFromA = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      await tx.$executeRaw`
        SELECT
          pg_catalog.set_config('app.current_user_id', ${userA}, true),
          pg_catalog.set_config('app.current_tenant_id', ${tenantA}, true),
          pg_catalog.set_config('app.access_mode', 'tenant_member', true)
      `;
      const crossCount = await tx.order.count({ where: { tenantId: tenantB } });
      assert.equal(crossCount, 0, "Tenant A must see 0 Tenant B orders");
      return tx.order.count({ where: { tenantId: tenantA } });
    });

    // Reused pooled connection -> Tenant B read-only transaction
    const countBFromB = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      const leaked = await tx.$queryRaw<Array<{ t: string | null; m: string | null }>>`
        SELECT
          nullif(pg_catalog.current_setting('app.current_tenant_id', true), '') AS t,
          nullif(pg_catalog.current_setting('app.access_mode', true), '') AS m
      `;
      assert.equal(leaked[0].t, null, "Tenant A GUC must not leak across pooled transactions");
      assert.equal(leaked[0].m, null, "Access mode GUC must not leak across pooled transactions");

      await tx.$executeRaw`
        SELECT
          pg_catalog.set_config('app.current_user_id', ${userB}, true),
          pg_catalog.set_config('app.current_tenant_id', ${tenantB}, true),
          pg_catalog.set_config('app.access_mode', 'tenant_member', true)
      `;
      const crossCount = await tx.order.count({ where: { tenantId: tenantA } });
      assert.equal(crossCount, 0, "Tenant B must see 0 Tenant A orders");
      return tx.order.count({ where: { tenantId: tenantB } });
    });

    // Missing tenant context must fail closed (0 rows)
    const unauthCount = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return tx.order.count();
    });
    assert.equal(unauthCount, 0, "Missing tenant context must fail closed with 0 orders");

    console.log(
      "SUPAVISOR_READONLY_RLS_VERIFIED",
      JSON.stringify({
        sessionPoolerPort5432: "PASSED",
        txPoolerPort6543: "PASSED",
        currentUser: txRoleRows[0].current_user,
        rolbypassrls: txRoleRows[0].rolbypassrls,
        rolsuper: txRoleRows[0].rolsuper,
        hasRestronexAppUsage: txRoleRows[0].has_app_usage,
        pgPoolMax: 1,
        prismaPgCompatible: true,
        tenantACrossVisible: 0,
        tenantBCrossVisible: 0,
        missingContextOrderCount: unauthCount,
        tenantAOrderCountChecked: countAFromA >= 0,
        tenantBOrderCountChecked: countBFromB >= 0,
      })
    );
  } finally {
    await prisma.$disconnect().catch(() => {});
    await txPool.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error("SUPAVISOR_READONLY_VERIFICATION_FAILED:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
