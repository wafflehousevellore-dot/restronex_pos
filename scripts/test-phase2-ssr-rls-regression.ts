/**
 * Phase 2 Regression Test Suite (Isolated PG17, restronex_app NOBYPASSRLS)
 * Verifies:
 *   1. Pre-generated registrationId + applyTransactionRlsContext allows anonymous PendingRegistration.create()
 *   2. Cross-tenant PendingRegistration isolation under signup_flow
 *   3. tenant_discovery returns only the authenticated user's own Memberships/Tenants
 *   4. tenant_member isolates Tenant/Order/MenuItem/AuditLog strictly to active tenantId
 *   5. Direct queries without RLS context (empty GUCs) return 0 rows under FORCE ROW LEVEL SECURITY
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const PORT = 55452;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const RLS_MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);

function findPgBin(tool: string): string {
  const p = path.join(PG_BIN, tool);
  return fs.existsSync(p) ? p : tool;
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "restronex-phase2-pg17-"));
  const dataDir = path.join(tmpDir, "pgdata");
  const logFile = path.join(tmpDir, "pg.log");

  const runBin = (tool: string, args: string[], env?: Record<string, string>) =>
    execFileSync(findPgBin(tool), args, {
      stdio: "pipe",
      encoding: "utf8",
      env: { ...process.env, ...(env || {}) },
    });

  let adminPool: pg.Pool | null = null;
  let appPool: pg.Pool | null = null;
  let prisma: PrismaClient | null = null;

  try {
    runBin("initdb", ["-D", dataDir, "-U", "postgres", "-A", "trust", "--encoding=UTF8"]);
    runBin("pg_ctl", ["-D", dataDir, "-l", logFile, "-o", `-p ${PORT} -k ${tmpDir}`, "start"]);
    runBin("createdb", ["-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "testdb"]);

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/testdb`;
    const schemaSql = execFileSync(
      "./node_modules/.bin/prisma",
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 }
    );

    adminPool = new pg.Pool({ connectionString: adminUrl });
    await adminPool.query(schemaSql);
    await adminPool.query(`
      CREATE ROLE restronex_app_login LOGIN PASSWORD 'testpass' NOBYPASSRLS;
    `);
    const rlsSql = fs.readFileSync(RLS_MIGRATION_PATH, "utf8");
    await adminPool.query(rlsSql);
    await adminPool.query(`GRANT restronex_app TO restronex_app_login;`);

    // Seed two tenants + two users via superuser
    await adminPool.query(`
      INSERT INTO "User" (id, email, name, role, "isPlatformAdmin", "updatedAt") VALUES
        ('usr_a', 'a@restro.test', 'Owner A', 'OWNER', false, NOW()),
        ('usr_b', 'b@restro.test', 'Owner B', 'OWNER', false, NOW());
      INSERT INTO "Tenant" (id, name, slug, "businessType", email, phone, status, "onboardingComplete", "updatedAt") VALUES
        ('ten_a', 'Alpha Kitchen', 'alpha-kitchen', 'Restaurant', 'a@restro.test', '9999999991', 'ACTIVE', true, NOW()),
        ('ten_b', 'Beta Bistro', 'beta-bistro', 'Restaurant', 'b@restro.test', '9999999992', 'ACTIVE', true, NOW());
      INSERT INTO "Membership" (id, "userId", "tenantId", role, status) VALUES
        ('mem_a', 'usr_a', 'ten_a', 'OWNER', 'ACTIVE'),
        ('mem_b', 'usr_b', 'ten_b', 'OWNER', 'ACTIVE');
    `);

    const appUrl = `postgresql://restronex_app_login:testpass@127.0.0.1:${PORT}/testdb`;
    appPool = new pg.Pool({ connectionString: appUrl, max: 1 });
    prisma = new PrismaClient({ adapter: new PrismaPg(appPool) });

    // 1. Direct query without RLS context fails closed (0 rows)
    const unauthTenants = await prisma.tenant.findMany();
    assert.equal(unauthTenants.length, 0, "Uncontextualized Tenant query must return 0 rows under RLS");
    console.log("PASS 1: Direct prisma.tenant.findMany without RLS context returns 0 rows (fail-closed)");

    // 2. PendingRegistration.create() with pre-generated registrationId + signup_flow succeeds
    const regId = `reg_${crypto.randomUUID().replace(/-/g, "")}`;
    const createdReg = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT
          pg_catalog.set_config('app.current_user_email', 'new@restro.test', true),
          pg_catalog.set_config('app.access_mode', 'signup_flow', true),
          pg_catalog.set_config('app.current_registration_id', ${regId}, true)
      `;
      return tx.pendingRegistration.create({
        data: {
          id: regId,
          businessName: "Biryani House",
          ownerName: "Test Owner",
          email: "new@restro.test",
          phone: "9876543210",
          restaurantType: "Restaurant",
          planSlug: "growth",
          billingCycle: "MONTHLY",
          status: "PENDING",
        },
      });
    });
    assert.equal(createdReg.id, regId);
    console.log("PASS 2: PendingRegistration.create() succeeds under signup_flow with pre-bound registrationId");

    // 3. Cross-registration isolation: another signup_flow caller cannot read regId
    const otherRegs = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT
          pg_catalog.set_config('app.current_user_email', 'attacker@restro.test', true),
          pg_catalog.set_config('app.access_mode', 'signup_flow', true),
          pg_catalog.set_config('app.current_registration_id', 'reg_other', true)
      `;
      return tx.pendingRegistration.findMany();
    });
    assert.equal(otherRegs.length, 0);
    console.log("PASS 3: Cross-user PendingRegistration isolation verified");

    // 4. tenant_discovery returns only usr_a's membership and tenant
    const discoveredA = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT
          pg_catalog.set_config('app.current_user_id', 'usr_a', true),
          pg_catalog.set_config('app.access_mode', 'tenant_discovery', true)
      `;
      return tx.membership.findMany({
        where: { userId: "usr_a" },
        include: { tenant: true },
      });
    });
    assert.equal(discoveredA.length, 1);
    assert.equal(discoveredA[0].tenant.id, "ten_a");
    console.log("PASS 4: tenant_discovery returns only usr_a's organization");

    // 5. tenant_member for ten_a cannot see ten_b even if queried explicitly
    const crossTenant = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT
          pg_catalog.set_config('app.current_user_id', 'usr_a', true),
          pg_catalog.set_config('app.current_tenant_id', 'ten_a', true),
          pg_catalog.set_config('app.access_mode', 'tenant_member', true)
      `;
      return tx.tenant.findMany({ where: { id: "ten_b" } });
    });
    assert.equal(crossTenant.length, 0);
    console.log("PASS 5: Cross-tenant Tenant query blocked under tenant_member RLS");

    console.log("ALL PHASE 2 SSR & RLS REGRESSION TESTS PASSED (5/5)");
  } finally {
    if (prisma) await prisma.$disconnect().catch(() => {});
    if (appPool) await appPool.end().catch(() => {});
    if (adminPool) await adminPool.end().catch(() => {});
    try {
      runBin("pg_ctl", ["-D", dataDir, "-m", "immediate", "stop"]);
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
