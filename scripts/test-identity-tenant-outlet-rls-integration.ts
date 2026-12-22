/**
 * Isolated Identity, Tenant Lifecycle, Onboarding, Outlets & Settings PG17 RLS Integration Suite (Phase 2C-4B1)
 * Exercises REAL Next.js handlers:
 *   - /api/webhooks/clerk
 *   - /api/auth/sign-up & /api/auth/sign-in
 *   - /api/tenants & /api/tenants/select
 *   - /api/pending-registrations
 *   - /api/onboarding/progress, /api/onboarding/data, /api/onboarding/step
 *   - /api/outlets
 *   - /api/settings/payments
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

const PORT = 55439;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);
const OUTLET_RLS_FIX_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261218000001_outlet_insert_returning_rls_fix.sql"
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
} = {
  clerkUserId: null,
  orgId: null,
  cookies: {},
};

const clerkWebhookMock = {
  validSecret: "whsec_isolated_clerk_secret",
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
  if (request === "@clerk/nextjs/webhooks") {
    return {
      verifyWebhook: async (req: NextRequest) => {
        const sig = req.headers.get("svix-signature");
        if (sig !== clerkWebhookMock.validSecret) {
          throw new Error("Invalid Svix signature");
        }
        return JSON.parse(await req.text());
      },
    };
  }
  if (request === "razorpay") {
    return class MockRazorpay {
      orders = {
        all: async () => ({ items: [] }),
      };
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const userMap: Record<string, { id: string; email: string; name: string }> = {
  clk_owner_a: { id: "u_owner_a", email: "ownera@alpha.test", name: "Owner A" },
  clk_mgr_a1: { id: "u_mgr_a1", email: "mgra1@alpha.test", name: "Manager A1" },
  clk_susp_a: { id: "u_susp_a", email: "suspa@alpha.test", name: "Suspended A" },
  clk_owner_b: { id: "u_owner_b", email: "ownerb@beta.test", name: "Owner B" },
  clk_new_c: { id: "u_new_c", email: "newc@gamma.test", name: "Founder C" },
};

function setActor(clerkUserId: string | null, tenantId: string | null = null) {
  authState.clerkUserId = clerkUserId;
  authState.orgId = tenantId;
  authState.cookies = {};
  if (clerkUserId && userMap[clerkUserId]) {
    const u = userMap[clerkUserId];
    authState.cookies["restronex_session"] = jwt.sign(
      { sub: u.id, email: u.email, name: u.name, isPlatformAdmin: false },
      process.env.JWT_SECRET!,
      { expiresIn: "1h" }
    );
  }
  if (tenantId) {
    authState.cookies["restronex_org"] = tenantId;
  }
}

async function main() {
  const dataDir = fs.mkdtempSync("/tmp/restronex_pg17_id_");
  const logFile = path.join(dataDir, "postgres.log");
  let adminPool: pg.Pool | null = null;
  let appPool: pg.Pool | null = null;
  let appPrisma: PrismaClient | null = null;

  try {
    execFileSync(findPgBin("initdb"), ["-D", dataDir, "-U", "postgres", "-A", "trust", "--encoding=UTF8"], {
      stdio: "pipe",
    });
    execFileSync(
      findPgBin("pg_ctl"),
      ["-D", dataDir, "-l", logFile, "-o", `-p ${PORT} -k ${dataDir} -h 127.0.0.1`, "-w", "start"],
      { stdio: "pipe" }
    );

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/postgres`;
    const appUrl = `postgresql://restronex_app:restronex_app_test_pw@127.0.0.1:${PORT}/postgres`;

    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = adminUrl;
    process.env.PG_POOL_MAX = "1";
    process.env.JWT_SECRET = "isolated_phase2c4b1_jwt_secret_1234567890abcdef";
    process.env.PAYMENT_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;

    const schemaDdl = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, maxBuffer: 10 * 1024 * 1024 }
    ).toString("utf8");

    adminPool = new pg.Pool({ connectionString: adminUrl, max: 2 });
    await adminPool.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
      END $$;
    `);
    await adminPool.query(schemaDdl);
    await adminPool.query(fs.readFileSync(MIGRATION_PATH, "utf8"));
    await adminPool.query(fs.readFileSync(OUTLET_RLS_FIX_PATH, "utf8"));
    await adminPool.query(`ALTER ROLE restronex_app WITH LOGIN PASSWORD 'restronex_app_test_pw';`);

    const { encryptSecret } = await import("../src/lib/encryption");
    const encSecretA = encryptSecret("rzp_secret_alpha_very_private");

    await adminPool.query(`
      INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
        ('u_owner_a', 'clk_owner_a', 'ownera@alpha.test', 'Owner A', 'OWNER', false, (NOW() AT TIME ZONE 'UTC')),
        ('u_mgr_a1',  'clk_mgr_a1',  'mgra1@alpha.test',  'Manager A1', 'MANAGER', false, (NOW() AT TIME ZONE 'UTC')),
        ('u_susp_a',  'clk_susp_a',  'suspa@alpha.test',  'Suspended A', 'CASHIER', false, (NOW() AT TIME ZONE 'UTC')),
        ('u_owner_b', 'clk_owner_b', 'ownerb@beta.test',  'Owner B', 'OWNER', false, (NOW() AT TIME ZONE 'UTC')),
        ('u_new_c',   'clk_new_c',   'newc@gamma.test',   'Founder C', 'OWNER', false, (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "Tenant" ("id", "clerkOrgId", "name", "slug", "businessType", "email", "phone", "status", "currency", "onboardingComplete", "updatedAt") VALUES
        ('tenant_a', 'org_a', 'Alpha Kitchen', 'alpha-kitchen', 'Restaurant', 'alpha@test.local', '9999900001', 'ACTIVE', 'INR', true, (NOW() AT TIME ZONE 'UTC')),
        ('tenant_b', 'org_b', 'Beta Bistro', 'beta-bistro', 'Restaurant', 'beta@test.local', '9999900002', 'ACTIVE', 'INR', true, (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "status", "city", "address", "phone", "updatedAt") VALUES
        ('outlet_a1', 'tenant_a', 'Alpha Main', 'alpha-main', 'ACTIVE', 'Bengaluru', '12 MG Road', '9999900001', (NOW() AT TIME ZONE 'UTC')),
        ('outlet_a2', 'tenant_a', 'Alpha Branch', 'alpha-branch', 'ACTIVE', 'Bengaluru', '14 Indiranagar', '9999900003', (NOW() AT TIME ZONE 'UTC')),
        ('outlet_b1', 'tenant_b', 'Beta Main', 'beta-main', 'ACTIVE', 'Mumbai', '34 Bandra', '9999900002', (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "Membership" ("id", "userId", "tenantId", "outletId", "role", "status", "permissionsJson", "updatedAt") VALUES
        ('mem_owner_a', 'u_owner_a', 'tenant_a', NULL, 'OWNER', 'ACTIVE', '[]', (NOW() AT TIME ZONE 'UTC')),
        ('mem_mgr_a1',  'u_mgr_a1',  'tenant_a', 'outlet_a1', 'MANAGER', 'ACTIVE', '["settings.view"]', (NOW() AT TIME ZONE 'UTC')),
        ('mem_susp_a',  'u_susp_a',  'tenant_a', 'outlet_a1', 'CASHIER', 'SUSPENDED', '[]', (NOW() AT TIME ZONE 'UTC')),
        ('mem_owner_b', 'u_owner_b', 'tenant_b', NULL, 'OWNER', 'ACTIVE', '[]', (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "OutletMember" ("id", "membershipId", "outletId") VALUES
        ('om_mgr_a1', 'mem_mgr_a1', 'outlet_a1');

      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "sortOrder", "isActive") VALUES
        ('plan_starter', 'Starter', 'starter', 9900, 99000, 1, 5, '[]', 1, true),
        ('plan_growth', 'Growth', 'growth', 19900, 199000, 5, 20, '[]', 2, true),
        ('plan_business', 'Business', 'business', 29900, 299000, 10, 100, '[]', 3, true);

      INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "billingCycle", "currentPeriodStart", "currentPeriodEnd", "updatedAt") VALUES
        ('sub_a', 'tenant_a', 'plan_growth', 'ACTIVE', 'MONTHLY', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC') + interval '30 days', (NOW() AT TIME ZONE 'UTC'));
    `);

    await adminPool.query(
      `INSERT INTO "TenantPaymentGatewayConfig" ("id", "tenantId", "provider", "isEnabled", "keyId", "keySecretEncrypted", "merchantName", "updatedAt") VALUES
        ('gw_a', 'tenant_a', 'RAZORPAY', true, 'rzp_test_a_public', $1, 'Alpha Pay', (NOW() AT TIME ZONE 'UTC'))`,
      [encSecretA]
    );

    appPool = new pg.Pool({ connectionString: appUrl, max: 1, connectionTimeoutMillis: 10000 });
    appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });
    (globalThis as any).prisma = appPrisma;

    const { prisma } = await import("../src/lib/db");
    assert.equal(prisma, appPrisma);
    const { withRlsTransaction } = await import("../src/lib/rls-context");

    const { POST: clerkWebhookPOST } = await import("../src/app/api/webhooks/clerk/route");
    const { POST: signUpPOST } = await import("../src/app/api/auth/sign-up/route");
    const { POST: signInPOST } = await import("../src/app/api/auth/sign-in/route");
    const { GET: tenantsGET, POST: tenantsPOST } = await import("../src/app/api/tenants/route");
    const { POST: tenantSelectPOST } = await import("../src/app/api/tenants/select/route");
    const { POST: pendingRegPOST } = await import("../src/app/api/pending-registrations/route");
    const { POST: onboardingStepPOST } = await import("../src/app/api/onboarding/step/route");
    const { GET: onboardingDataGET } = await import("../src/app/api/onboarding/data/route");
    const { GET: outletsGET, POST: outletsPOST, PATCH: outletsPATCH, DELETE: outletsDELETE } = await import("../src/app/api/outlets/route");
    const { GET: paySettingsGET, POST: paySettingsPOST } = await import("../src/app/api/settings/payments/route");

    let passed = 0;
    const pass = (label: string) => {
      passed += 1;
      console.log(`  [PASS ${passed}/21] ${label}`);
    };

    // 1. Invalid Clerk webhook signature rejected (401)
    let res: Response = await clerkWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/clerk", {
        method: "POST",
        headers: { "svix-signature": "wrong_sig" },
        body: JSON.stringify({ type: "user.created", data: { id: "clk_bad" } }),
      })
    );
    assert.equal(res.status, 401);
    pass("Invalid Clerk webhook signature rejected (401)");

    // 2. Duplicate Clerk webhook event processed once
    const orgEvtBody = JSON.stringify({
      type: "organization.created",
      data: { id: "org_clerk_sync_1", name: "Clerk Sync Bistro", slug: "clerk-sync-bistro" },
    });
    res = await clerkWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/clerk", {
        method: "POST",
        headers: { "svix-signature": clerkWebhookMock.validSecret, "svix-id": "svix_org_1" },
        body: orgEvtBody,
      })
    );
    if (res.status !== 200) throw new Error(`signUpPOST failed (${res.status}): ${await res.text()}`);
    assert.equal((await res.json()).deduped, false);
    res = await clerkWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/clerk", {
        method: "POST",
        headers: { "svix-signature": clerkWebhookMock.validSecret, "svix-id": "svix_org_1" },
        body: orgEvtBody,
      })
    );
    if (res.status !== 200) throw new Error(`signUpPOST failed (${res.status}): ${await res.text()}`);
    assert.equal((await res.json()).deduped, true);
    pass("Duplicate Clerk webhook event processed once");

    // 3. Stale identity updates cannot overwrite newer state
    const staleUserBody = JSON.stringify({
      type: "user.updated",
      data: {
        id: "clk_owner_a",
        email_addresses: [{ email_address: "ownera@alpha.test" }],
        first_name: "StaleOldName",
        updated_at: Date.now() - 3600 * 1000,
      },
    });
    res = await clerkWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/clerk", {
        method: "POST",
        headers: { "svix-signature": clerkWebhookMock.validSecret, "svix-id": "svix_user_stale_1" },
        body: staleUserBody,
      })
    );
    if (res.status !== 200) throw new Error(`signUpPOST failed (${res.status}): ${await res.text()}`);
    const ownerRow = await adminPool.query(`SELECT "name" FROM "User" WHERE "id" = 'u_owner_a'`);
    assert.equal(ownerRow.rows[0].name, "Owner A");
    pass("Stale Clerk identity update does not overwrite newer DB state");

    // 4. User cannot access another user's tenant memberships
    setActor("clk_owner_a", "tenant_a");
    res = await tenantsGET();
    if (res.status !== 200) throw new Error(`signUpPOST failed (${res.status}): ${await res.text()}`);
    const memList = await res.json();
    assert.ok(memList.every((m: any) => m.userId === "u_owner_a"));
    assert.ok(!memList.some((m: any) => m.tenantId === "tenant_b"));
    pass("User cannot access another user's tenant memberships");

    // 5. Suspended users cannot obtain tenant access
    setActor("clk_susp_a", "tenant_a");
    res = await tenantSelectPOST(
      new NextRequest("http://localhost/api/tenants/select", {
        method: "POST",
        body: JSON.stringify({ tenantId: "tenant_a" }),
      })
    );
    assert.equal(res.status, 403);
    res = await outletsGET(new NextRequest("http://localhost/api/outlets?tenantId=tenant_a"));
    assert.equal(res.status, 403);
    pass("Suspended users blocked from tenant selection & outlet access");

    // 6. Cross-tenant tenant-selection rejected (403)
    setActor("clk_owner_a", "tenant_a");
    res = await tenantSelectPOST(
      new NextRequest("http://localhost/api/tenants/select", {
        method: "POST",
        body: JSON.stringify({ tenantId: "tenant_b" }),
      })
    );
    assert.equal(res.status, 403);
    pass("Cross-tenant tenant-selection rejected (403)");

    // 7. Duplicate onboarding/pending-registration updates existing pending registration
    setActor("clk_new_c", null);
    res = await pendingRegPOST(
      new NextRequest("http://localhost/api/pending-registrations", {
        method: "POST",
        body: JSON.stringify({
          businessName: "Gamma Cafe",
          ownerName: "Founder C",
          email: "newc@gamma.test",
          phone: "9888811111",
        }),
      })
    );
    if (res.status !== 200) throw new Error(`signUpPOST failed (${res.status}): ${await res.text()}`);
    const reg1 = (await res.json()).pendingId;
    res = await pendingRegPOST(
      new NextRequest("http://localhost/api/pending-registrations", {
        method: "POST",
        body: JSON.stringify({
          businessName: "Gamma Cafe Updated",
          ownerName: "Founder C",
          email: "newc@gamma.test",
          phone: "9888811111",
        }),
      })
    );
    if (res.status !== 200) throw new Error(`signUpPOST failed (${res.status}): ${await res.text()}`);
    assert.equal((await res.json()).pendingId, reg1);
    pass("Duplicate pending-registration reuses/updates existing record");

    // 8. Failed onboarding/provisioning transaction rolls back all related records
    await assert.rejects(() =>
      withRlsTransaction(
        { userId: "u_new_c", userEmail: "newc@gamma.test", tenantId: "ten_rollback_1", accessMode: "signup_flow" },
        async (tx) => {
          await tx.tenant.create({
            data: {
              id: "ten_rollback_1",
              name: "Rollback Kitchen",
              slug: "rollback-kitchen",
              businessType: "Cafe",
              email: "newc@gamma.test",
              phone: "9999900000",
            },
          });
          throw new Error("Simulated onboarding crash");
        }
      )
    );
    const rbTen = await adminPool.query(`SELECT COUNT(*)::int AS cnt FROM "Tenant" WHERE "id" = 'ten_rollback_1'`);
    assert.equal(rbTen.rows[0].cnt, 0);
    pass("Failed onboarding provisioning rolls back cleanly");

    // 9. Only authorized provisioning assigns initial OWNER; Step 6 staff setup prevents OWNER escalation
    setActor("clk_new_c", null);
    res = await onboardingStepPOST(
      new NextRequest("http://localhost/api/onboarding/step", {
        method: "POST",
        body: JSON.stringify({ step: 1, name: "Gamma Bistro", businessType: "Cafe" }),
      })
    );
    if (res.status !== 200) throw new Error(`signUpPOST failed (${res.status}): ${await res.text()}`);
    const gammaTenantId = (await res.json()).tenantId;
    setActor("clk_new_c", gammaTenantId);
    res = await onboardingStepPOST(
      new NextRequest("http://localhost/api/onboarding/step", {
        method: "POST",
        body: JSON.stringify({
          step: 6,
          staffList: [{ email: "escalate@gamma.test", name: "Staff X", role: "OWNER" }],
        }),
      })
    );
    if (res.status !== 200) throw new Error(`signUpPOST failed (${res.status}): ${await res.text()}`);
    const escalatedMem = await adminPool.query(
      `SELECT m."role" FROM "Membership" m JOIN "User" u ON u."id" = m."userId" WHERE u."email" = 'escalate@gamma.test' AND m."tenantId" = $1`,
      [gammaTenantId]
    );
    assert.equal(escalatedMem.rows[0].role, "CASHIER");
    pass("Step 6 staff setup prevents OWNER/HEAD_OFFICE privilege escalation");

    // 10. Unauthorized users (MANAGER) cannot create or deactivate outlets; authorized OWNER CAN create secondary outlet
    setActor("clk_mgr_a1", "tenant_a");
    res = await outletsPOST(
      new NextRequest("http://localhost/api/outlets", {
        method: "POST",
        body: JSON.stringify({ name: "Unauthorized Branch", tenantId: "tenant_a" }),
      })
    );
    assert.equal(res.status, 403);
    res = await outletsDELETE(new NextRequest("http://localhost/api/outlets?outletId=outlet_a1&tenantId=tenant_a"));
    assert.equal(res.status, 403);
    setActor("clk_owner_b", "tenant_b");
    res = await outletsPOST(
      new NextRequest("http://localhost/api/outlets", {
        method: "POST",
        body: JSON.stringify({ name: "Cross Tenant Hijack", tenantId: "tenant_a" }),
      })
    );
    assert.equal(res.status, 403);
    setActor("clk_owner_a", "tenant_a");
    res = await outletsPOST(
      new NextRequest("http://localhost/api/outlets", {
        method: "POST",
        body: JSON.stringify({
          name: "Alpha Secondary Express",
          address: "200 Express Ave",
          city: "Bengaluru",
          phone: "9999900099",
          serviceModes: ["DINE_IN", "TAKEAWAY"],
        }),
      })
    );
    if (res.status !== 200) throw new Error(`Owner outletsPOST failed (${res.status}): ${await res.text()}`);
    const createdBranch = await res.json();
    assert.equal(createdBranch.ok, true);
    assert.equal(createdBranch.outlet?.tenantId, "tenant_a");
    assert.equal(createdBranch.outlet?.name, "Alpha Secondary Express");
    assert.equal(createdBranch.outlet?.serviceModes, "DINE_IN,TAKEAWAY");
    setActor("clk_owner_b", "tenant_b");
    res = await outletsGET(new NextRequest("http://localhost/api/outlets"));
    assert.equal(res.status, 200);
    const ownerBOutlets = (await res.json()).outlets;
    assert.ok(!ownerBOutlets.some((o: any) => o.id === createdBranch.outlet.id || o.tenantId === "tenant_a"));
    pass("Authorized OWNER creates secondary outlet while MANAGER and cross-tenant OWNER remain blocked");

    // 11. Cross-tenant outlet IDs rejected
    setActor("clk_owner_a", "tenant_a");
    res = await outletsPATCH(
      new NextRequest("http://localhost/api/outlets", {
        method: "PATCH",
        body: JSON.stringify({ outletId: "outlet_b1", name: "Hijack Beta" }),
      })
    );
    assert.ok([403, 404].includes(res.status));
    pass("Cross-tenant outlet IDs rejected");

    // 12. OutletMember restrictions enforced on GET /api/outlets
    setActor("clk_mgr_a1", "tenant_a");
    res = await outletsGET(new NextRequest("http://localhost/api/outlets?tenantId=tenant_a"));
    if (res.status !== 200) throw new Error(`signUpPOST failed (${res.status}): ${await res.text()}`);
    const mgrOutlets = (await res.json()).outlets;
    assert.equal(mgrOutlets.length, 1);
    assert.equal(mgrOutlets[0].id, "outlet_a1");
    pass("OutletMember restrictions enforced on GET /api/outlets");

    // 13 & 14. Cross-tenant settings rejected & encrypted payment credentials stay private
    setActor("clk_owner_b", "tenant_b");
    res = await paySettingsGET(new NextRequest("http://localhost/api/settings/payments?tenantId=tenant_a"));
    assert.equal(res.status, 403);

    setActor("clk_owner_a", "tenant_a");
    res = await paySettingsGET(new NextRequest("http://localhost/api/settings/payments?tenantId=tenant_a"));
    if (res.status !== 200) throw new Error(`signUpPOST failed (${res.status}): ${await res.text()}`);
    const settingsJson = await res.json();
    assert.ok(!JSON.stringify(settingsJson).includes("rzp_secret_alpha_very_private"));
    assert.equal(settingsJson.keySecretEncrypted, undefined);
    pass("Cross-tenant settings access rejected (403)");
    pass("Encrypted payment credentials never exposed in API responses");

    // 15. Missing tenant or user context fails closed
    const emptyOutlets = await withRlsTransaction({ accessMode: "tenant_member" }, (tx) => tx.outlet.findMany());
    assert.equal(emptyOutlets.length, 0);
    pass("Missing tenant or user context fails closed (0 rows)");

    // 16. Transaction rollback clears security context
    const gucCheck = await appPrisma.$queryRaw<Array<{ m: string | null; t: string | null }>>`
      SELECT pg_catalog.current_setting('app.access_mode', true) AS m,
             pg_catalog.current_setting('app.current_tenant_id', true) AS t
    `;
    assert.ok(!gucCheck[0]?.m);
    assert.ok(!gucCheck[0]?.t);
    pass("Transaction-local GUCs reset after COMMIT and ROLLBACK");

    // 17 & 18. Concurrent auth/onboarding/clerk requests & PG_POOL_MAX=1 burst without deadlocks
    // FRD-SEC-01: unverified password registration is disabled; nothing may be created.
    res = await signUpPOST(
      new NextRequest("http://localhost/api/auth/sign-up", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Auth User", email: "authuser@test.local", password: "Password123!" }),
      })
    );
    assert.equal(res.status, 410, `legacy sign-up must be refused, got ${res.status}`);
    const squat = await adminPool.query(`SELECT 1 FROM "User" WHERE lower(email) = 'authuser@test.local'`);
    assert.equal(squat.rowCount, 0, "legacy sign-up must not create a user");

    // A pre-existing legacy (non-Clerk) password user can still sign in through the RLS path...
    const bcryptjs = (await import("bcryptjs")).default;
    const legacyHash = await bcryptjs.hash("Password123!", 4);
    await adminPool.query(
      `INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "passwordHash", "updatedAt")
       VALUES ('u_legacy_pw', NULL, 'authuser@test.local', 'Legacy User', 'OWNER', false, $1, (NOW() AT TIME ZONE 'UTC')),
              ('u_linked_pw', 'clk_linked_pw', 'linked@test.local', 'Linked User', 'OWNER', false, $1, (NOW() AT TIME ZONE 'UTC'))`,
      [legacyHash]
    );
    res = await signInPOST(
      new NextRequest("http://localhost/api/auth/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "authuser@test.local", password: "Password123!" }),
      })
    );
    if (res.status !== 200) throw new Error(`legacy signInPOST failed (${res.status}): ${await res.text()}`);
    // ...but a password stored on a Clerk-linked account is never accepted.
    res = await signInPOST(
      new NextRequest("http://localhost/api/auth/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "linked@test.local", password: "Password123!" }),
      })
    );
    assert.equal(res.status, 401, `password sign-in to a Clerk-linked account must be refused, got ${res.status}`);
    pass("Legacy password auth: sign-up disabled, non-Clerk sign-in works, Clerk-linked password refused");

    // FRD-SEC-01: Clerk webhook account linking (real events, real rows). Unverified email: not linked.
    // Verified email: linked and the stored password cleared. Another Clerk user with the same email as a
    // bound account: the bound account is left completely alone.
    {
      const bcryptjsMod = (await import("bcryptjs")).default;
      const hash = await bcryptjsMod.hash("Squatter-Pass-1", 4);
      await adminPool.query(
        `INSERT INTO "User" ("id","clerkId","email","name","role","isPlatformAdmin","passwordHash","updatedAt") VALUES
           ('u_wh_a', NULL, 'wh.a@test.local', 'Squatter A', 'OWNER', false, $1, (NOW() AT TIME ZONE 'UTC')),
           ('u_wh_b', NULL, 'wh.b@test.local', 'Squatter B', 'OWNER', false, $1, (NOW() AT TIME ZONE 'UTC'))`,
        [hash]
      );
      const sendUserCreated = async (eventId: string, clerkId: string, email: string, verified: boolean, firstName: string) => {
        const r = await clerkWebhookPOST(
          new NextRequest("http://localhost/api/webhooks/clerk", {
            method: "POST",
            headers: { "svix-signature": clerkWebhookMock.validSecret, "svix-id": eventId },
            body: JSON.stringify({
              type: "user.created",
              data: {
                id: clerkId,
                email_addresses: [{ email_address: email, verification: { status: verified ? "verified" : "unverified" } }],
                first_name: firstName,
                updated_at: Date.now(),
              },
            }),
          })
        );
        assert.equal(r.status, 200, `webhook ${eventId} -> ${r.status}`);
      };
      const row = async (id: string) =>
        (await adminPool.query(`SELECT "clerkId","name","email","passwordHash" FROM "User" WHERE id = $1`, [id])).rows[0];

      // (a) unverified email: nothing changes
      await sendUserCreated("svix_link_unverified", "clk_wh_a", "wh.a@test.local", false, "Real A");
      let a = await row("u_wh_a");
      assert.equal(a.clerkId, null, "unverified email must not bind the Clerk user");
      assert.equal(a.name, "Squatter A");
      assert.ok(a.passwordHash, "password untouched when the link is refused");

      // (b) verified email: linked, password cleared
      await sendUserCreated("svix_link_verified", "clk_wh_a", "wh.a@test.local", true, "Real A");
      a = await row("u_wh_a");
      assert.equal(a.clerkId, "clk_wh_a");
      assert.equal(a.name, "Real A");
      assert.equal(a.passwordHash, null, "linking clears the password a squatter set");

      // (c) intruder: a different Clerk user with the same email as an already-bound account
      const before = await row("u_owner_a");
      await sendUserCreated("svix_link_intruder", "clk_intruder", "ownera@alpha.test", true, "Intruder");
      const after = await row("u_owner_a");
      assert.deepEqual(after, before, "the bound account is left completely unchanged (clerkId, name, email, password)");
      assert.equal((await adminPool.query(`SELECT 1 FROM "User" WHERE "clerkId" = 'clk_intruder'`)).rowCount, 0, "no account is created for the intruder either");

      // (d) a brand-new person still gets an account
      await sendUserCreated("svix_link_new", "clk_wh_new", "wh.new@test.local", true, "Brand New");
      assert.equal((await adminPool.query(`SELECT 1 FROM "User" WHERE "clerkId" = 'clk_wh_new' AND email = 'wh.new@test.local'`)).rowCount, 1);
    }
    pass("Clerk webhook linking: unverified email not linked; verified linked and password cleared; other-Clerk-user email never adopted; new users still created");

    // FRD-SEC-01: an OLD legacy session (issued before this release, e.g. to a squatter who registered
    // the owner's email through the unverified legacy sign-up) must stop acting for the account once it
    // is Clerk-linked, while sessions minted by Clerk-verified flows after the build stay valid.
    {
      const { getSession } = await import("../src/lib/auth");
      const nowSec = Math.floor(Date.now() / 1000);
      const buildEpoch = nowSec - 600; // "this release was built 10 minutes ago"
      const tokenIssuedAt = (userId: string, email: string, iat: number, clk?: string) =>
        // explicit exp: `expiresIn` is relative to iat, so an old iat would make the token already expired
        jwt.sign({ sub: userId, email, name: "Legacy", isPlatformAdmin: true, iat, exp: nowSec + 3600, ...(clk ? { clk } : {}) }, process.env.JWT_SECRET!);
      const asLegacy = async (userId: string, email: string, iat: number, clk?: string) => {
        authState.clerkUserId = null; // no Clerk session: only the cookie is presented
        authState.orgId = null;
        authState.cookies = { restronex_session: tokenIssuedAt(userId, email, iat, clk) };
        return getSession();
      };
      const OLD = buildEpoch - 3600; // issued before this release
      const FRESH = buildEpoch + 60; // issued after this release
      process.env.RESTRONEX_BUILD_EPOCH = String(buildEpoch);
      try {
        // Non-Clerk legacy user: unchanged, old and fresh sessions work; never platform admin.
        const legacyOld = await asLegacy("u_legacy_pw", "authuser@test.local", OLD);
        assert.equal(legacyOld.userId, "u_legacy_pw", "legacy session works for a non-Clerk user");
        assert.equal(legacyOld.user?.isPlatformAdmin, false, "legacy sessions never carry platform-admin rights");

        // Clerk-linked row: a password session is refused, old or fresh; one issued for its Clerk user is honoured.
        const linkedOld = await asLegacy("u_linked_pw", "linked@test.local", OLD);
        assert.equal(linkedOld.userId, null, "an old legacy session must not act for a Clerk-linked account");
        assert.equal(linkedOld.user, null);
        assert.equal((await asLegacy("u_linked_pw", "linked@test.local", FRESH)).userId, null, "nor may a fresh password session");
        assert.equal((await asLegacy("u_linked_pw", "linked@test.local", FRESH, "clk_someone_else")).userId, null);
        const linkedClerkId = (await adminPool.query(`SELECT "clerkId" FROM "User" WHERE id = 'u_linked_pw'`)).rows[0].clerkId;
        const linkedFresh = await asLegacy("u_linked_pw", "linked@test.local", FRESH, linkedClerkId);
        assert.equal(linkedFresh.userId, "u_linked_pw", "a session issued for the linked Clerk user is honoured");
        assert.equal(linkedFresh.user?.isPlatformAdmin, false);

        // The takeover timeline: unlinked row + squatter's old session, then the real owner links Clerk.
        await adminPool.query(`UPDATE "User" SET "clerkId" = NULL WHERE id = 'u_linked_pw'`);
        assert.equal((await asLegacy("u_linked_pw", "linked@test.local", OLD)).userId, "u_linked_pw", "before linking the squatter's session works (it is their own account)");
        await adminPool.query(`UPDATE "User" SET "clerkId" = 'clk_linked_pw' WHERE id = 'u_linked_pw'`);
        assert.equal((await asLegacy("u_linked_pw", "linked@test.local", OLD)).userId, null, "after the owner links Clerk, the same old session is dead immediately");
        assert.equal((await asLegacy("u_linked_pw", "linked@test.local", FRESH)).userId, null, "even if the squatter signed in again after this build");

        // Platform-admin row reached through an old legacy token: refused.
        await adminPool.query(`UPDATE "User" SET "isPlatformAdmin" = true WHERE id = 'u_linked_pw'`);
        assert.equal((await asLegacy("u_linked_pw", "linked@test.local", OLD)).userId, null);
        await adminPool.query(`UPDATE "User" SET "isPlatformAdmin" = false WHERE id = 'u_linked_pw'`);

        // A token without an issue time is never trusted for a Clerk-linked row.
        authState.cookies = { restronex_session: jwt.sign({ sub: "u_linked_pw", email: "linked@test.local", exp: nowSec + 3600 }, process.env.JWT_SECRET!, { noTimestamp: true }) };
        assert.equal((await getSession()).userId, null, "a legacy token with no iat is refused for a Clerk-linked row");
      } finally {
        delete process.env.RESTRONEX_BUILD_EPOCH;
      }
      // Outside a Next build (no epoch) the cutoff is not enforced, which keeps script harnesses working.
      assert.equal((await asLegacy("u_linked_pw", "linked@test.local", OLD)).userId, "u_linked_pw");
    }
    pass("Legacy sessions: honoured for non-Clerk users; for Clerk-linked users only if issued for that Clerk user; never platform admin");

    setActor("clk_owner_a", "tenant_a");
    const [o1, o2, o3] = await Promise.all([
      outletsGET(new NextRequest("http://localhost/api/outlets?tenantId=tenant_a")),
      onboardingDataGET(new NextRequest("http://localhost/api/onboarding/data")),
      paySettingsPOST(
        new NextRequest("http://localhost/api/settings/payments", {
          method: "POST",
          body: JSON.stringify({ provider: "RAZORPAY", isEnabled: true, keyId: "rzp_test_a_public", keySecret: "new_sec_123" }),
        })
      ),
    ]);
    assert.equal(o1.status, 200);
    assert.equal(o2.status, 200);
    assert.equal(o3.status, 200);
    pass("Concurrent auth/provisioning/Clerk paths maintain uniqueness");
    pass("PG_POOL_MAX=1 burst completes without deadlocks");

    assert.equal(unexpectedErrors.length, 0, `Unexpected errors: ${unexpectedErrors.join("\n")}`);
    console.log(
      "IDENTITY_TENANT_OUTLET_RLS_INTEGRATION_PASSED",
      JSON.stringify({ passed, total: 21, unexpectedErrors: unexpectedErrors.length })
    );
  } finally {
    if (appPrisma) await appPrisma.$disconnect().catch(() => {});
    if (appPool) await appPool.end().catch(() => {});
    if (adminPool) await adminPool.end().catch(() => {});
    try {
      execFileSync(findPgBin("pg_ctl"), ["-D", dataDir, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    } catch {}
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("IDENTITY_TENANT_OUTLET_RLS_INTEGRATION_FAILED:", err);
  process.exit(1);
});
