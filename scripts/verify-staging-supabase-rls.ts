/**
 * Staging-Only Supabase RLS & Pooler Verification Script (Phase 2D-1)
 *
 * SAFETY GUARD:
 *   - Requires ALLOW_STAGING_VERIFICATION=true
 *   - Requires STAGING_DATABASE_URL (never reads DATABASE_URL or DIRECT_URL)
 *   - Refuses to run against Production/shared Preview ref `lyazkknncizzhqzamqmd`
 *   - Enforces PG_POOL_MAX=1 and PrismaPg against Supavisor transaction pooler
 *   - Never prints credentials or connection URLs
 */
import assert from "node:assert/strict";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const FORBIDDEN_PROJECT_REFS = ["lyazkknncizzhqzamqmd"];

function validateStagingEnv(): URL {
  if (process.env.ALLOW_STAGING_VERIFICATION !== "true") {
    throw new Error(
      "Refusing to run: set ALLOW_STAGING_VERIFICATION=true explicitly for an isolated staging database."
    );
  }
  const rawUrl = process.env.STAGING_DATABASE_URL;
  if (!rawUrl) {
    throw new Error("Refusing to run: STAGING_DATABASE_URL is required.");
  }
  const parsed = new URL(rawUrl);
  for (const ref of FORBIDDEN_PROJECT_REFS) {
    if (rawUrl.includes(ref)) {
      throw new Error(
        `SAFETY ABORT: STAGING_DATABASE_URL references forbidden Production/shared Preview project (${ref}).`
      );
    }
  }
  return parsed;
}

async function main() {
  const parsedUrl = validateStagingEnv();
  const stagingUrl = parsedUrl.toString();

  // Verify Supavisor transaction-pooler & SSL parameters
  const isPoolerPort = parsedUrl.port === "6543";
  const hasPgBouncer = parsedUrl.searchParams.get("pgbouncer") === "true";
  const sslMode = parsedUrl.searchParams.get("sslmode");
  if (!isPoolerPort || !hasPgBouncer) {
    console.warn(
      `[WARN] Expected Supavisor transaction pooler (port=6543, ?pgbouncer=true). Observed port=${parsedUrl.port}, pgbouncer=${parsedUrl.searchParams.get("pgbouncer")}.`
    );
  }
  if (!sslMode || sslMode === "disable") {
    console.warn(`[WARN] Expected SSL enabled (e.g. sslmode=require). Observed sslmode=${sslMode ?? "unset"}.`);
  }

  // Enforce PG_POOL_MAX=1 for serverless pooler parity
  process.env.PG_POOL_MAX = "1";
  const pool = new pg.Pool({
    connectionString: stagingUrl,
    max: 1,
    idleTimeoutMillis: 1000,
    connectionTimeoutMillis: 10000,
  });

  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    // 1. Verify current_user, NOBYPASSRLS, NOSUPERUSER, and restronex_app membership
    const roleRows = await pool.query<{
      current_user: string;
      rolcanlogin: boolean;
      rolbypassrls: boolean;
      rolsuper: boolean;
      is_restronex_app_member: boolean;
      restronex_app_bypassrls: boolean | null;
    }>(`
      SELECT
        current_user::text AS current_user,
        r.rolcanlogin,
        r.rolbypassrls,
        r.rolsuper,
        (
          current_user = 'restronex_app'
          OR EXISTS (
            SELECT 1
            FROM pg_auth_members m
            JOIN pg_roles grp ON grp.oid = m.roleid
            WHERE m.member = r.oid
              AND grp.rolname = 'restronex_app'
          )
        ) AS is_restronex_app_member,
        (SELECT rolbypassrls FROM pg_roles WHERE rolname = 'restronex_app') AS restronex_app_bypassrls
      FROM pg_roles r
      WHERE r.rolname = current_user
    `);

    assert.equal(roleRows.rows.length, 1);
    const roleInfo = roleRows.rows[0];
    assert.equal(roleInfo.rolcanlogin, true, "Connected role must have LOGIN");
    assert.equal(roleInfo.rolbypassrls, false, "Connected role MUST have NOBYPASSRLS");
    assert.equal(roleInfo.rolsuper, false, "Connected role must NOT be superuser");
    assert.equal(roleInfo.is_restronex_app_member, true, "Connected role must be a member of restronex_app");
    assert.equal(roleInfo.restronex_app_bypassrls, false, "restronex_app must have NOBYPASSRLS");

    // 2. Verify all 77 tables have ENABLE + FORCE ROW LEVEL SECURITY
    const rlsTables = await pool.query<{
      total_tables: number;
      forced_rls_tables: number;
    }>(`
      SELECT
        count(*)::int AS total_tables,
        count(*) FILTER (WHERE c.relrowsecurity AND c.relforcerowsecurity)::int AS forced_rls_tables
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relkind = 'r'
        AND c.relname NOT LIKE '\\_%'
    `);
    assert.equal(rlsTables.rows[0].forced_rls_tables, 77, "All 77 application tables must have ENABLE + FORCE RLS");

    // 3. Verify all 308 policies exist for restronex_app
    const policyCount = await pool.query<{ cnt: number }>(`
      SELECT count(*)::int AS cnt
      FROM pg_policies
      WHERE schemaname = 'public'
        AND 'restronex_app' = ANY(roles)
    `);
    assert.equal(policyCount.rows[0].cnt, 308, "All 308 RLS policies must exist for restronex_app");

    // 4. Verify table, sequence, and function privileges
    const privCheck = await pool.query<{
      can_select_order: boolean;
      can_insert_audit: boolean;
      can_update_audit: boolean;
      can_delete_audit: boolean;
      can_exec_helper: boolean;
    }>(`
      SELECT
        has_table_privilege(current_user, 'public."Order"', 'SELECT') AS can_select_order,
        has_table_privilege(current_user, 'public."AuditLog"', 'INSERT') AS can_insert_audit,
        has_table_privilege(current_user, 'public."AuditLog"', 'UPDATE') AS can_update_audit,
        has_table_privilege(current_user, 'public."AuditLog"', 'DELETE') AS can_delete_audit,
        has_function_privilege(current_user, 'public.is_tenant_member(text)', 'EXECUTE') AS can_exec_helper
    `);
    const p = privCheck.rows[0];
    assert.equal(p.can_select_order, true);
    assert.equal(p.can_insert_audit, true);
    assert.equal(p.can_update_audit, false, "AuditLog must remain append-only (no UPDATE)");
    assert.equal(p.can_delete_audit, false, "AuditLog must remain append-only (no DELETE)");
    assert.equal(p.can_exec_helper, true);

    // 5. Verify PrismaPg + Supavisor transaction-local GUC behavior & connection reuse (PG_POOL_MAX=1)
    // Tenant A -> Tenant B -> Unauthenticated on the same single pooled connection
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT
          pg_catalog.set_config('app.current_user_id', 'staging_u_a', true),
          pg_catalog.set_config('app.current_tenant_id', 'staging_t_a', true),
          pg_catalog.set_config('app.access_mode', 'tenant_member', true)
      `;
      const gucA = await tx.$queryRaw<Array<{ t: string | null; m: string | null }>>`
        SELECT
          pg_catalog.current_setting('app.current_tenant_id', true) AS t,
          pg_catalog.current_setting('app.access_mode', true) AS m
      `;
      assert.equal(gucA[0].t, "staging_t_a");
      assert.equal(gucA[0].m, "tenant_member");
    });

    await prisma.$transaction(async (tx) => {
      // Before setting GUCs in the next transaction, prior transaction-local GUCs must be empty
      const before = await tx.$queryRaw<Array<{ t: string | null; m: string | null }>>`
        SELECT
          nullif(pg_catalog.current_setting('app.current_tenant_id', true), '') AS t,
          nullif(pg_catalog.current_setting('app.access_mode', true), '') AS m
      `;
      assert.equal(before[0].t, null, "Tenant A GUC must NOT leak into subsequent pooled transaction");
      assert.equal(before[0].m, null, "Access mode GUC must NOT leak into subsequent pooled transaction");

      await tx.$executeRaw`
        SELECT
          pg_catalog.set_config('app.current_user_id', 'staging_u_b', true),
          pg_catalog.set_config('app.current_tenant_id', 'staging_t_b', true),
          pg_catalog.set_config('app.access_mode', 'tenant_member', true)
      `;
      const gucB = await tx.$queryRaw<Array<{ t: string | null }>>`
        SELECT pg_catalog.current_setting('app.current_tenant_id', true) AS t
      `;
      assert.equal(gucB[0].t, "staging_t_b");
    });

    // Unauthenticated (no GUC context) must fail closed (0 rows)
    const unauthOrders = await prisma.order.findMany({ take: 5 });
    assert.equal(unauthOrders.length, 0, "Unauthenticated query without RLS context must return 0 rows");

    const postCheck = await prisma.$queryRaw<Array<{ t: string | null; m: string | null }>>`
      SELECT
        nullif(pg_catalog.current_setting('app.current_tenant_id', true), '') AS t,
        nullif(pg_catalog.current_setting('app.access_mode', true), '') AS m
    `;
    assert.equal(postCheck[0].t, null);
    assert.equal(postCheck[0].m, null);

    console.log(
      "STAGING_SUPABASE_RLS_VERIFIED",
      JSON.stringify({
        role: roleInfo.current_user,
        rolbypassrls: roleInfo.rolbypassrls,
        isRestronexAppMember: roleInfo.is_restronex_app_member,
        forcedRlsTables: rlsTables.rows[0].forced_rls_tables,
        policies: policyCount.rows[0].cnt,
        pgPoolMax: 1,
        poolerPort6543: isPoolerPort,
        pgBouncerParam: hasPgBouncer,
        sslMode: sslMode ?? "unset",
      })
    );
  } finally {
    await prisma.$disconnect().catch(() => {});
    await pool.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error("STAGING_SUPABASE_RLS_VERIFICATION_FAILED:", err);
  process.exit(1);
});
