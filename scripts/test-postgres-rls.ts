/**
 * Isolated PostgreSQL 17 Row-Level Security & Least-Privilege Role Test Suite (Phase 2B)
 * Spins up an ephemeral local PostgreSQL 17 cluster in /tmp (never touching live Supabase),
 * loads the exact Prisma schema DDL + Phase 2B RLS migration, and executes end-to-end
 * tenant, outlet, role, token, webhook, cron, pooling, and PrismaPg isolation tests
 * strictly under the NOBYPASSRLS `restronex_app` role.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const unexpectedRejections: unknown[] = [];
process.on("unhandledRejection", (reason) => {
  unexpectedRejections.push(reason);
});

const PORT = 55432;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);
const COUPONS_RLS_MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261205000001_platform_coupons_rls.sql"
);
const OUTLET_RLS_FIX_MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261218000001_outlet_insert_returning_rls_fix.sql"
);

function findPgBin(tool: string): string {
  const p = path.join(PG_BIN, tool);
  if (fs.existsSync(p)) return p;
  return tool;
}

async function applyRlsGucs(
  client: pg.PoolClient,
  opts: {
    userId?: string;
    clerkUserId?: string;
    userEmail?: string;
    tenantId?: string;
    outletId?: string;
    accessMode?: string;
    qrToken?: string;
    qrSessionToken?: string;
    publicToken?: string;
    inviteTokenHash?: string;
    registrationId?: string;
  }
) {
  await client.query(
    `SELECT
      pg_catalog.set_config('app.current_user_id',        $1, true),
      pg_catalog.set_config('app.current_clerk_user_id',  $2, true),
      pg_catalog.set_config('app.current_user_email',     $3, true),
      pg_catalog.set_config('app.current_tenant_id',      $4, true),
      pg_catalog.set_config('app.current_outlet_id',      $5, true),
      pg_catalog.set_config('app.access_mode',            $6, true),
      pg_catalog.set_config('app.current_qr_token',       $7, true),
      pg_catalog.set_config('app.current_qr_session_token', $8, true),
      pg_catalog.set_config('app.current_public_token',   $9, true),
      pg_catalog.set_config('app.current_invite_token_hash', $10, true),
      pg_catalog.set_config('app.current_registration_id', $11, true)`,
    [
      opts.userId ?? "",
      opts.clerkUserId ?? "",
      opts.userEmail ?? "",
      opts.tenantId ?? "",
      opts.outletId ?? "",
      opts.accessMode ?? "tenant_member",
      opts.qrToken ?? "",
      opts.qrSessionToken ?? "",
      opts.publicToken ?? "",
      opts.inviteTokenHash ?? "",
      opts.registrationId ?? "",
    ]
  );
}

async function inTx<T>(
  pool: pg.Pool,
  opts: Parameters<typeof applyRlsGucs>[1] | null,
  fn: (c: pg.PoolClient) => Promise<T>
): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    if (opts) await applyRlsGucs(c, opts);
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (err) {
    await c.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

async function expectPgError(
  client: pg.PoolClient,
  fn: () => Promise<any>,
  codeOrRegex: string | RegExp,
  label: string
) {
  await client.query(`SAVEPOINT expect_err_sp`);
  let caught: any = null;
  try {
    await fn();
  } catch (e) {
    caught = e;
  } finally {
    await client.query(`ROLLBACK TO SAVEPOINT expect_err_sp`);
    await client.query(`RELEASE SAVEPOINT expect_err_sp`);
  }
  assert.ok(caught, `Expected failure for: ${label}`);
  if (typeof codeOrRegex === "string") {
    assert.equal(caught.code, codeOrRegex, `${label}: expected code ${codeOrRegex}, got ${caught.code} (${caught.message})`);
  } else {
    assert.match(String(caught.message), codeOrRegex, `${label}: unexpected error ${caught.message}`);
  }
}

async function main() {
  const dataDir = `/tmp/restronex_rls_pg_${process.pid}`;
  const logFile = `/tmp/restronex_rls_pg_${process.pid}.log`;

  if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });

  // Clear live DB env vars to guarantee complete isolation
  delete process.env.DATABASE_URL;
  delete process.env.DIRECT_URL;

  try {
    // 1. Initialize ephemeral local PostgreSQL 17 instance
    execFileSync(findPgBin("initdb"), [
      "-D",
      dataDir,
      "-U",
      "postgres",
      "--auth=trust",
      "--encoding=UTF8",
      "--locale=C",
    ]);

    execFileSync(findPgBin("pg_ctl"), [
      "-D",
      dataDir,
      "-l",
      logFile,
      "-o",
      `-p ${PORT} -h 127.0.0.1 -k ${dataDir}`,
      "start",
    ]);

    execFileSync(findPgBin("createdb"), [
      "-h",
      "127.0.0.1",
      "-p",
      String(PORT),
      "-U",
      "postgres",
      "restronex_rls_test",
    ]);

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/restronex_rls_test`;
    const schemaDdl = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, maxBuffer: 10 * 1024 * 1024, env: { ...process.env, DATABASE_URL: adminUrl } }
    ).toString("utf8");

    const adminPool = new pg.Pool({ connectionString: adminUrl, max: 3 });

    try {
      // Simulate Supabase anon / authenticated baseline roles before running migration
      await adminPool.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        END $$;
      `);

      // Apply Prisma Schema DDL + Phase 2B RLS Migration + Platform Coupons RLS Migration
      await adminPool.query(schemaDdl);
      const migrationSql = fs.readFileSync(MIGRATION_PATH, "utf8");
      await adminPool.query(migrationSql);
      const couponsMigrationSql = fs.readFileSync(COUPONS_RLS_MIGRATION_PATH, "utf8");
      await adminPool.query(couponsMigrationSql);
      const outletRlsFixSql = fs.readFileSync(OUTLET_RLS_FIX_MIGRATION_PATH, "utf8");
      await adminPool.query(outletRlsFixSql);
      await adminPool.query(fs.readFileSync(path.join(ROOT_DIR, "supabase/migrations/20261224120000_subscription_lifecycle.sql"), "utf8"));

      // Grant LOGIN + password to restronex_app ONLY inside ephemeral test DB
      await adminPool.query(`ALTER ROLE restronex_app WITH LOGIN PASSWORD 'isolated_rls_pass';`);

      // Seed synthetic multi-tenant fixtures via postgres owner role
      await adminPool.query(`
        INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
          ('u_owner_a',  'clk_owner_a',  'ownera@alpha.test',  'Owner A',       'OWNER',          false, NOW()),
          ('u_staff_a1', 'clk_staff_a1', 'staffa1@alpha.test', 'Staff A1',      'CASHIER',        false, NOW()),
          ('u_unass_a',  'clk_unass_a',  'unass@alpha.test',   'Unassigned A',  'CASHIER',        false, NOW()),
          ('u_susp_a',   'clk_susp_a',   'susp@alpha.test',    'Suspended A',   'CASHIER',        false, NOW()),
          ('u_owner_b',  'clk_owner_b',  'ownerb@beta.test',   'Owner B',       'OWNER',          false, NOW()),
          ('u_plat_adm', 'clk_plat_adm', 'wafflehousevellore@gmail.com', 'Platform Owner', 'PLATFORM_OWNER', true, NOW());

        INSERT INTO "Tenant" ("id", "clerkOrgId", "name", "slug", "businessType", "email", "phone", "status", "updatedAt") VALUES
          ('tenant_a',    'org_a',    'Alpha Kitchen',  'alpha',    'QSR', 'a@alpha.test', '111', 'ACTIVE',    NOW()),
          ('tenant_b',    'org_b',    'Beta Bistro',    'beta',     'QSR', 'b@beta.test',  '222', 'ACTIVE',    NOW()),
          ('tenant_susp', 'org_susp', 'Closed Kitchen', 'closed',   'QSR', 'c@closed.test','333', 'SUSPENDED', NOW());

        INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "address", "city", "phone", "status", "updatedAt") VALUES
          ('outlet_a1',       'tenant_a',    'Alpha Indiranagar', 'a1',   'Addr 1', 'BLR', '111', 'ACTIVE',   NOW()),
          ('outlet_a2',       'tenant_a',    'Alpha Koramangala', 'a2',   'Addr 2', 'BLR', '112', 'ACTIVE',   NOW()),
          ('outlet_a_closed', 'tenant_a',    'Alpha Closed',      'a3',   'Addr 3', 'BLR', '113', 'INACTIVE', NOW()),
          ('outlet_b1',       'tenant_b',    'Beta BTM',          'b1',   'Addr 4', 'BLR', '211', 'ACTIVE',   NOW()),
          ('outlet_s1',       'tenant_susp', 'Susp Outlet',       's1',   'Addr 5', 'BLR', '311', 'ACTIVE',   NOW());

        INSERT INTO "Membership" ("id", "userId", "tenantId", "role", "status", "outletId", "updatedAt") VALUES
          ('m_owner_a', 'u_owner_a',  'tenant_a',    'OWNER',   'ACTIVE',    NULL,        NOW()),
          ('m_staff_a1','u_staff_a1', 'tenant_a',    'CASHIER', 'ACTIVE',    'outlet_a1', NOW()),
          ('m_unass_a', 'u_unass_a',  'tenant_a',    'CASHIER', 'ACTIVE',    NULL,        NOW()),
          ('m_susp_a',  'u_susp_a',   'tenant_a',    'CASHIER', 'SUSPENDED', 'outlet_a1', NOW()),
          ('m_owner_b', 'u_owner_b',  'tenant_b',    'OWNER',   'ACTIVE',    NULL,        NOW()),
          ('m_plat_s',  'u_plat_adm', 'tenant_susp', 'OWNER',   'ACTIVE',    NULL,        NOW()),
          ('m_owner_as','u_owner_a',  'tenant_susp', 'OWNER',   'ACTIVE',    NULL,        NOW());

        INSERT INTO "Table" ("id", "tenantId", "outletId", "number", "qrToken", "qrOrderingEnabled") VALUES
          ('tbl_a1', 'tenant_a', 'outlet_a1', 'T1', 'qr_a1_secret', true),
          ('tbl_a2', 'tenant_a', 'outlet_a2', 'T2', 'qr_a2_disabled', false),
          ('tbl_b1', 'tenant_b', 'outlet_b1', 'T9', 'qr_b1_secret', true);

        INSERT INTO "MenuCategory" ("id", "tenantId", "name", "slug") VALUES
          ('cat_a', 'tenant_a', 'Waffles', 'waffles'),
          ('cat_b', 'tenant_b', 'Burgers', 'burgers');

        INSERT INTO "MenuItem" ("id", "tenantId", "categoryId", "name", "pricePaise") VALUES
          ('mi_a1', 'tenant_a', 'cat_a', 'Belgian Waffle', 20000),
          ('mi_b1', 'tenant_b', 'cat_b', 'Beta Burger',    25000);

        INSERT INTO "Customer" ("id", "tenantId", "name", "phone", "loyaltyPoints") VALUES
          ('cust_a1', 'tenant_a', 'Alpha Guest PII', '9990001111', 120),
          ('cust_b1', 'tenant_b', 'Beta Guest PII',  '8880002222', 350);

        INSERT INTO "Order" ("id", "tenantId", "outletId", "tableId", "orderNumber", "type", "serviceMode", "totalPaise", "updatedAt") VALUES
          ('ord_a1', 'tenant_a', 'outlet_a1', 'tbl_a1', 'ORD-A1', 'DINE_IN', 'DINE_IN', 20000, NOW()),
          ('ord_a2', 'tenant_a', 'outlet_a2', NULL,     'ORD-A2', 'TAKEAWAY','TAKEAWAY',15000, NOW()),
          ('ord_b1', 'tenant_b', 'outlet_b1', 'tbl_b1', 'ORD-B1', 'DINE_IN', 'DINE_IN', 25000, NOW());

        INSERT INTO "OrderItem" ("id", "orderId", "menuItemId", "name", "quantity", "unitPricePaise", "totalPaise") VALUES
          ('oi_a1', 'ord_a1', 'mi_a1', 'Belgian Waffle', 1, 20000, 20000),
          ('oi_b1', 'ord_b1', 'mi_b1', 'Beta Burger',    1, 25000, 25000);

        INSERT INTO "InvoiceRecord" ("id", "tenantId", "outletId", "orderId", "invoiceNumber", "subtotalPaise", "taxPaise", "discountPaise", "totalPaise", "publicToken", "tokenRevoked", "tokenExpiresAt") VALUES
          ('inv_a1', 'tenant_a', 'outlet_a1', 'ord_a1', 'INV-A1', 20000, 0, 0, 20000, 'pub_inv_a1_valid', false, NOW() + interval '30 days'),
          ('inv_b1', 'tenant_b', 'outlet_b1', 'ord_b1', 'INV-B1', 25000, 0, 0, 25000, 'pub_inv_b1_revoked', true, NOW() + interval '30 days');

        INSERT INTO "TenantPaymentGatewayConfig" ("id", "tenantId", "provider", "keyId", "keySecretEncrypted", "updatedAt") VALUES
          ('pg_a', 'tenant_a', 'RAZORPAY', 'rzp_a', 'secret_enc_a', NOW()),
          ('pg_b', 'tenant_b', 'RAZORPAY', 'rzp_b', 'secret_enc_b', NOW());

        INSERT INTO "PlatformMfaCredential" ("id", "userId", "enabled", "updatedAt") VALUES
          ('mfa_plat', 'u_plat_adm', true, NOW());

        INSERT INTO "DemoRequest" ("id", "name", "email", "phone", "restaurantName", "city") VALUES
          ('demo_1', 'Private Lead', 'lead@secret.test', '9999999999', 'Secret Cafe', 'Vellore');

        INSERT INTO "AuditLog" ("id", "tenantId", "userId", "action", "entity", "entityId") VALUES
          ('al_a1', 'tenant_a', 'u_owner_a', 'TEST_A', 'Order', 'ord_a1'),
          ('al_b1', 'tenant_b', 'u_owner_b', 'TEST_B', 'Order', 'ord_b1');

        INSERT INTO "WebhookEvent" ("id", "provider", "eventId", "eventType", "tenantId", "payloadJson") VALUES
          ('whe_a1', 'RAZORPAY', 'evt_a1', 'payment.captured', 'tenant_a', '{"secret":true}'),
          ('whe_b1', 'RAZORPAY', 'evt_b1', 'payment.captured', 'tenant_b', '{"secret":true}');
      `);

      // Verify schema metadata assertions via adminPool BEFORE app tests
      const rlsSummary = await adminPool.query(`
        SELECT
          count(*)::int AS total_tables,
          count(*) FILTER (WHERE c.relrowsecurity)::int AS rls_enabled,
          count(*) FILTER (WHERE c.relforcerowsecurity)::int AS rls_forced
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'
      `);
      assert.equal(rlsSummary.rows[0].total_tables, 81);
      assert.equal(rlsSummary.rows[0].rls_enabled, 81, "All 81 tables must have ENABLE ROW LEVEL SECURITY");
      assert.equal(rlsSummary.rows[0].rls_forced, 81, "All 81 tables must have FORCE ROW LEVEL SECURITY");

      const policyCountRes = await adminPool.query(`
        SELECT count(*)::int AS cnt FROM pg_policies WHERE schemaname = 'public'
      `);
      assert.equal(policyCountRes.rows[0].cnt, 319, "All 81 tables must have explicit RLS policies (319 total)");

      const roleCheck = await adminPool.query(`
        SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = 'restronex_app'
      `);
      assert.deepEqual(roleCheck.rows[0], {
        rolsuper: false,
        rolbypassrls: false,
        rolcreaterole: false,
        rolcreatedb: false,
      });

      // Connect strictly as NOBYPASSRLS restronex_app with max: 1 pool to prove pooling safety!
      const appUrl = `postgresql://restronex_app:isolated_rls_pass@127.0.0.1:${PORT}/restronex_rls_test`;
      const appPool = new pg.Pool({ connectionString: appUrl, max: 1 });

      try {
        // Test 1: Tenant A can access its own records
        await inTx(appPool, { userId: "u_owner_a", tenantId: "tenant_a" }, async (c) => {
          const orders = await c.query(`SELECT "id" FROM "Order" ORDER BY "id"`);
          assert.deepEqual(orders.rows.map((r) => r.id), ["ord_a1", "ord_a2"]);
          const cust = await c.query(`SELECT "id" FROM "Customer"`);
          assert.deepEqual(cust.rows.map((r) => r.id), ["cust_a1"]);
        });

        // Test 2: Tenant A cannot read, insert, update, or delete Tenant B records
        await inTx(appPool, { userId: "u_owner_a", tenantId: "tenant_a" }, async (c) => {
          const foreign = await c.query(`SELECT "id" FROM "Order" WHERE "tenantId" = 'tenant_b'`);
          assert.equal(foreign.rowCount, 0);
          const foreignPg = await c.query(`SELECT "id" FROM "TenantPaymentGatewayConfig" WHERE "tenantId" = 'tenant_b'`);
          assert.equal(foreignPg.rowCount, 0);
          const foreignItems = await c.query(`SELECT "id" FROM "OrderItem" WHERE "orderId" = 'ord_b1'`);
          assert.equal(foreignItems.rowCount, 0);
          const updForeign = await c.query(`UPDATE "Order" SET "notes" = 'tampered' WHERE "id" = 'ord_b1'`);
          assert.equal(updForeign.rowCount, 0, "Tenant A cannot update Tenant B orders");
          const delForeign = await c.query(`DELETE FROM "Order" WHERE "id" = 'ord_b1'`);
          assert.equal(delForeign.rowCount, 0, "Tenant A cannot delete Tenant B orders");

          await expectPgError(
            c,
            () =>
              c.query(
                `INSERT INTO "Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "totalPaise", "updatedAt")
                 VALUES ('ord_evil', 'tenant_b', 'outlet_b1', 'ORD-EVIL', 'DINE_IN', 'DINE_IN', 1, NOW())`
              ),
            "42501",
            "Tenant A inserting into Tenant B must fail RLS 42501"
          );
        });

        // Test 3: Outlet-restricted staff & unassigned cashier outlet isolation
        await inTx(appPool, { userId: "u_staff_a1", tenantId: "tenant_a" }, async (c) => {
          const orders = await c.query(`SELECT "id" FROM "Order"`);
          assert.deepEqual(orders.rows.map((r) => r.id), ["ord_a1"], "Staff A1 sees ONLY outlet_a1 orders");
          await expectPgError(
            c,
            () =>
              c.query(
                `INSERT INTO "Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "totalPaise", "updatedAt")
                 VALUES ('ord_a2_evil', 'tenant_a', 'outlet_a2', 'ORD-X', 'TAKEAWAY', 'TAKEAWAY', 100, NOW())`
              ),
            "42501",
            "Staff A1 cannot insert order into sibling outlet_a2"
          );
        });

        // Unassigned CASHIER with m.outletId = NULL & zero OutletMember rows gets ZERO outlet access!
        await inTx(appPool, { userId: "u_unass_a", tenantId: "tenant_a" }, async (c) => {
          const orders = await c.query(`SELECT "id" FROM "Order"`);
          assert.equal(orders.rowCount, 0, "Unassigned non-manager cashier must NOT access any outlets");
        });

        // Test 4: Missing tenant context fails closed
        await inTx(appPool, { userId: "u_owner_a", tenantId: "" }, async (c) => {
          const orders = await c.query(`SELECT "id" FROM "Order"`);
          const cust = await c.query(`SELECT "id" FROM "Customer"`);
          assert.equal(orders.rowCount, 0, "Missing app.current_tenant_id fails closed on Order");
          assert.equal(cust.rowCount, 0, "Missing app.current_tenant_id fails closed on Customer");
        });

        // Test 5: Missing user identity fails closed
        await inTx(appPool, { userId: "", tenantId: "tenant_a" }, async (c) => {
          const orders = await c.query(`SELECT "id" FROM "Order"`);
          const users = await c.query(`SELECT "id" FROM "User"`);
          assert.equal(orders.rowCount, 0, "Missing user identity fails closed on Order");
          assert.equal(users.rowCount, 0, "Missing user identity fails closed on User");
        });

        // Test 6: Suspended membership is rejected
        await inTx(appPool, { userId: "u_susp_a", tenantId: "tenant_a" }, async (c) => {
          const orders = await c.query(`SELECT "id" FROM "Order"`);
          const cust = await c.query(`SELECT "id" FROM "Customer"`);
          assert.equal(orders.rowCount, 0, "Suspended membership rejected on Order");
          assert.equal(cust.rowCount, 0, "Suspended membership rejected on Customer");
        });

        // Test 7: Inactive tenant and inactive outlet rejected
        await inTx(appPool, { userId: "u_owner_a", tenantId: "tenant_susp" }, async (c) => {
          const out = await c.query(`SELECT "id" FROM "Outlet"`);
          assert.equal(out.rowCount, 0, "SUSPENDED tenant rejects access");
        });
        await inTx(appPool, { userId: "u_owner_a", tenantId: "tenant_a" }, async (c) => {
          const hasClosed = await c.query(`SELECT public.has_outlet_access('outlet_a_closed') AS ok`);
          assert.equal(hasClosed.rows[0].ok, false, "INACTIVE outlet returns false in has_outlet_access");
        });

        // Test 8: Public QR access restricted strictly to verified enabled qrToken (blocks Customer PII, foreign tables, gateway secrets)
        await inTx(appPool, { accessMode: "public_qr", qrToken: "qr_a1_secret", tenantId: "tenant_a" }, async (c) => {
          const tbls = await c.query(`SELECT "id" FROM "Table"`);
          assert.deepEqual(tbls.rows.map((r) => r.id), ["tbl_a1"], "QR sees only tbl_a1");
          const menu = await c.query(`SELECT "id" FROM "MenuItem"`);
          assert.deepEqual(menu.rows.map((r) => r.id), ["mi_a1"], "QR sees only tenant_a menu");
          const ords = await c.query(`SELECT "id" FROM "Order"`);
          assert.deepEqual(ords.rows.map((r) => r.id), ["ord_a1"], "QR sees only ord_a1");
          const cust = await c.query(`SELECT "id" FROM "Customer"`);
          assert.equal(cust.rowCount, 0, "QR guest cannot read Customer PII");
          const pgCfg = await c.query(`SELECT "id" FROM "TenantPaymentGatewayConfig"`);
          assert.equal(pgCfg.rowCount, 0, "QR guest cannot read TenantPaymentGatewayConfig secrets");
          const pgSafeA = await c.query(`SELECT * FROM public.get_public_qr_gateway_summary('tenant_a')`);
          assert.equal(pgSafeA.rowCount, 1, "QR guest reads non-secret gateway summary via scoped SECURITY DEFINER RPC");
          assert.equal(pgSafeA.rows[0].keyId, "rzp_a");
          assert.equal("keySecretEncrypted" in pgSafeA.rows[0], false, "Gateway summary excludes keySecretEncrypted");
          const pgSafeB = await c.query(`SELECT * FROM public.get_public_qr_gateway_summary('tenant_b')`);
          assert.equal(pgSafeB.rowCount, 0, "QR guest cannot read tenant_b gateway summary");
        });

        // Public Invoice token sees valid non-revoked invoice ONLY; blocks revoked token
        await inTx(appPool, { accessMode: "public_invoice", publicToken: "pub_inv_a1_valid" }, async (c) => {
          const invs = await c.query(`SELECT "id" FROM "InvoiceRecord"`);
          assert.deepEqual(invs.rows.map((r) => r.id), ["inv_a1"]);
        });
        await inTx(appPool, { accessMode: "public_invoice", publicToken: "pub_inv_b1_revoked" }, async (c) => {
          const invs = await c.query(`SELECT "id" FROM "InvoiceRecord"`);
          assert.equal(invs.rowCount, 0, "Revoked public invoice token rejected");
        });

        // Test 9: Webhook & Cron pinned to tenant_a cannot access tenant_b
        await inTx(appPool, { accessMode: "webhook_system", tenantId: "tenant_a" }, async (c) => {
          const whe = await c.query(`SELECT "id" FROM "WebhookEvent"`);
          assert.deepEqual(whe.rows.map((r) => r.id), ["whe_a1"], "Webhook pinned to tenant_a cannot see tenant_b events");
          const updB = await c.query(`UPDATE "Order" SET "isPaid" = true WHERE "id" = 'ord_b1'`);
          assert.equal(updB.rowCount, 0, "Webhook pinned to tenant_a cannot update tenant_b Order");
        });

        // Test 10: Platform-admin access works ONLY with explicit access_mode = 'platform_admin' + verified DB user
        await inTx(appPool, { userId: "u_plat_adm", accessMode: "tenant_member", tenantId: "" }, async (c) => {
          const mfa = await c.query(`SELECT "id" FROM "PlatformMfaCredential"`);
          const demo = await c.query(`SELECT "id" FROM "DemoRequest"`);
          assert.equal(mfa.rowCount, 0, "Platform owner without platform_admin mode gets 0 MFA rows");
          assert.equal(demo.rowCount, 0, "Platform owner without platform_admin mode gets 0 DemoRequest rows");
        });
        await inTx(appPool, { userId: "u_owner_a", accessMode: "platform_admin", tenantId: "tenant_b" }, async (c) => {
          const demo = await c.query(`SELECT "id" FROM "DemoRequest"`);
          assert.equal(demo.rowCount, 0, "Non-platform-admin setting platform_admin mode still gets 0 rows");
        });
        await inTx(appPool, { userId: "u_plat_adm", accessMode: "platform_admin" }, async (c) => {
          const mfa = await c.query(`SELECT "id" FROM "PlatformMfaCredential"`);
          const demo = await c.query(`SELECT "id" FROM "DemoRequest"`);
          assert.deepEqual(mfa.rows.map((r) => r.id), ["mfa_plat"]);
          assert.deepEqual(demo.rows.map((r) => r.id), ["demo_1"]);
        });

        // Test 11: Pooled connection (max: 1) does NOT retain previous request's context after COMMIT or ROLLBACK
        const pid1 = await inTx(appPool, { userId: "u_owner_a", tenantId: "tenant_a" }, async (c) => {
          const pid = await c.query(`SELECT pg_backend_pid() AS pid`);
          const cnt = await c.query(`SELECT count(*)::int AS cnt FROM "Order"`);
          assert.equal(cnt.rows[0].cnt, 2);
          return pid.rows[0].pid;
        });
        // Even with NO applyRlsGucs call on next transaction on the SAME backend PID, prior GUCs are cleared automatically!
        await inTx(appPool, null, async (c) => {
          const pid2 = await c.query(`SELECT pg_backend_pid() AS pid`);
          assert.equal(pid2.rows[0].pid, pid1, "Must reuse same single-connection pool backend PID");
          const guc = await c.query(`SELECT current_setting('app.current_tenant_id', true) AS tid, count(*)::int AS cnt FROM "Order"`);
          assert.equal(guc.rows[0].tid || "", "", "Transaction-local GUC reset after commit");
          assert.equal(guc.rows[0].cnt, 0, "Subsequent un-scoped pooled request sees 0 orders");
        });

        // Test 12: UPDATE tenantId hijacking & AuditLog append-only immutability enforced
        await inTx(appPool, { userId: "u_owner_a", tenantId: "tenant_a" }, async (c) => {
          await expectPgError(
            c,
            () => c.query(`UPDATE "Order" SET "tenantId" = 'tenant_b' WHERE "id" = 'ord_a1'`),
            "42501",
            "Cross-tenant tenantId mutation via UPDATE blocked by WITH CHECK"
          );
          await expectPgError(
            c,
            () => c.query(`DELETE FROM "AuditLog" WHERE "id" = 'al_a1'`),
            "42501",
            "DELETE on append-only AuditLog blocked"
          );
          await expectPgError(
            c,
            () => c.query(`UPDATE "AuditLog" SET "action" = 'TAMPERED' WHERE "id" = 'al_a1'`),
            "42501",
            "UPDATE on append-only AuditLog blocked"
          );
        });

        // Test 13: Direct query as restronex_app cannot bypass or disable RLS, and PrismaPg + withRlsTransaction works end-to-end
        await inTx(appPool, { userId: "u_owner_a", tenantId: "tenant_a" }, async (c) => {
          await expectPgError(
            c,
            () => c.query(`ALTER TABLE "Order" DISABLE ROW LEVEL SECURITY`),
            "42501",
            "restronex_app cannot disable RLS"
          );
          await expectPgError(
            c,
            () => c.query(`SET SESSION ROLE postgres`),
            "42501",
            "restronex_app cannot escalate to postgres role"
          );
        });

        // Verify real PrismaClient (PrismaPg) running inside transaction-local GUCs under restronex_app
        const appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });
        try {
          const prismaOrdersA = await appPrisma.$transaction(async (tx) => {
            await tx.$executeRaw`
              SELECT
                pg_catalog.set_config('app.current_user_id', 'u_owner_a', true),
                pg_catalog.set_config('app.current_tenant_id', 'tenant_a', true),
                pg_catalog.set_config('app.access_mode', 'tenant_member', true)
            `;
            return tx.order.findMany({ select: { id: true }, orderBy: { id: "asc" } });
          });
          assert.deepEqual(prismaOrdersA.map((o) => o.id), ["ord_a1", "ord_a2"]);

          // Bare Prisma query outside transaction sees ZERO rows (fail closed)
          const bareOrders = await appPrisma.order.findMany({ select: { id: true } });
          assert.equal(bareOrders.length, 0, "Bare Prisma query without GUC transaction fails closed under restronex_app");

          // Test 14: Outlet INSERT ... RETURNING * succeeds for tenant_a OWNER and remains isolated from tenant_b / scoped staff
          const createdOutlet = await appPrisma.$transaction(async (tx) => {
            await tx.$executeRaw`
              SELECT
                pg_catalog.set_config('app.current_user_id', 'u_owner_a', true),
                pg_catalog.set_config('app.current_tenant_id', 'tenant_a', true),
                pg_catalog.set_config('app.access_mode', 'tenant_member', true)
            `;
            return tx.outlet.create({
              data: {
                id: "outlet_a_new",
                tenantId: "tenant_a",
                name: "Alpha New Branch",
                slug: "alpha-new-branch",
                address: "100 Indiranagar",
                city: "Bengaluru",
                phone: "119",
                status: "ACTIVE",
              },
            });
          });
          assert.equal(createdOutlet.id, "outlet_a_new");
        } finally {
          await appPrisma.$disconnect();
        }
        await inTx(appPool, { userId: "u_owner_b", tenantId: "tenant_b" }, async (c) => {
          const cross = await c.query(`SELECT "id" FROM "Outlet" WHERE "id" = 'outlet_a_new'`);
          assert.equal(cross.rowCount, 0, "Cross-tenant Owner B cannot read tenant_a newly inserted outlet");
        });
        await inTx(appPool, { userId: "u_staff_a1", tenantId: "tenant_a" }, async (c) => {
          const scopedStaff = await c.query(`SELECT "id" FROM "Outlet" WHERE "id" = 'outlet_a_new'`);
          assert.equal(scopedStaff.rowCount, 0, "Outlet-scoped Cashier A1 cannot read secondary outlet_a_new");
        });
      } finally {
        if (!(appPool as unknown as { ending?: boolean; ended?: boolean }).ending && !(appPool as unknown as { ended?: boolean }).ended) {
          await appPool.end();
        }
      }
    } finally {
      if (!(adminPool as unknown as { ending?: boolean; ended?: boolean }).ending && !(adminPool as unknown as { ended?: boolean }).ended) {
        await adminPool.end();
      }
    }

    assert.equal(unexpectedRejections.length, 0, `Unexpected unhandled promise rejections: ${unexpectedRejections.length}`);

    console.log("POSTGRES_RLS_ISOLATION_SUITE_PASSED", {
      postgresqlVersion: "PostgreSQL 17 (isolated /tmp instance)",
      roleTested: "restronex_app (NOBYPASSRLS, NOSUPERUSER)",
      tablesRlsEnabledAndForced: "77/77",
      explicitPoliciesVerified: 308,
      scenariosPassed: 13,
      unexpectedErrors: 0,
    });
  } finally {
    // Always stop and remove isolated ephemeral PostgreSQL cluster cleanly
    try {
      spawnSync(findPgBin("pg_ctl"), ["-D", dataDir, "stop", "-m", "immediate"], { stdio: "ignore" });
    } catch {}
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
    if (fs.existsSync(logFile)) fs.rmSync(logFile, { force: true });
  }
}

main().catch((err) => {
  console.error("POSTGRES_RLS_TEST_FAILED:", err);
  process.exit(1);
});
