/**
 * Phase 58 — Tenant provisioning unification verification (ephemeral PG17).
 * Exercises REAL handlers against an isolated PostgreSQL cluster as
 * `restronex_app` (NOBYPASSRLS):
 *   - onboarding Step 1 creates tenant WITH default outlet/setting/tax/PENDING sub
 *   - Step 1 repeat is idempotent (no duplicate outlet/subscription)
 *   - PENDING subscription never satisfies entitlements
 *   - stale restronex_org cookie heals to verified OWNER membership (no cross-tenant write)
 *   - POST /api/tenants provisions outlet + PENDING sub + sample tables
 *   - Clerk webhook organization.created provisions outlet + setting + tax
 * Phase 58B additions (tenant provisioning concurrency remediation):
 *   - parallel ensureTenantDefaults() healing of one legacy tenant creates
 *     exactly 1 outlet / 1 setting / 1 CGST + 1 SGST / 1 PENDING sub
 *   - repeat healing, independent tenants, and rollback safety
 *   - onboarding Step 1 heal-create on a legacy outlet-less tenant
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import Module, { registerHooks } from "node:module";
import path from "node:path";
import jwt from "jsonwebtoken";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { NextRequest } from "next/server";

const PORT = 55458;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);

const unexpectedErrors: string[] = [];
process.on("unhandledRejection", (reason) => {
  unexpectedErrors.push(`UnhandledRejection: ${reason instanceof Error ? reason.stack || reason.message : String(reason)}`);
});
process.on("uncaughtException", (err) => {
  unexpectedErrors.push(`UncaughtException: ${err.stack || err.message}`);
});

function findPgBin(tool: string): string {
  const p = path.join(PG_BIN, tool);
  return fs.existsSync(p) ? p : tool;
}

const authState: { cookies: Record<string, string> } = { cookies: {} };
const clerkMockState: {
  enabled: boolean;
  userId: string | null;
  orgId: string | null;
  email: string;
} = { enabled: false, userId: null, orgId: null, email: "" };

const clerkMockServer = {
  auth: async () =>
    clerkMockState.enabled
      ? {
          userId: clerkMockState.userId,
          orgId: clerkMockState.orgId,
          sessionId: "sess_phase58c",
        }
      : { userId: null, orgId: null, sessionId: null },
  currentUser: async () =>
    clerkMockState.enabled && clerkMockState.userId
      ? {
          id: clerkMockState.userId,
          primaryEmailAddressId: "em_1",
          emailAddresses: [
            {
              id: "em_1",
              emailAddress: clerkMockState.email,
              verification: { status: "verified" },
            },
          ],
          fullName: "Concurrent Clerk Owner",
          firstName: "Concurrent",
          lastName: "Owner",
          imageUrl: null,
        }
      : null,
  verifyToken: async () => null,
  clerkClient: async () => ({
    organizations: {
      getOrganization: async ({ organizationId }: { organizationId: string }) => ({
        id: organizationId,
        name: "Concurrent Org 58C",
        slug: "concurrent-org-58c",
      }),
    },
  }),
};
(globalThis as any).__mockClerkServer58 = clerkMockServer;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@clerk/nextjs/server") {
      return { url: "mock://clerk-nextjs-server-58", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "mock://clerk-nextjs-server-58") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const m = globalThis.__mockClerkServer58;
          export const auth = (...args) => m.auth(...args);
          export const currentUser = (...args) => m.currentUser(...args);
          export const verifyToken = (...args) => m.verifyToken(...args);
          export const clerkClient = (...args) => m.clerkClient(...args);
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const originalLoad = (Module as any)._load;
(Module as any)._load = function patchedLoad(request: string, parent: any, isMain: boolean) {
  if (request === "@clerk/nextjs/server") {
    return clerkMockServer;
  }
  if (request === "next/headers") {
    return {
      cookies: async () => ({
        get: (k: string) =>
          authState.cookies[k] ? { name: k, value: authState.cookies[k] } : undefined,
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
        if (sig !== "whsec_phase58") throw new Error("Invalid Svix signature");
        return JSON.parse(await req.text());
      },
    };
  }
  if (request === "razorpay") {
    return class MockRazorpay {
      orders = { all: async () => ({ items: [] }) };
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const USERS: Record<string, { id: string; email: string; name: string }> = {
  a: { id: "u_phase58_a", email: "a@phase58.test", name: "Owner A" },
  b: { id: "u_phase58_b", email: "b@phase58.test", name: "Owner B" },
};

function setActor(key: "a" | "b", orgCookie?: string | null) {
  const u = USERS[key];
  authState.cookies = {
    restronex_session: jwt.sign(
      { sub: u.id, email: u.email, name: u.name, isPlatformAdmin: false },
      process.env.JWT_SECRET!,
      { expiresIn: "1h" }
    ),
  };
  if (orgCookie) authState.cookies["restronex_org"] = orgCookie;
}

async function main() {
  const dataDir = fs.mkdtempSync("/tmp/restronex_pg17_p58_");
  const logFile = path.join(dataDir, "postgres.log");
  let adminPool: pg.Pool | null = null;
  let appPool: pg.Pool | null = null;
  let appPrisma: PrismaClient | null = null;
  let concPool: pg.Pool | null = null;
  let concPrisma: PrismaClient | null = null;
  let passed = 0;
  const pass = (label: string) => {
    passed += 1;
    console.log(`  [PASS ${passed}/14] ${label}`);
  };

  try {
    execFileSync(findPgBin("initdb"), ["-D", dataDir, "-U", "postgres", "-A", "trust", "--encoding=UTF8"], { stdio: "pipe" });
    execFileSync(findPgBin("pg_ctl"), ["-D", dataDir, "-l", logFile, "-o", `-p ${PORT} -k ${dataDir} -h 127.0.0.1`, "-w", "start"], { stdio: "pipe" });

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/postgres`;
    const appUrl = `postgresql://restronex_app:restronex_app_test_pw@127.0.0.1:${PORT}/postgres`;
    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = adminUrl;
    process.env.PG_POOL_MAX = "1";
    process.env.JWT_SECRET = "isolated_phase58_jwt_secret_1234567890abcd";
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
    await adminPool.query(`ALTER ROLE restronex_app WITH LOGIN PASSWORD 'restronex_app_test_pw';`);

    await adminPool.query(`
      INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
        ('u_phase58_a', 'clk_a58', 'a@phase58.test', 'Owner A', 'OWNER', false, (NOW() AT TIME ZONE 'UTC')),
        ('u_phase58_b', 'clk_b58', 'b@phase58.test', 'Owner B', 'OWNER', false, (NOW() AT TIME ZONE 'UTC'));
      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "sortOrder", "isActive") VALUES
        ('plan_starter58', 'Starter', 'starter', 9900, 99000, 1, 5, '[]', 1, true),
        ('plan_growth58', 'Growth', 'growth', 19900, 199000, 5, 20, '[]', 2, true),
        ('plan_business58', 'Business', 'business', 29900, 299000, 10, 100, '[]', 3, true);
      INSERT INTO "Tenant" ("id", "name", "slug", "businessType", "email", "phone", "status", "currency", "onboardingComplete", "updatedAt") VALUES
        ('tenant_b58', 'Beta Phase58', 'beta-phase58', 'Restaurant', 'b@phase58.test', '9999900002', 'ACTIVE', 'INR', true, (NOW() AT TIME ZONE 'UTC')),
        ('tenant_legacy58', 'Legacy Alpha58', 'legacy-alpha58', 'Restaurant', 'a@phase58.test', '9999900010', 'ACTIVE', 'INR', false, (NOW() AT TIME ZONE 'UTC')),
        ('tenant_legacy58_b', 'Legacy Beta58', 'legacy-beta58', 'Restaurant', 'b@phase58.test', '9999900011', 'ACTIVE', 'INR', false, (NOW() AT TIME ZONE 'UTC')),
        ('tenant_legacy58_rb', 'Legacy Rollback58', 'legacy-rollback58', 'Restaurant', 'a@phase58.test', '9999900012', 'ACTIVE', 'INR', false, (NOW() AT TIME ZONE 'UTC')),
        ('tenant_legacy58_route', 'Legacy Route58', 'legacy-route58', 'Restaurant', 'a@phase58.test', '9999900013', 'ACTIVE', 'INR', false, (NOW() AT TIME ZONE 'UTC'));
      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "status", "city", "address", "phone", "updatedAt") VALUES
        ('outlet_b58', 'tenant_b58', 'Beta Main', 'beta-main58', 'ACTIVE', 'Mumbai', '34 Bandra', '9999900002', (NOW() AT TIME ZONE 'UTC'));
      INSERT INTO "Membership" ("id", "userId", "tenantId", "role", "status", "permissionsJson", "updatedAt") VALUES
        ('mem_b58', 'u_phase58_b', 'tenant_b58', 'OWNER', 'ACTIVE', '[]', (NOW() AT TIME ZONE 'UTC')),
        ('mem_legacy58', 'u_phase58_a', 'tenant_legacy58', 'OWNER', 'ACTIVE', '[]', (NOW() AT TIME ZONE 'UTC')),
        ('mem_legacy58_b', 'u_phase58_b', 'tenant_legacy58_b', 'OWNER', 'ACTIVE', '[]', (NOW() AT TIME ZONE 'UTC')),
        ('mem_legacy58_rb', 'u_phase58_a', 'tenant_legacy58_rb', 'OWNER', 'ACTIVE', '[]', (NOW() AT TIME ZONE 'UTC')),
        ('mem_legacy58_route', 'u_phase58_a', 'tenant_legacy58_route', 'OWNER', 'ACTIVE', '[]', (NOW() AT TIME ZONE 'UTC'));
    `);

    appPool = new pg.Pool({ connectionString: appUrl, max: 1, connectionTimeoutMillis: 10000 });
    appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });
    (globalThis as any).prisma = appPrisma;
    await import("../src/lib/db");

    // Separate multi-connection client for genuine parallel-healing tests
    // (the default app pool above is max:1 and would serialize everything).
    concPool = new pg.Pool({ connectionString: appUrl, max: 4, connectionTimeoutMillis: 10000 });
    concPrisma = new PrismaClient({ adapter: new PrismaPg(concPool) });

    const { POST: onboardingStepPOST } = await import("../src/app/api/onboarding/step/route");
    const { POST: tenantsPOST } = await import("../src/app/api/tenants/route");
    const { POST: clerkWebhookPOST } = await import("../src/app/api/webhooks/clerk/route");
    const { getEntitlements } = await import("../src/lib/entitlements");
    const { ensureTenantDefaults } = await import("../src/lib/tenant-provisioning");
    const { withRlsTransaction } = await import("../src/lib/rls-context");

    const q = async (sql: string, params: any[] = []) => (await adminPool!.query(sql, params)).rows;

    // 1. Step 1 for a brand-new user creates tenant WITH outlet/setting/tax/PENDING sub
    setActor("a", null);
    let res: Response = await onboardingStepPOST(
      new NextRequest("http://localhost/api/onboarding/step", {
        method: "POST",
        body: JSON.stringify({ step: 1, name: "Alpha Phase58", businessType: "Cafe", phone: "9888811111" }),
      })
    );
    assert.equal(res.status, 200, `step1 create: ${res.status} ${await res.clone().text().catch(() => "")}`);
    const step1Json = await res.json();
    const tenantA = step1Json.tenantId as string;
    assert.ok(tenantA && step1Json.outletId, "step1 returns tenantId + outletId");
    let rows = await q(`SELECT COUNT(*)::int AS c FROM "Outlet" WHERE "tenantId"=$1 AND "status"='ACTIVE'`, [tenantA]);
    assert.equal(rows[0].c, 1, "exactly 1 ACTIVE outlet");
    rows = await q(`SELECT COUNT(*)::int AS c FROM "RestaurantSetting" WHERE "tenantId"=$1`, [tenantA]);
    assert.equal(rows[0].c, 1, "exactly 1 RestaurantSetting");
    rows = await q(`SELECT COUNT(*)::int AS c FROM "TaxConfig" WHERE "tenantId"=$1`, [tenantA]);
    assert.equal(rows[0].c, 2, "CGST+SGST tax configs");
    rows = await q(`SELECT "status" FROM "Subscription" WHERE "tenantId"=$1`, [tenantA]);
    assert.equal(rows.length, 1, "exactly 1 subscription record");
    assert.equal(rows[0].status, "PENDING", "subscription is PENDING (non-entitled)");
    rows = await q(`SELECT "role" FROM "Membership" WHERE "tenantId"=$1 AND "userId"='u_phase58_a'`, [tenantA]);
    assert.equal(rows[0].role, "OWNER");
    pass("Step 1 creates tenant + OWNER + 1 ACTIVE outlet + setting + tax + PENDING sub");

    // 2. Repeat Step 1 is idempotent (same tenant, no duplicate outlet/sub)
    setActor("a", tenantA);
    res = await onboardingStepPOST(
      new NextRequest("http://localhost/api/onboarding/step", {
        method: "POST",
        body: JSON.stringify({ step: 1, name: "Alpha Phase58", businessType: "Cafe", phone: "9888811111" }),
      })
    );
    assert.equal(res.status, 200);
    assert.equal((await res.json()).tenantId, tenantA);
    rows = await q(`SELECT COUNT(*)::int AS c FROM "Outlet" WHERE "tenantId"=$1`, [tenantA]);
    assert.equal(rows[0].c, 1, "no duplicate outlet on Step 1 retry");
    rows = await q(`SELECT COUNT(*)::int AS c FROM "Subscription" WHERE "tenantId"=$1`, [tenantA]);
    assert.equal(rows[0].c, 1, "no duplicate subscription on Step 1 retry");
    pass("Step 1 retry is idempotent (1 outlet, 1 subscription)");

    // 3. PENDING subscription never satisfies entitlements
    const ent = await getEntitlements(tenantA, { userId: "u_phase58_a" });
    assert.equal(ent.hasActiveSubscription, false, "PENDING must not entitle");
    assert.equal(ent.canUsePOS, false);
    pass("PENDING subscription does not bypass entitlement checks");

    // 4. Stale cookie heals to the verified OWNER tenant (Step 2 updates A, not a new tenant)
    setActor("a", "tenant_does_not_exist_58");
    res = await onboardingStepPOST(
      new NextRequest("http://localhost/api/onboarding/step", {
        method: "POST",
        body: JSON.stringify({ step: 2, address: "1 Healed Street", city: "Pune" }),
      })
    );
    assert.equal(res.status, 200, `stale-cookie step2: ${res.status}`);
    rows = await q(`SELECT "address", "city" FROM "Tenant" WHERE "id"=$1`, [tenantA]);
    assert.equal(rows[0].address, "1 Healed Street");
    assert.equal(rows[0].city, "Pune");
    pass("Stale restronex_org cookie heals via verified OWNER membership");

    // 5. Cross-tenant isolation: B with A's id in cookie cannot write A's tenant via Step 2
    setActor("b", tenantA);
    res = await onboardingStepPOST(
      new NextRequest("http://localhost/api/onboarding/step", {
        method: "POST",
        body: JSON.stringify({ step: 2, address: "Hijack Street", city: "Nowhere" }),
      })
    );
    rows = await q(`SELECT "address" FROM "Tenant" WHERE "id"=$1`, [tenantA]);
    assert.equal(rows[0].address, "1 Healed Street", "tenant A untouched by B");
    rows = await q(`SELECT "address", "city" FROM "Tenant" WHERE "id"='tenant_b58'`);
    assert.equal(rows[0].address, "Hijack Street", "B's own tenant updated instead (verified fallback)");
    pass("Cross-tenant cookie cannot write another tenant (isolation preserved)");

    // 6. POST /api/tenants provisions outlet + PENDING sub + 12 tables + sample menu
    setActor("a", tenantA);
    res = await tenantsPOST(
      new NextRequest("http://localhost/api/tenants", {
        method: "POST",
        body: JSON.stringify({ name: "Second Alpha", businessType: "Cafe", city: "Goa" }),
      })
    );
    assert.equal(res.status, 200, `tenants POST: ${res.status}`);
    const tenantsJson = await res.json();
    const tenantA2 = tenantsJson.tenantId as string;
    assert.ok(tenantsJson.outletId, "tenants POST returns outletId");
    rows = await q(`SELECT COUNT(*)::int AS c FROM "Outlet" WHERE "tenantId"=$1 AND "status"='ACTIVE'`, [tenantA2]);
    assert.equal(rows[0].c, 1);
    rows = await q(`SELECT "status" FROM "Subscription" WHERE "tenantId"=$1`, [tenantA2]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "PENDING");
    rows = await q(`SELECT COUNT(*)::int AS c FROM "Table" WHERE "tenantId"=$1`, [tenantA2]);
    assert.equal(rows[0].c, 12, "12 default tables preserved");
    pass("POST /api/tenants provisions tenant + outlet + PENDING sub + 12 tables");

    // 7. Clerk webhook organization.created provisions outlet + setting + tax (+6 tables)
    const orgBody = JSON.stringify({
      type: "organization.created",
      data: { id: "org_phase58_wh", name: "Webhook Bistro", slug: "webhook-bistro-58" },
    });
    res = await clerkWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/clerk", {
        method: "POST",
        headers: { "svix-signature": "whsec_phase58", "svix-id": "svix_p58_1" },
        body: orgBody,
      })
    );
    assert.equal(res.status, 200, `webhook: ${res.status}`);
    rows = await q(`SELECT "id" FROM "Tenant" WHERE "clerkOrgId"='org_phase58_wh'`);
    assert.equal(rows.length, 1);
    const tenantWh = rows[0].id as string;
    rows = await q(`SELECT COUNT(*)::int AS c FROM "Outlet" WHERE "tenantId"=$1 AND "status"='ACTIVE'`, [tenantWh]);
    assert.equal(rows[0].c, 1, "webhook tenant has default outlet");
    rows = await q(`SELECT COUNT(*)::int AS c FROM "RestaurantSetting" WHERE "tenantId"=$1`, [tenantWh]);
    assert.equal(rows[0].c, 1);
    rows = await q(`SELECT COUNT(*)::int AS c FROM "TaxConfig" WHERE "tenantId"=$1`, [tenantWh]);
    assert.equal(rows[0].c, 2);
    rows = await q(`SELECT COUNT(*)::int AS c FROM "Table" WHERE "tenantId"=$1`, [tenantWh]);
    assert.equal(rows[0].c, 6, "webhook default tables preserved");
    pass("Clerk webhook org.created provisions tenant + outlet + setting + tax + tables");

    // 8. Existing tenants/subscriptions preserved (B's data intact)
    rows = await q(`SELECT COUNT(*)::int AS c FROM "Tenant" WHERE "id"='tenant_b58'`);
    assert.equal(rows[0].c, 1);
    rows = await q(`SELECT COUNT(*)::int AS c FROM "Outlet" WHERE "tenantId"='tenant_b58'`);
    assert.equal(rows[0].c, 1, "existing outlet not duplicated by heal paths");
    pass("Existing customer/restaurant data preserved");

    // --- Phase 58B: concurrent healing of a legacy tenant (advisory lock) ---
    const healCounts = async (tenantId: string) => {
      const [o, s, t, cgst, sgst, sub] = await Promise.all([
        q(`SELECT COUNT(*)::int AS c FROM "Outlet" WHERE "tenantId"=$1 AND "status"='ACTIVE'`, [tenantId]),
        q(`SELECT COUNT(*)::int AS c FROM "RestaurantSetting" WHERE "tenantId"=$1`, [tenantId]),
        q(`SELECT COUNT(*)::int AS c FROM "TaxConfig" WHERE "tenantId"=$1`, [tenantId]),
        q(`SELECT COUNT(*)::int AS c FROM "TaxConfig" WHERE "tenantId"=$1 AND "name"='CGST'`, [tenantId]),
        q(`SELECT COUNT(*)::int AS c FROM "TaxConfig" WHERE "tenantId"=$1 AND "name"='SGST'`, [tenantId]),
        q(`SELECT COUNT(*)::int AS c FROM "Subscription" WHERE "tenantId"=$1`, [tenantId]),
      ]);
      return { outlets: o[0].c, settings: s[0].c, tax: t[0].c, cgst: cgst[0].c, sgst: sgst[0].c, subs: sub[0].c };
    };
    const healCtx = (userId: string, tenantId: string) => ({
      userId,
      tenantId,
      accessMode: "tenant_member" as const,
    });

    // 9. Four concurrent heals of the same legacy tenant: exactly one of each row
    const healResults = await Promise.allSettled(
      Array.from({ length: 4 }, () =>
        withRlsTransaction(
          healCtx("u_phase58_a", "tenant_legacy58"),
          (tx) => ensureTenantDefaults(tx, "tenant_legacy58", { ensurePendingSubscription: true }),
          { client: concPrisma! }
        )
      )
    );
    assert.ok(
      healResults.every((r) => r.status === "fulfilled"),
      `parallel heals must all succeed: ${healResults.map((r) => (r.status === "rejected" ? String(r.reason) : "ok")).join("; ")}`
    );
    let counts = await healCounts("tenant_legacy58");
    assert.deepEqual(counts, { outlets: 1, settings: 1, tax: 2, cgst: 1, sgst: 1, subs: 1 }, JSON.stringify(counts));
    pass("Parallel healing serializes per tenant (1 outlet, 1 setting, 1 CGST, 1 SGST, 1 PENDING sub)");

    // 10. Repeat healing after parallel heal creates no duplicates
    await withRlsTransaction(
      healCtx("u_phase58_a", "tenant_legacy58"),
      (tx) => ensureTenantDefaults(tx, "tenant_legacy58", { ensurePendingSubscription: true }),
      { client: concPrisma! }
    );
    counts = await healCounts("tenant_legacy58");
    assert.deepEqual(counts, { outlets: 1, settings: 1, tax: 2, cgst: 1, sgst: 1, subs: 1 }, JSON.stringify(counts));
    pass("Repeat healing after parallel heal remains idempotent");

    // 11. Different tenants heal independently (concurrently)
    const indep = await Promise.allSettled([
      withRlsTransaction(
        healCtx("u_phase58_b", "tenant_legacy58_b"),
        (tx) => ensureTenantDefaults(tx, "tenant_legacy58_b", { ensurePendingSubscription: true }),
        { client: concPrisma! }
      ),
      withRlsTransaction(
        healCtx("u_phase58_a", "tenant_legacy58"),
        (tx) => ensureTenantDefaults(tx, "tenant_legacy58", { ensurePendingSubscription: true }),
        { client: concPrisma! }
      ),
    ]);
    assert.ok(indep.every((r) => r.status === "fulfilled"), "independent tenant heals must succeed");
    assert.deepEqual(await healCounts("tenant_legacy58_b"), { outlets: 1, settings: 1, tax: 2, cgst: 1, sgst: 1, subs: 1 });
    assert.deepEqual(await healCounts("tenant_legacy58"), { outlets: 1, settings: 1, tax: 2, cgst: 1, sgst: 1, subs: 1 });
    pass("Separate tenants heal independently and correctly in parallel");

    // 12. Failed healing transaction rolls back completely (incl. advisory lock release)
    await assert.rejects(() =>
      withRlsTransaction(
        healCtx("u_phase58_a", "tenant_legacy58_rb"),
        async (tx) => {
          await ensureTenantDefaults(tx, "tenant_legacy58_rb", { ensurePendingSubscription: true });
          throw new Error("forced rollback (phase58b)");
        },
        { client: concPrisma! }
      )
    );
    assert.deepEqual(await healCounts("tenant_legacy58_rb"), { outlets: 0, settings: 0, tax: 0, cgst: 0, sgst: 0, subs: 0 });
    await withRlsTransaction(
      healCtx("u_phase58_a", "tenant_legacy58_rb"),
      (tx) => ensureTenantDefaults(tx, "tenant_legacy58_rb", { ensurePendingSubscription: true }),
      { client: concPrisma! }
    );
    assert.deepEqual(await healCounts("tenant_legacy58_rb"), { outlets: 1, settings: 1, tax: 2, cgst: 1, sgst: 1, subs: 1 });
    pass("Failed healing rolls back fully; subsequent heal applies cleanly");

    // 13. Onboarding Step 1 heal-create path on a legacy outlet-less tenant (58A F4)
    setActor("a", "tenant_legacy58_route");
    res = await onboardingStepPOST(
      new NextRequest("http://localhost/api/onboarding/step", {
        method: "POST",
        body: JSON.stringify({ step: 1, name: "Legacy Route58", businessType: "Cafe" }),
      })
    );
    assert.equal(res.status, 200, `route heal step1: ${res.status}`);
    const routeJson = await res.json();
    assert.equal(routeJson.tenantId, "tenant_legacy58_route");
    assert.ok(routeJson.outletId, "route heal returns created outletId");
    assert.deepEqual(await healCounts("tenant_legacy58_route"), { outlets: 1, settings: 1, tax: 2, cgst: 1, sgst: 1, subs: 1 });
    pass("Step 1 existing-tenant branch heal-creates outlet/setting/tax/PENDING sub");

    // 14. Concurrent Clerk organization lazy-creation (58A/58C F3)
    const { getSession, resolveTenantId } = await import("../src/lib/auth");
    const prevGlobalPrisma = (globalThis as any).__prisma ?? (globalThis as any).prisma;
    (globalThis as any).prisma = concPrisma;
    clerkMockState.enabled = true;
    clerkMockState.userId = "clerk_conc_58c_1";
    clerkMockState.orgId = "org_conc_58c";
    clerkMockState.email = "conc58c@phase58.test";
    authState.cookies = {};
    try {
      const [s1, s2] = await Promise.all([getSession(), getSession()]);
      assert.ok(
        s1.userId && s2.userId && s1.userId === s2.userId,
        `both concurrent requests resolve same userId: s1=${JSON.stringify(s1)} s2=${JSON.stringify(s2)}`
      );
      const [t1, t2] = await Promise.all([
        resolveTenantId(s1.userId!),
        resolveTenantId(s2.userId!),
      ]);
      assert.ok(t1 && t2 && t1 === t2, "neither concurrent request gets a tenant-less session");

      const concTenant = await adminPool!.query(
        `SELECT id FROM public."Tenant" WHERE "clerkOrgId" = 'org_conc_58c'`
      );
      assert.equal(concTenant.rowCount, 1, "exactly one tenant created for Clerk org");
      const concTenantId = concTenant.rows[0].id as string;
      const ownerMem = await adminPool!.query(
        `SELECT "userId", role FROM public."Membership" WHERE "tenantId" = $1`,
        [concTenantId]
      );
      assert.equal(ownerMem.rowCount, 1);
      assert.equal(ownerMem.rows[0].userId, s1.userId);
      assert.equal(ownerMem.rows[0].role, "OWNER");
      assert.deepEqual(await healCounts(concTenantId), {
        outlets: 1,
        settings: 1,
        tax: 2,
        cgst: 1,
        sgst: 1,
        subs: 1,
      });

      // Second Clerk user in same org cannot hijack OWNER ownership
      clerkMockState.userId = "clerk_conc_58c_2";
      clerkMockState.email = "conc58c_other@phase58.test";
      const sOther = await getSession();
      assert.ok(sOther.userId);
      const tOther = await resolveTenantId(sOther.userId!);
      assert.equal(tOther, null, "non-member second user does not steal ownership");
      const ownerMemAfter = await adminPool!.query(
        `SELECT "userId", role FROM public."Membership" WHERE "tenantId" = $1`,
        [concTenantId]
      );
      assert.equal(ownerMemAfter.rowCount, 1);
      assert.equal(ownerMemAfter.rows[0].userId, s1.userId);
    } finally {
      clerkMockState.enabled = false;
      (globalThis as any).prisma = prevGlobalPrisma;
    }
    pass("Concurrent Clerk org lazy-creation creates 1 tenant/outlet/OWNER & blocks hijack");

    // 15. No unexpected runtime errors
    assert.equal(unexpectedErrors.length, 0, `Unexpected errors: ${unexpectedErrors.join("\n")}`);
    pass("No unexpected runtime errors");

    console.log("PHASE58_PROVISIONING_RLS_PASSED", JSON.stringify({ passed, total: 15 }));
  } finally {
    if (concPrisma) await concPrisma.$disconnect().catch(() => {});
    if (concPool) await concPool.end().catch(() => {});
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
  console.error("PHASE58_PROVISIONING_RLS_FAILED:", err);
  process.exit(1);
});
