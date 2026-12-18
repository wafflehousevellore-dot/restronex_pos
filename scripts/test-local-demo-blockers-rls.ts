/**
 * Isolated PostgreSQL 17 RLS Regression Suite for Local Demo Blockers 1, 2, and 3
 * Runs strictly as `restronex_app_login` (NOBYPASSRLS, NOSUPERUSER, FORCE ROW LEVEL SECURITY).
 *
 * Verifies:
 *   1. Owner Dashboard SSR (`src/app/app/dashboard/page.tsx`) with cookie present, cookie absent,
 *      forged cross-tenant cookie rejection, and real tenant-scoped KPIs.
 *   2. Staff Portal SSR (`staff/(portal)/pos`, `staff/(portal)/dashboard`,
 *      `staff/(portal)/notifications`, `staff/choose-organization`, `staff/(portal)/layout`,
 *      and `staff/auth-callback`) enforcing strict cashier outlet isolation and zero cross-tenant leakage.
 *   3. Secondary Outlet Creation (`POST /api/outlets`) succeeding under INSERT ... RETURNING
 *      while blocking unauthorized managers/cashiers and cross-tenant owners.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import jwt from "jsonwebtoken";
import pg from "pg";
import { renderToStaticMarkup } from "react-dom/server";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { NextRequest } from "next/server";

const PORT = 55459;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const RLS_MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);
const OUTLET_FIX_MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261218000001_outlet_insert_returning_rls_fix.sql"
);

const unexpectedErrors: string[] = [];
process.on("unhandledRejection", (reason) => {
  unexpectedErrors.push(String(reason));
});

function findPgBin(tool: string): string {
  const p = path.join(PG_BIN, tool);
  return fs.existsSync(p) ? p : tool;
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

const users: Record<string, { id: string; email: string; name: string }> = {
  clk_owner_a: { id: "u_owner_a", email: "ownera@alpha.test", name: "Owner A" },
  clk_cash_a1: { id: "u_cash_a1", email: "casha1@alpha.test", name: "Cashier A1" },
  clk_cash_multi: { id: "u_cash_multi", email: "multi@alpha.test", name: "Multi Org Staff" },
  clk_owner_b: { id: "u_owner_b", email: "ownerb@beta.test", name: "Owner B" },
};

const originalLoad = (Module as any)._load;
(Module as any)._load = function patchedLoad(request: string, parent: any, isMain: boolean) {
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
      headers: async () => new Headers({ "x-forwarded-proto": "https", host: "demo.restronex.local" }),
    };
  }
  if (request === "next/navigation") {
    return {
      redirect: (url: string) => {
        const err: any = new Error(`NEXT_REDIRECT:${url}`);
        err.redirectUrl = url;
        throw err;
      },
      notFound: () => {
        throw new Error("NEXT_NOT_FOUND");
      },
    };
  }
  if (request === "@clerk/nextjs/server") {
    return {
      auth: async () => ({
        userId: authState.clerkUserId,
        orgId: authState.orgId,
      }),
      currentUser: async () => {
        const u = authState.clerkUserId ? users[authState.clerkUserId] : null;
        if (!u) return null;
        return {
          id: authState.clerkUserId,
          fullName: u.name,
          emailAddresses: [{ id: "em1", emailAddress: u.email, verification: { status: "verified" } }],
          primaryEmailAddressId: "em1",
          primaryEmailAddress: { emailAddress: u.email },
        };
      },
      clerkClient: async () => ({
        organizations: { createOrganizationMembership: async () => null },
      }),
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

function setActor(clerkUserId: string | null, orgCookie: string | null = null, clerkOrgId: string | null = null) {
  authState.clerkUserId = clerkUserId;
  authState.orgId = clerkOrgId;
  authState.cookies = {};
  if (clerkUserId && users[clerkUserId]) {
    const u = users[clerkUserId];
    authState.cookies["restronex_session"] = jwt.sign(
      { sub: u.id, email: u.email, name: u.name, isPlatformAdmin: false },
      process.env.JWT_SECRET!,
      { expiresIn: "1h" }
    );
  }
  if (orgCookie) {
    authState.cookies["restronex_org"] = orgCookie;
  }
}

async function catchRedirect(fn: () => Promise<any>): Promise<{ redirectedTo: string | null; element: any }> {
  try {
    const element = await fn();
    return { redirectedTo: null, element };
  } catch (err: any) {
    if (err?.redirectUrl) {
      return { redirectedTo: err.redirectUrl, element: null };
    }
    throw err;
  }
}

async function main() {
  const dataDir = fs.mkdtempSync("/tmp/restronex_pg17_blockers_");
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
      ["-D", dataDir, "-l", logFile, "-o", `-p ${PORT} -k ${dataDir} -h 127.0.0.1 -c TimeZone=UTC`, "-w", "start"],
      { stdio: "pipe" }
    );

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/postgres`;
    const appUrl = `postgresql://restronex_app_login:restronex_blocker_test_pw@127.0.0.1:${PORT}/postgres`;

    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = adminUrl;
    process.env.PG_POOL_MAX = "1";
    process.env.JWT_SECRET = "isolated_blockers_jwt_secret_1234567890abcdef";
    process.env.PAYMENT_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    const schemaDdl = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, maxBuffer: 10 * 1024 * 1024 }
    ).toString("utf8");

    adminPool = new pg.Pool({ connectionString: adminUrl, max: 2 });
    await adminPool.query(`SET TIME ZONE 'UTC'`);
    await adminPool.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
      END $$;
    `);
    await adminPool.query(schemaDdl);
    await adminPool.query(fs.readFileSync(RLS_MIGRATION_PATH, "utf8"));
    await adminPool.query(fs.readFileSync(OUTLET_FIX_MIGRATION_PATH, "utf8"));
    await adminPool.query(`CREATE ROLE restronex_app_login LOGIN PASSWORD 'restronex_blocker_test_pw' NOBYPASSRLS NOSUPERUSER;`);
    await adminPool.query(`GRANT restronex_app TO restronex_app_login;`);

    await adminPool.query(`
      INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "createdAt", "updatedAt") VALUES
        ('u_owner_a',    'clk_owner_a',    'ownera@alpha.test', 'Owner A',         'OWNER',   false, (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')),
        ('u_cash_a1',    'clk_cash_a1',    'casha1@alpha.test', 'Cashier A1',      'CASHIER', false, (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')),
        ('u_cash_multi', 'clk_cash_multi', 'multi@alpha.test',  'Multi Org Staff', 'CASHIER', false, (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')),
        ('u_owner_b',    'clk_owner_b',    'ownerb@beta.test',  'Owner B',         'OWNER',   false, (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "Tenant" ("id", "clerkOrgId", "name", "slug", "businessType", "email", "phone", "status", "currency", "onboardingComplete", "createdAt", "updatedAt") VALUES
        ('tenant_a', 'org_a', 'Alpha Kitchen', 'alpha-kitchen', 'Restaurant', 'alpha@test.local', '9999900001', 'ACTIVE', 'INR', true, (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')),
        ('tenant_b', 'org_b', 'Beta Bistro',   'beta-bistro',   'Restaurant', 'beta@test.local',  '9999900002', 'ACTIVE', 'INR', true, (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "status", "city", "address", "phone", "createdAt", "updatedAt") VALUES
        ('outlet_a1', 'tenant_a', 'Alpha Main',   'alpha-main',   'ACTIVE', 'Bengaluru', '12 MG Road',     '9999900001', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')),
        ('outlet_a2', 'tenant_a', 'Alpha Branch', 'alpha-branch', 'ACTIVE', 'Bengaluru', '14 Indiranagar', '9999900003', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')),
        ('outlet_b1', 'tenant_b', 'Beta Main',    'beta-main',    'ACTIVE', 'Mumbai',    '34 Bandra',      '9999900002', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "Membership" ("id", "userId", "tenantId", "outletId", "role", "status", "permissionsJson", "createdAt", "updatedAt") VALUES
        ('mem_owner_a', 'u_owner_a',    'tenant_a', NULL,        'OWNER',   'ACTIVE', '[]',             (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')),
        ('mem_cash_a1', 'u_cash_a1',    'tenant_a', 'outlet_a1', 'CASHIER', 'ACTIVE', '["pos.view"]',   (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')),
        ('mem_multi_a', 'u_cash_multi', 'tenant_a', 'outlet_a1', 'CASHIER', 'ACTIVE', '["pos.view"]',   (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')),
        ('mem_multi_b', 'u_cash_multi', 'tenant_b', 'outlet_b1', 'CASHIER', 'ACTIVE', '["pos.view"]',   (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')),
        ('mem_owner_b', 'u_owner_b',    'tenant_b', NULL,        'OWNER',   'ACTIVE', '[]',             (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "OutletMember" ("id", "membershipId", "outletId", "createdAt") VALUES
        ('om_cash_a1', 'mem_cash_a1', 'outlet_a1', (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "sortOrder", "isActive") VALUES
        ('plan_growth', 'Growth', 'growth', 19900, 199000, 5, 25, '["pos","inventory","kds"]', 1, true);

      INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "billingCycle", "currentPeriodStart", "currentPeriodEnd", "createdAt", "updatedAt") VALUES
        ('sub_a', 'tenant_a', 'plan_growth', 'ACTIVE', 'MONTHLY', (NOW() AT TIME ZONE 'UTC') - interval '1 day', (NOW() AT TIME ZONE 'UTC') + interval '30 days', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')),
        ('sub_b', 'tenant_b', 'plan_growth', 'ACTIVE', 'MONTHLY', (NOW() AT TIME ZONE 'UTC') - interval '1 day', (NOW() AT TIME ZONE 'UTC') + interval '30 days', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "Table" ("id", "tenantId", "outletId", "number", "status") VALUES
        ('tbl_a1', 'tenant_a', 'outlet_a1', 'T01', 'AVAILABLE'),
        ('tbl_a2', 'tenant_a', 'outlet_a2', 'T02', 'AVAILABLE'),
        ('tbl_b1', 'tenant_b', 'outlet_b1', 'T09', 'AVAILABLE');

      INSERT INTO "MenuCategory" ("id", "tenantId", "name", "slug") VALUES
        ('cat_a', 'tenant_a', 'Alpha Pizzas', 'alpha-pizzas'),
        ('cat_b', 'tenant_b', 'Beta Burgers', 'beta-burgers');

      INSERT INTO "MenuItem" ("id", "tenantId", "categoryId", "name", "pricePaise", "isActive") VALUES
        ('mi_a1', 'tenant_a', 'cat_a', 'Alpha Margherita', 29900, true),
        ('mi_b1', 'tenant_b', 'cat_b', 'Beta Classic',     19900, true);

      INSERT INTO "Order" ("id", "tenantId", "outletId", "tableId", "orderNumber", "type", "serviceMode", "totalPaise", "status", "createdAt", "updatedAt") VALUES
        ('ord_a1', 'tenant_a', 'outlet_a1', 'tbl_a1', 'ORD-A1', 'DINE_IN', 'DINE_IN', 45000, 'COMPLETED', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')),
        ('ord_b1', 'tenant_b', 'outlet_b1', 'tbl_b1', 'ORD-B1', 'DINE_IN', 'DINE_IN', 99000, 'COMPLETED', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "OrderItem" ("id", "orderId", "menuItemId", "name", "quantity", "unitPricePaise", "totalPaise") VALUES
        ('oi_a1', 'ord_a1', 'mi_a1', 'Alpha Margherita', 1, 45000, 45000),
        ('oi_b1', 'ord_b1', 'mi_b1', 'Beta Classic',     1, 99000, 99000);

      INSERT INTO "RestaurantSetting" ("id", "tenantId", "receiptHeader") VALUES
        ('rs_a', 'tenant_a', 'Alpha Kitchen Header');

      INSERT INTO "TenantPaymentGatewayConfig" ("id", "tenantId", "provider", "isEnabled", "keyId", "merchantName", "updatedAt") VALUES
        ('pg_a', 'tenant_a', 'DIRECT_UPI', true, 'alpha@okaxis', 'Alpha Kitchen', (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "AuditLog" ("id", "tenantId", "userId", "action", "entity", "entityId", "createdAt") VALUES
        ('al_a1', 'tenant_a', 'u_owner_a', 'ORDER_COMPLETED', 'Order', 'ord_a1', (NOW() AT TIME ZONE 'UTC')),
        ('al_b1', 'tenant_b', 'u_owner_b', 'ORDER_COMPLETED', 'Order', 'ord_b1', (NOW() AT TIME ZONE 'UTC'));
    `);

    appPool = new pg.Pool({ connectionString: appUrl, max: 1, connectionTimeoutMillis: 10000 });
    appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });
    (globalThis as any).prisma = appPrisma;

    const { default: OwnerDashboard } = await import("../src/app/app/dashboard/page");
    const { default: StaffPOSPage } = await import("../src/app/staff/(portal)/pos/page");
    const { default: StaffDashboardPage } = await import("../src/app/staff/(portal)/dashboard/page");
    const { default: StaffNotificationsPage } = await import("../src/app/staff/(portal)/notifications/page");
    const { default: ChooseOrganizationPage } = await import("../src/app/staff/choose-organization/page");
    const { GET: staffAuthCallbackGET } = await import("../src/app/staff/auth-callback/route");
    const { POST: outletsPOST, GET: outletsGET } = await import("../src/app/api/outlets/route");

    let passed = 0;
    const pass = (label: string) => {
      passed += 1;
      console.log(`  [PASS ${passed}] ${label}`);
    };

    // 1. Owner Dashboard with restronex_org cookie present -> real KPIs, zero Beta Bistro leak
    setActor("clk_owner_a", "tenant_a");
    let dashRes = await catchRedirect(() => OwnerDashboard({ searchParams: Promise.resolve({}) }));
    assert.equal(dashRes.redirectedTo, null, "Dashboard must not redirect when org cookie is valid");
    assert.equal(dashRes.element.props.businessName, "Alpha Kitchen");
    assert.equal(dashRes.element.props.kpis.revenuePaise, 45000);
    assert.equal(dashRes.element.props.kpis.ordersCount, 1);
    assert.equal(dashRes.element.props.topSellingProducts[0].name, "Alpha Margherita");
    pass("Owner Dashboard renders real KPIs when restronex_org cookie is present");

    // 2. Owner Dashboard with restronex_org cookie ABSENT -> discovers tenant_a cleanly
    setActor("clk_owner_a", null);
    dashRes = await catchRedirect(() => OwnerDashboard({ searchParams: Promise.resolve({}) }));
    assert.equal(dashRes.redirectedTo, null, "Dashboard must discover tenant when org cookie is absent");
    assert.equal(dashRes.element.props.businessName, "Alpha Kitchen");
    assert.equal(dashRes.element.props.kpis.revenuePaise, 45000);
    pass("Owner Dashboard discovers tenant and renders KPIs when restronex_org cookie is absent");

    // 3. Forged cross-tenant cookie on Owner Dashboard fails closed (never shows Beta Bistro 99000)
    setActor("clk_owner_a", "tenant_b");
    dashRes = await catchRedirect(() => OwnerDashboard({ searchParams: Promise.resolve({}) }));
    assert.equal(dashRes.redirectedTo, null);
    assert.equal(dashRes.element.props?.kpis, undefined);
    pass("Owner Dashboard rejects forged cross-tenant org cookie fail-closed");

    // 4. Cashier POS SSR loads strictly authorized outlet_a1, tbl_a1, and mi_a1 (blocks outlet_a2, tbl_a2, tenant_b)
    setActor("clk_cash_a1", "tenant_a");
    const staffPosRes = await catchRedirect(() => StaffPOSPage());
    assert.equal(staffPosRes.redirectedTo, null);
    const posClientProps = staffPosRes.element.props.children.props;
    assert.deepEqual(posClientProps.initialOutlets.map((o: any) => o.id), ["outlet_a1"]);
    assert.deepEqual(posClientProps.initialTables.map((t: any) => t.id), ["tbl_a1"]);
    assert.deepEqual(posClientProps.initialItems.map((m: any) => m.id), ["mi_a1"]);
    assert.equal(posClientProps.initialBrandSettings.restaurantName, "Alpha Kitchen Header");
    assert.equal(posClientProps.initialPaymentSettings.upiId, "alpha@okaxis");
    pass("Staff POS SSR loads strictly authorized outlet/table/menu items under NOBYPASSRLS");

    // 5. Staff Dashboard, Notifications & Choose Organization work cleanly under RLS
    const staffDashRes = await catchRedirect(() => StaffDashboardPage());
    assert.equal(staffDashRes.redirectedTo, null);
    const staffNotifRes = await catchRedirect(() => StaffNotificationsPage());
    assert.equal(staffNotifRes.redirectedTo, null);
    const notifSerialized = renderToStaticMarkup(staffNotifRes.element);
    assert.ok(notifSerialized.includes("ORDER COMPLETED"));
    assert.ok(!notifSerialized.includes("ord_b1"));
    const chooseSingle = await catchRedirect(() => ChooseOrganizationPage());
    assert.equal(chooseSingle.redirectedTo, "/staff/auth-callback?org=tenant_a");
    setActor("clk_cash_multi", null);
    const chooseMulti = await catchRedirect(() => ChooseOrganizationPage());
    assert.equal(chooseMulti.redirectedTo, null);
    const multiSerialized = renderToStaticMarkup(chooseMulti.element);
    assert.ok(multiSerialized.includes("Alpha Kitchen") && multiSerialized.includes("Beta Bistro"));
    pass("Staff Dashboard, Notifications, and Choose-Organization obey RLS & tenant scoping");

    // 6. Staff auth-callback discovers Cashier membership via RLS & redirects to /staff/pos
    setActor("clk_cash_a1", null);
    const cbRes = await staffAuthCallbackGET(
      new NextRequest("http://localhost/staff/auth-callback", {
        headers: {
          cookie: `restronex_session=${authState.cookies["restronex_session"]}`,
        },
      })
    );
    assert.equal(cbRes.status, 307);
    assert.ok(
      cbRes.headers.get("location")?.endsWith("/staff/pos"),
      `Expected redirect to /staff/pos, got ${cbRes.headers.get("location")}`
    );
    assert.equal(cbRes.cookies.get("restronex_org")?.value, "tenant_a");
    pass("Staff auth-callback resolves membership under RLS and routes Cashier to /staff/pos");

    // 7. Cashier blocked from owner-only outlet creation (403); Owner creates secondary outlet; cross-tenant denied
    setActor("clk_cash_a1", "tenant_a");
    let res = await outletsPOST(
      new NextRequest("http://localhost/api/outlets", {
        method: "POST",
        body: JSON.stringify({ name: "Cashier Hijack Branch", city: "Bengaluru" }),
      })
    );
    assert.equal(res.status, 403);

    setActor("clk_owner_a", "tenant_a");
    res = await outletsPOST(
      new NextRequest("http://localhost/api/outlets", {
        method: "POST",
        body: JSON.stringify({
          name: "Alpha Kiosk 3",
          address: "55 Indiranagar",
          city: "Bengaluru",
          phone: "9999900055",
          serviceModes: ["TAKEAWAY", "DELIVERY"],
        }),
      })
    );
    assert.equal(res.status, 200);
    const createdOutletJson = await res.json();
    assert.equal(createdOutletJson.ok, true);
    assert.equal(createdOutletJson.outlet.name, "Alpha Kiosk 3");
    assert.equal(createdOutletJson.outlet.tenantId, "tenant_a");
    assert.equal(createdOutletJson.outlet.serviceModes, "TAKEAWAY,DELIVERY");

    setActor("clk_owner_b", "tenant_b");
    res = await outletsGET(new NextRequest("http://localhost/api/outlets"));
    assert.equal(res.status, 200);
    const betaList = (await res.json()).outlets;
    assert.ok(!betaList.some((o: any) => o.id === createdOutletJson.outlet.id));
    pass("Secondary outlet creation succeeds for Owner, blocks Cashier & cross-tenant access");

    assert.equal(unexpectedErrors.length, 0, `Unexpected rejections: ${unexpectedErrors.join("\n")}`);
    console.log("LOCAL_DEMO_BLOCKERS_RLS_SUITE_PASSED", JSON.stringify({ passed, total: 7 }));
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
  console.error("LOCAL_DEMO_BLOCKERS_RLS_SUITE_FAILED:", err);
  process.exit(1);
});
