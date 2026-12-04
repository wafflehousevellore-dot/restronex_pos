/**
 * Isolated Platform Admin, Finance & Reporting PG17 RLS Integration Suite (Phase 2C-4B2)
 * Exercises REAL Next.js handlers:
 *   - /api/platform/tenants, /api/platform/outlets, /api/platform/users
 *   - /api/platform/subscriptions, /api/platform/payments, /api/platform/invoices
 *   - /api/platform/revenue, /api/platform/notifications, /api/platform/settings
 *   - /api/platform/2fa/{status,setup,confirm,verify,lock,disable}
 *   - /api/finance, /api/expenses, /api/day-end, /api/reconciliation
 *   - /api/reports, /api/reports/export, /api/reports/audit, /api/reports/schedules
 * against an ephemeral PostgreSQL 17 cluster connected strictly as `restronex_app` (`NOBYPASSRLS`, `PG_POOL_MAX=1`).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import jwt from "jsonwebtoken";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { NextRequest } from "next/server";

const PORT = 55440;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);

const unexpectedErrors: string[] = [];
process.on("unhandledRejection", (reason) => {
  unexpectedErrors.push(
    `UnhandledRejection: ${reason instanceof Error ? reason.stack || reason.message : String(reason)}`
  );
});
process.on("uncaughtException", (err) => {
  unexpectedErrors.push(`UncaughtException: ${err.stack || err.message}`);
});

function findPgBin(tool: string): string {
  const p = path.join(PG_BIN, tool);
  if (fs.existsSync(p)) return p;
  return tool;
}

const authState: {
  clerkUserId: string | null;
  orgId: string | null;
  cookies: Record<string, string>;
  factorVerificationAge: [number, number];
  spoofAdminJwt: boolean;
} = {
  clerkUserId: null,
  orgId: null,
  cookies: {},
  factorVerificationAge: [1, 1],
  spoofAdminJwt: false,
};

const userMap: Record<string, { id: string; email: string; name: string; twoFactorEnabled?: boolean }> = {
  clk_plat_owner: {
    id: "u_plat_owner",
    email: "wafflehousevellore@gmail.com",
    name: "Platform Owner",
    twoFactorEnabled: true,
  },
  clk_owner_a: { id: "u_owner_a", email: "ownera@alpha.test", name: "Owner A" },
  clk_fin_mgr_a: { id: "u_fin_mgr_a", email: "finmgra@alpha.test", name: "Finance Manager A" },
  clk_staff_a: { id: "u_staff_a", email: "staffa@alpha.test", name: "Staff A" },
  clk_owner_b: { id: "u_owner_b", email: "ownerb@beta.test", name: "Owner B" },
};

const originalLoad = (Module as any)._load;
(Module as any)._load = function patchedLoad(request: string, parent: any, isMain: boolean) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({
        get: (k: string) => (authState.cookies[k] ? { name: k, value: authState.cookies[k] } : undefined),
        set: (k: string, v: string) => {
          authState.cookies[k] = v;
        },
        delete: (k: string) => {
          delete authState.cookies[k];
        },
      }),
      headers: async () => new Headers({ "x-forwarded-proto": "https", host: "test.restronex.local" }),
    };
  }
  if (request === "@clerk/nextjs/server") {
    return {
      auth: async () => ({
        userId: authState.clerkUserId,
        orgId: authState.orgId,
        sessionId: authState.clerkUserId ? `sess_${authState.clerkUserId}` : null,
        factorVerificationAge: authState.factorVerificationAge,
      }),
      currentUser: async () => {
        if (!authState.clerkUserId || !userMap[authState.clerkUserId]) return null;
        const u = userMap[authState.clerkUserId];
        return {
          id: authState.clerkUserId,
          primaryEmailAddressId: `em_${u.id}`,
          emailAddresses: [
            {
              id: `em_${u.id}`,
              emailAddress: u.email,
              verification: { status: "verified" },
            },
          ],
          twoFactorEnabled: Boolean(u.twoFactorEnabled),
          firstName: u.name.split(" ")[0],
          lastName: u.name.split(" ").slice(1).join(" "),
          imageUrl: null,
        };
      },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

function setActor(
  clerkUserId: string | null,
  tenantId: string | null = null,
  opts?: { spoofAdminJwt?: boolean; preserveMfaCookie?: boolean }
) {
  const prevMfa = authState.cookies["restronex_platform_mfa"];
  authState.clerkUserId = clerkUserId;
  authState.orgId = tenantId;
  authState.cookies = {};
  if (opts?.preserveMfaCookie && prevMfa) {
    authState.cookies["restronex_platform_mfa"] = prevMfa;
  }
  if (clerkUserId && userMap[clerkUserId]) {
    const u = userMap[clerkUserId];
    authState.cookies["restronex_session"] = jwt.sign(
      {
        sub: u.id,
        email: u.email,
        name: u.name,
        isPlatformAdmin: Boolean(opts?.spoofAdminJwt),
      },
      process.env.JWT_SECRET!,
      { expiresIn: "1h" }
    );
  }
  if (tenantId) {
    authState.cookies["restronex_org"] = tenantId;
  }
}

function makeReq(urlPath: string, method = "GET", body?: unknown): NextRequest {
  const init: any = {
    method,
    headers: { "content-type": "application/json" },
  };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }
  return new NextRequest(`http://localhost:3000${urlPath}`, init);
}

async function main() {
  const tmpDir = fs.mkdtempSync("/tmp/restronex_pg17_p2c4b2_");
  const dataDir = path.join(tmpDir, "data");
  const logFile = path.join(tmpDir, "postgres.log");

  const env = { ...process.env, LC_ALL: "C", LANG: "C" };
  execFileSync(
    findPgBin("initdb"),
    ["-D", dataDir, "-U", "postgres", "-A", "trust", "--encoding=UTF8"],
    { env, stdio: "pipe" }
  );

  execFileSync(
    findPgBin("pg_ctl"),
    [
      "-D",
      dataDir,
      "-l",
      logFile,
      "-o",
      `-F -p ${PORT} -k ${tmpDir} -h 127.0.0.1`,
      "start",
    ],
    { env, stdio: "pipe" }
  );

  let adminPool: pg.Pool | null = null;
  let appPool: pg.Pool | null = null;
  let appPrisma: PrismaClient | null = null;

  try {
    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/postgres`;
    const appUrl = `postgresql://restronex_app:restronex_app_pw@127.0.0.1:${PORT}/postgres`;

    const schemaDdl = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, maxBuffer: 10 * 1024 * 1024 }
    ).toString("utf8");

    adminPool = new pg.Pool({ connectionString: adminUrl, max: 2 });
    await adminPool.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
      END $$;
    `);
    await adminPool.query(schemaDdl);

    const migrationSql = fs.readFileSync(MIGRATION_PATH, "utf8");
    await adminPool.query(migrationSql);
    await adminPool.query(`ALTER ROLE restronex_app WITH LOGIN PASSWORD 'restronex_app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;`);
    await adminPool.query(
      `GRANT USAGE ON SCHEMA public TO restronex_app;
       GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restronex_app;
       GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restronex_app;`
    );

    // Seed synthetic tenants, outlets, users, plans, subscriptions, orders, payments, expenses
    await adminPool.query(`
      INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
        ('u_plat_owner', 'clk_plat_owner', 'wafflehousevellore@gmail.com', 'Platform Owner', 'PLATFORM_OWNER', true, NOW()),
        ('u_owner_a', 'clk_owner_a', 'ownera@alpha.test', 'Owner A', 'OWNER', false, NOW()),
        ('u_fin_mgr_a', 'clk_fin_mgr_a', 'finmgra@alpha.test', 'Finance Manager A', 'MANAGER', false, NOW()),
        ('u_staff_a', 'clk_staff_a', 'staffa@alpha.test', 'Staff A', 'WAITER', false, NOW()),
        ('u_owner_b', 'clk_owner_b', 'ownerb@beta.test', 'Owner B', 'OWNER', false, NOW());

      INSERT INTO "Tenant" ("id", "name", "slug", "businessType", "email", "phone", "status", "timeZone", "updatedAt") VALUES
        ('t_a', 'Alpha Kitchen', 'alpha-kitchen', 'Restaurant', 'ownera@alpha.test', '9999900001', 'ACTIVE', 'Asia/Kolkata', NOW()),
        ('t_b', 'Beta Bistro', 'beta-bistro', 'Restaurant', 'ownerb@beta.test', '9999900002', 'ACTIVE', 'Asia/Kolkata', NOW());

      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "city", "address", "phone", "status", "updatedAt") VALUES
        ('o_a1', 't_a', 'Alpha Main', 'alpha-main', 'Chennai', '12 Main Rd', '9999900001', 'ACTIVE', NOW()),
        ('o_a2', 't_a', 'Alpha Express', 'alpha-express', 'Vellore', '14 Express Rd', '9999900003', 'ACTIVE', NOW()),
        ('o_b1', 't_b', 'Beta Main', 'beta-main', 'Bengaluru', '34 Beta Rd', '9999900002', 'ACTIVE', NOW());

      INSERT INTO "Membership" ("id", "userId", "tenantId", "outletId", "role", "status", "permissionsJson", "updatedAt") VALUES
        ('m_owner_a', 'u_owner_a', 't_a', NULL, 'OWNER', 'ACTIVE', '[]', NOW()),
        ('m_fin_mgr_a', 'u_fin_mgr_a', 't_a', 'o_a1', 'MANAGER', 'ACTIVE', '["reports.view","reports.financial","reports.export","reports.schedule","shifts.manage","audit.view"]', NOW()),
        ('m_staff_a', 'u_staff_a', 't_a', 'o_a1', 'WAITER', 'ACTIVE', '[]', NOW()),
        ('m_owner_b', 'u_owner_b', 't_b', NULL, 'OWNER', 'ACTIVE', '[]', NOW());

      INSERT INTO "OutletMember" ("id", "membershipId", "outletId") VALUES
        ('om_fin_a1', 'm_fin_mgr_a', 'o_a1');

      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "isActive", "sortOrder") VALUES
        ('plan_pro', 'Pro Plan', 'pro', 249900, 2499000, 5, 25, '[]', true, 1);

      INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "billingCycle", "currentPeriodStart", "currentPeriodEnd", "updatedAt") VALUES
        ('sub_a', 't_a', 'plan_pro', 'ACTIVE', 'MONTHLY', NOW() - INTERVAL '5 days', NOW() + INTERVAL '25 days', NOW()),
        ('sub_b', 't_b', 'plan_pro', 'ACTIVE', 'MONTHLY', NOW() - INTERVAL '5 days', NOW() + INTERVAL '25 days', NOW());

      INSERT INTO "SubscriptionPayment" ("id", "subscriptionId", "tenantId", "amountPaise", "status", "provider", "providerPaymentId") VALUES
        ('sp_a1', 'sub_a', 't_a', 249900, 'COMPLETED', 'RAZORPAY', 'pay_sub_a1');

      INSERT INTO "DemoRequest" ("id", "name", "email", "phone", "restaurantName", "city", "status") VALUES
        ('demo_1', 'Lead One', 'lead@test.com', '9876543210', 'Lead Cafe', 'Chennai', 'NEW');

      INSERT INTO "Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "subtotalPaise", "taxPaise", "discountPaise", "serviceChargePaise", "totalPaise", "isPaid", "createdAt", "updatedAt") VALUES
        ('ord_a1', 't_a', 'o_a1', 'A-101', 'DINE_IN', 'DINE_IN', 'COMPLETED', 100000, 5000, 0, 0, 105000, true, NOW(), NOW()),
        ('ord_a1_unverified', 't_a', 'o_a1', 'A-102', 'DINE_IN', 'DINE_IN', 'OPEN', 50000, 2500, 0, 0, 52500, false, NOW(), NOW()),
        ('ord_a2', 't_a', 'o_a2', 'A-201', 'TAKEAWAY', 'TAKEAWAY', 'COMPLETED', 80000, 4000, 0, 0, 84000, true, NOW(), NOW()),
        ('ord_b1', 't_b', 'o_b1', 'B-101', 'DINE_IN', 'DINE_IN', 'COMPLETED', 200000, 10000, 0, 0, 210000, true, NOW(), NOW());

      INSERT INTO "Payment" ("id", "orderId", "tenantId", "outletId", "amountPaise", "method", "status", "reference") VALUES
        ('pay_a1', 'ord_a1', 't_a', 'o_a1', 105000, 'CASH', 'COMPLETED', 'cash_a1'),
        ('pay_a1_gw', 'ord_a1_unverified', 't_a', 'o_a1', 52500, 'RAZORPAY_ONLINE', 'PENDING', 'rzp_pending_1'),
        ('pay_b1', 'ord_b1', 't_b', 'o_b1', 210000, 'UPI', 'COMPLETED', 'upi_b1');

      INSERT INTO "Expense" ("id", "tenantId", "outletId", "category", "amountPaise", "note", "createdAt") VALUES
        ('exp_a1', 't_a', 'o_a1', 'Utilities', 15000, 'Alpha A1 Power', NOW()),
        ('exp_a2', 't_a', 'o_a2', 'Supplies', 20000, 'Alpha A2 Supplies', NOW()),
        ('exp_b1', 't_b', 'o_b1', 'Rent', 99000, 'Beta Secret Rent', NOW());
    `);

    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = appUrl;
    process.env.PG_POOL_MAX = "1";
    process.env.JWT_SECRET = "isolated_test_jwt_secret_key_for_2c4b2";
    process.env.PLATFORM_MFA_SECRET = "isolated_platform_mfa_secret_32bytes!";

    appPool = new pg.Pool({ connectionString: appUrl, max: 1 });
    appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });

    const dbMod = await import("../src/lib/db");
    (dbMod as any).prisma = appPrisma;

    const rlsCtxMod = await import("../src/lib/rls-context");
    const totpMod = await import("../src/lib/platform-totp");

    const platTenantsRoute = await import("../src/app/api/platform/tenants/route");
    const platOutletsRoute = await import("../src/app/api/platform/outlets/route");
    const platUsersRoute = await import("../src/app/api/platform/users/route");
    const platSubsRoute = await import("../src/app/api/platform/subscriptions/route");
    const platPaymentsRoute = await import("../src/app/api/platform/payments/route");
    const platInvoicesRoute = await import("../src/app/api/platform/invoices/route");
    const platRevenueRoute = await import("../src/app/api/platform/revenue/route");
    const platNotifRoute = await import("../src/app/api/platform/notifications/route");
    const platSettingsRoute = await import("../src/app/api/platform/settings/route");
    const plat2faSetupRoute = await import("../src/app/api/platform/2fa/setup/route");
    const plat2faConfirmRoute = await import("../src/app/api/platform/2fa/confirm/route");
    const plat2faStatusRoute = await import("../src/app/api/platform/2fa/status/route");
    const plat2faVerifyRoute = await import("../src/app/api/platform/2fa/verify/route");
    const plat2faLockRoute = await import("../src/app/api/platform/2fa/lock/route");

    const financeRoute = await import("../src/app/api/finance/route");
    const expensesRoute = await import("../src/app/api/expenses/route");
    const dayEndRoute = await import("../src/app/api/day-end/route");
    const reconciliationRoute = await import("../src/app/api/reconciliation/route");
    const reportsRoute = await import("../src/app/api/reports/route");
    const reportsExportRoute = await import("../src/app/api/reports/export/route");
    const reportsAuditRoute = await import("../src/app/api/reports/audit/route");
    const reportsSchedulesRoute = await import("../src/app/api/reports/schedules/route");

    let passed = 0;
    const total = 22;

    // 1. Ordinary tenant OWNER cannot access platform_admin endpoints
    setActor("clk_owner_a", "t_a");
    const r1a = await platTenantsRoute.GET(makeReq("/api/platform/tenants"));
    const r1b = await platRevenueRoute.GET();
    const r1c = await platSettingsRoute.GET();
    assert.equal(r1a.status, 403);
    assert.equal(r1b.status, 403);
    assert.equal(r1c.status, 403);
    passed++;

    // 2. Manager cannot activate platform_admin mode in PostgreSQL RLS
    const mgrTenants = await rlsCtxMod.withRlsTransaction(
      { userId: "u_fin_mgr_a", clerkUserId: "clk_fin_mgr_a", accessMode: "platform_admin" },
      (tx) => tx.tenant.findMany(),
      { client: appPrisma }
    );
    assert.equal(mgrTenants.length, 0, "Manager must see 0 rows even if platform_admin GUC is set");
    passed++;

    // 3. Spoofed isPlatformAdmin request fields are rejected
    setActor("clk_owner_a", "t_a", { spoofAdminJwt: true });
    const r3 = await platUsersRoute.GET();
    assert.equal(r3.status, 403);
    passed++;

    // 4. Valid PLATFORM_OWNER can perform authorized platform operations
    setActor("clk_plat_owner");
    const r4Tenants = await platTenantsRoute.GET(makeReq("/api/platform/tenants"));
    assert.equal(r4Tenants.status, 200);
    const d4Tenants = await r4Tenants.json();
    assert.equal(d4Tenants.tenants.length, 2);
    const r4Rev = await platRevenueRoute.GET();
    assert.equal(r4Rev.status, 200);
    const d4Rev = await r4Rev.json();
    assert.equal(d4Rev.metrics.totalRegisteredBusinesses, 2);
    const r4Outlets = await platOutletsRoute.GET(makeReq("/api/platform/outlets"));
    assert.equal(r4Outlets.status, 200);
    const r4Subs = await platSubsRoute.GET(makeReq("/api/platform/subscriptions"));
    assert.equal(r4Subs.status, 200);
    const r4Inv = await platInvoicesRoute.GET(makeReq("/api/platform/invoices"));
    assert.equal(r4Inv.status, 200);
    const r4Notif = await platNotifRoute.GET(makeReq("/api/platform/notifications"));
    assert.equal(r4Notif.status, 200);
    const r4Patch = await platTenantsRoute.PATCH(
      makeReq("/api/platform/tenants", "PATCH", {
        action: "UPDATE_TENANT",
        tenantId: "t_b",
        onboardingComplete: true,
        reason: "Verified onboarding",
      })
    );
    assert.equal(r4Patch.status, 200);
    passed++;

    // 5. Platform MFA records are restricted to authorized user + full TOTP flow
    const r5Setup = await plat2faSetupRoute.POST();
    assert.equal(r5Setup.status, 200);
    const d5Setup = await r5Setup.json();
    const validTotp = totpMod.computeTotpAtStep(
      totpMod.decodeBase32(d5Setup.manualKey),
      Math.floor(Date.now() / 30000)
    );
    const r5Confirm = await plat2faConfirmRoute.POST(
      makeReq("/api/platform/2fa/confirm", "POST", { code: validTotp })
    );
    assert.equal(r5Confirm.status, 200);
    const r5Status = await plat2faStatusRoute.GET();
    assert.equal(r5Status.status, 200);
    const d5Status = await r5Status.json();
    assert.equal(d5Status.totpEnabled, true);
    const r5Lock = await plat2faLockRoute.POST();
    assert.equal(r5Lock.status, 200);
    // Verify with backup code
    const d5Confirm = await r5Confirm.json();
    const r5Verify = await plat2faVerifyRoute.POST(
      makeReq("/api/platform/2fa/verify", "POST", { code: d5Confirm.backupCodes[0] })
    );
    assert.equal(r5Verify.status, 200);
    const savedPlatMfaCookie = authState.cookies["restronex_platform_mfa"];
    assert.ok(savedPlatMfaCookie);
    // Cross-user MFA isolation check
    const crossMfaRows = await rlsCtxMod.withRlsTransaction(
      { userId: "u_owner_a", clerkUserId: "clk_owner_a", accessMode: "platform_admin" },
      (tx) => tx.platformMfaCredential.findMany(),
      { client: appPrisma }
    );
    assert.equal(crossMfaRows.length, 0);
    passed++;

    // 6. Platform operations create appropriate AuditLog records
    const platLogs = await adminPool.query(
      `SELECT "action" FROM "AuditLog" WHERE "userId" = 'u_plat_owner' ORDER BY "createdAt" DESC`
    );
    const actions = platLogs.rows.map((r) => r.action);
    assert.ok(actions.includes("PLATFORM_TENANT_UPDATED"));
    assert.ok(actions.includes("PLATFORM_MFA_TOTP_ENROLLED"));
    passed++;

    // 7. Tenant A cannot read Tenant B expenses
    setActor("clk_owner_a", "t_a");
    const r7Cross = await expensesRoute.GET(makeReq("/api/expenses?tenantId=t_b"));
    assert.equal(r7Cross.status, 403);
    const r7Own = await expensesRoute.GET(makeReq("/api/expenses"));
    assert.equal(r7Own.status, 200);
    const d7Own = await r7Own.json();
    assert.ok(d7Own.every((e: any) => e.tenantId === "t_a"));
    assert.ok(!d7Own.some((e: any) => e.note === "Beta Secret Rent"));
    passed++;

    // 8. Finance Manager A cannot access unauthorized outlets (o_a2)
    setActor("clk_fin_mgr_a", "t_a");
    const r8Fin = await financeRoute.GET(makeReq("/api/finance?outletId=o_a2"));
    assert.equal(r8Fin.status, 403);
    const r8Exp = await expensesRoute.GET(makeReq("/api/expenses?outletId=o_a2"));
    assert.equal(r8Exp.status, 403);
    const r8DayEnd = await dayEndRoute.POST(
      makeReq("/api/day-end", "POST", { outletId: "o_a2", countedCashPaise: 0 })
    );
    assert.equal(r8DayEnd.status, 403);
    passed++;

    // 9. Cross-tenant payment reconciliation is rejected
    setActor("clk_owner_a", "t_a");
    const r9 = await reconciliationRoute.POST(
      makeReq("/api/reconciliation", "POST", { orderId: "ord_b1", status: "RESOLVED" })
    );
    assert.equal(r9.status, 404);
    passed++;

    // 10. Invalid order/payment associations (unverified PENDING gateway) are rejected
    const r10 = await reconciliationRoute.POST(
      makeReq("/api/reconciliation", "POST", { orderId: "ord_a1_unverified", status: "RESOLVED" })
    );
    assert.equal(r10.status, 400);
    passed++;

    // 11. Duplicate financial operations are prevented
    const r11First = await reconciliationRoute.POST(
      makeReq("/api/reconciliation", "POST", { orderId: "ord_a1", status: "RESOLVED" })
    );
    assert.equal(r11First.status, 200);
    const r11Dup = await reconciliationRoute.POST(
      makeReq("/api/reconciliation", "POST", { orderId: "ord_a1", status: "RESOLVED" })
    );
    assert.equal(r11Dup.status, 409);
    setActor("clk_plat_owner");
    authState.cookies["restronex_platform_mfa"] = savedPlatMfaCookie;
    const r11Refund1 = await platPaymentsRoute.POST(
      makeReq("/api/platform/payments", "POST", {
        action: "PROCESS_REFUND",
        paymentId: "sp_a1",
        reason: "Test refund",
      })
    );
    assert.equal(r11Refund1.status, 200);
    const r11Refund2 = await platPaymentsRoute.POST(
      makeReq("/api/platform/payments", "POST", {
        action: "PROCESS_REFUND",
        paymentId: "sp_a1",
        reason: "Duplicate refund",
      })
    );
    assert.equal(r11Refund2.status, 400);
    passed++;

    // 12. Settled / open-order Day-End period restrictions & negative expense rejection
    setActor("clk_owner_a", "t_a");
    const r12Open = await dayEndRoute.POST(
      makeReq("/api/day-end", "POST", { outletId: "o_a1", forceCloseWithOpenOrders: false })
    );
    assert.equal(r12Open.status, 409);
    const r12Force = await dayEndRoute.POST(
      makeReq("/api/day-end", "POST", { outletId: "o_a1", forceCloseWithOpenOrders: true })
    );
    assert.equal(r12Force.status, 200);
    const r12NegExp = await expensesRoute.POST(
      makeReq("/api/expenses", "POST", { outletId: "o_a1", amountPaise: -500 })
    );
    assert.equal(r12NegExp.status, 400);
    passed++;

    // 13. Tenant A reports contain only Tenant A data
    const r13 = await reportsRoute.GET(makeReq("/api/reports?rangePreset=LAST_30_DAYS"));
    assert.equal(r13.status, 200);
    const d13 = await r13.json();
    assert.ok(d13.outlets.every((o: any) => o.id.startsWith("o_a")));
    const r13Audit = await reportsAuditRoute.GET(makeReq("/api/reports/audit"));
    assert.equal(r13Audit.status, 200);
    const d13Audit = await r13Audit.json();
    assert.ok(!d13Audit.logs.some((l: any) => l.action === "PLATFORM_TENANT_UPDATED"));
    passed++;

    // 14. Cross-tenant report filters are rejected
    const r14 = await reportsRoute.GET(makeReq("/api/reports?tenantId=t_b"));
    assert.equal(r14.status, 403);
    passed++;

    // 15. Unauthorized outlet exports are rejected
    setActor("clk_fin_mgr_a", "t_a");
    const r15 = await reportsExportRoute.GET(makeReq("/api/reports/export?type=sales_daily&outletId=o_a2"));
    assert.equal(r15.status, 403);
    passed++;

    // 16. CSV outputs do not include foreign tenant records
    setActor("clk_owner_a", "t_a");
    const r16 = await reportsExportRoute.GET(makeReq("/api/reports/export?type=sales_daily"));
    assert.equal(r16.status, 200);
    const csvText = await r16.text();
    assert.ok(csvText.includes("Alpha Kitchen"));
    assert.ok(!csvText.includes("Beta Bistro"));
    passed++;

    // 17. Scheduled reports cannot leak data through external recipient or tenant overrides
    const r17Ext = await reportsSchedulesRoute.POST(
      makeReq("/api/reports/schedules", "POST", {
        action: "SAVE",
        schedule: { recipientEmail: "attacker@external.evil", outletScope: "ALL" },
      })
    );
    assert.equal(r17Ext.status, 403);
    const r17Tenant = await reportsSchedulesRoute.POST(
      makeReq("/api/reports/schedules", "POST", {
        action: "SAVE",
        tenantId: "t_b",
        schedule: { recipientEmail: "ownera@alpha.test", outletScope: "ALL" },
      })
    );
    assert.equal(r17Tenant.status, 403);
    const r17Valid = await reportsSchedulesRoute.POST(
      makeReq("/api/reports/schedules", "POST", {
        action: "SAVE",
        schedule: { recipientEmail: "finmgra@alpha.test", outletScope: "o_a1" },
      })
    );
    assert.equal(r17Valid.status, 200);
    passed++;

    // 18. Missing tenant context fails closed
    const noTenantExpenses = await appPrisma.expense.findMany();
    assert.equal(noTenantExpenses.length, 0);
    passed++;

    // 19. Missing platform-admin authorization fails closed
    await assert.rejects(async () => {
      await rlsCtxMod.withRlsTransaction(
        { userId: "u_owner_a", clerkUserId: "clk_owner_a", accessMode: "tenant_member", tenantId: "t_a" },
        (tx) =>
          tx.subscriptionPlan.create({
            data: {
              id: "plan_evil",
              name: "Evil Plan",
              slug: "evil",
              priceMonthlyPaise: 0,
              priceAnnualPaise: 0,
              maxOutlets: 99,
              maxUsers: 99,
              featuresJson: "[]",
            },
          }),
        { client: appPrisma! }
      );
    });
    passed++;

    // 20. Failed financial operations roll back cleanly
    await assert.rejects(async () => {
      await rlsCtxMod.withRlsTransaction(
        {
          userId: "u_owner_a",
          clerkUserId: "clk_owner_a",
          tenantId: "t_a",
          outletId: "o_a1",
          accessMode: "tenant_member",
        },
        async (tx) => {
          await tx.expense.create({
            data: {
              id: "exp_rollback_test",
              tenantId: "t_a",
              outletId: "o_a1",
              category: "Test",
              amountPaise: 12345,
            },
          });
          throw new Error("Simulated mid-tx financial failure");
        },
        { client: appPrisma! }
      );
    });
    const rbCheck = await adminPool.query(`SELECT id FROM "Expense" WHERE id = 'exp_rollback_test'`);
    assert.equal(rbCheck.rows.length, 0);
    passed++;

    // 21. Pooled connections do not retain previous tenant or platform context
    const gucRows = await appPool.query<{ mode: string | null; tid: string | null }>(
      `SELECT NULLIF(pg_catalog.current_setting('app.access_mode', true), '') AS mode,
              NULLIF(pg_catalog.current_setting('app.current_tenant_id', true), '') AS tid`
    );
    assert.equal(gucRows.rows[0]?.mode ?? null, null);
    assert.equal(gucRows.rows[0]?.tid ?? null, null);
    passed++;

    // 22. Concurrent requests with PG_POOL_MAX=1 do not deadlock
    setActor("clk_owner_a", "t_a");
    const concurrentRes = await Promise.all([
      financeRoute.GET(makeReq("/api/finance")),
      expensesRoute.GET(makeReq("/api/expenses")),
      reconciliationRoute.GET(makeReq("/api/reconciliation")),
      reportsRoute.GET(makeReq("/api/reports?rangePreset=LAST_7_DAYS")),
      reportsAuditRoute.GET(makeReq("/api/reports/audit")),
    ]);
    for (const res of concurrentRes) {
      assert.equal(res.status, 200);
    }
    passed++;

    assert.equal(unexpectedErrors.length, 0, `Unexpected errors: ${unexpectedErrors.join("; ")}`);
    console.log("PLATFORM_FINANCE_REPORTS_RLS_INTEGRATION_PASSED", JSON.stringify({ passed, total, unexpectedErrors: 0 }));
  } finally {
    if (appPrisma) await appPrisma.$disconnect().catch(() => { });
    if (appPool) await appPool.end().catch(() => { });
    if (adminPool) await adminPool.end().catch(() => { });
    try {
      execFileSync(findPgBin("pg_ctl"), ["-D", dataDir, "stop", "-m", "immediate"], {
        env,
        stdio: "pipe",
      });
    } catch { }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("PLATFORM_FINANCE_REPORTS_RLS_INTEGRATION_FAILED:", err);
  process.exit(1);
});
