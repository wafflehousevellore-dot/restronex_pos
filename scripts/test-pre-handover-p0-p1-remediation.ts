/**
 * Isolated Pre-Handover Remediation Verification Suite (P0-3, P0-4, P1-7)
 * Runs against an ephemeral PostgreSQL 17 cluster connected strictly as
 * `restronex_app` (`NOBYPASSRLS`, `PG_POOL_MAX=1`).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import Module from "node:module";
import os from "node:os";
import path from "node:path";
import jwt from "jsonwebtoken";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { NextRequest } from "next/server";

const PORT = 55459;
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
  if (request === "next/navigation") {
    return {
      redirect: (url: string) => {
        const err = new Error(`NEXT_REDIRECT:${url}`) as Error & { digest?: string; url?: string };
        err.digest = "NEXT_REDIRECT";
        err.url = url;
        throw err;
      },
      useRouter: () => ({ push: () => {}, replace: () => {} }),
    };
  }
  if (request === "@clerk/nextjs/server") {
    return {
      auth: async () => ({
        userId: authState.clerkUserId,
        orgId: authState.orgId,
      }),
      currentUser: async () => null,
      clerkClient: async () => ({
        organizations: { getOrganization: async () => null },
      }),
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const userMap: Record<string, { id: string; email: string; name: string }> = {
  u_owner_a: { id: "u_owner_a", email: "ownera@alpha.test", name: "Owner A" },
  u_owner_b: { id: "u_owner_b", email: "ownerb@beta.test", name: "Owner B" },
};

function setSession(userKey: "u_owner_a" | "u_owner_b" | null, tenantId?: string | null) {
  authState.clerkUserId = null;
  authState.orgId = null;
  authState.cookies = {};
  if (userKey) {
    const u = userMap[userKey];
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
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "restronex-p0p1-pg17-"));
  const logFile = path.join(dataDir, "pg.log");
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
    process.env.JWT_SECRET = "isolated_prehandover_p0p1_jwt_secret_1234567890abcd";
    process.env.INVOICE_SIGNING_SECRET = "isolated_invoice_signing_secret_32chars_min_123456";
    process.env.PAYMENT_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    delete process.env.PHONEPE_MERCHANT_ID;
    delete process.env.PHONEPE_SALT_KEY;
    delete process.env.RESTAURANT_UPI_VPA;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;

    const schemaDdl = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, maxBuffer: 20 * 1024 * 1024 }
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

    // Seed:
    // - tenant_a: unconfigured payment gateway + full GSTIN + FSSAI + receiptHeader
    // - tenant_b: direct UPI configured ("beta.pay@okicici") + GSTIN ONLY (fssaiNumber null)
    // - tenant_c: NO GSTIN and NO FSSAI (both null), user_a has SUSPENDED membership
    // - tenant_d: SUSPENDED tenant, user_a has ACTIVE membership
    await adminPool.query(`
      INSERT INTO "User" ("id", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
        ('u_owner_a', 'ownera@alpha.test', 'Owner A', 'OWNER', false, NOW()),
        ('u_owner_b', 'ownerb@beta.test',  'Owner B', 'OWNER', false, NOW());

      INSERT INTO "Tenant" ("id", "name", "slug", "businessType", "email", "phone", "status", "currency", "onboardingComplete", "updatedAt") VALUES
        ('tenant_a', 'Alpha Kitchen', 'alpha-kitchen', 'Restaurant', 'alpha@test.local', '9999900001', 'ACTIVE', 'INR', true, NOW()),
        ('tenant_b', 'Beta Bistro',   'beta-bistro',   'Cafe',       'beta@test.local',  '9999900002', 'ACTIVE', 'INR', true, NOW()),
        ('tenant_c', 'Gamma Grill',   'gamma-grill',   'QSR',        'gamma@test.local', '9999900003', 'ACTIVE', 'INR', true, NOW()),
        ('tenant_d', 'Delta Suspended', 'delta-susp',  'Restaurant', 'delta@test.local', '9999900004', 'SUSPENDED', 'INR', true, NOW());

      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "status", "city", "address", "phone", "updatedAt") VALUES
        ('outlet_a1', 'tenant_a', 'Alpha Main', 'alpha-main', 'ACTIVE', 'Chennai', '10 Anna Salai', '9999900001', NOW()),
        ('outlet_b1', 'tenant_b', 'Beta Main',  'beta-main',  'ACTIVE', 'Mumbai',  '20 Linking Rd', '9999900002', NOW()),
        ('outlet_c1', 'tenant_c', 'Gamma Main', 'gamma-main', 'ACTIVE', 'Delhi',   '30 CP',         '9999900003', NOW());

      INSERT INTO "Membership" ("id", "userId", "tenantId", "outletId", "role", "status", "permissionsJson", "updatedAt") VALUES
        ('mem_a', 'u_owner_a', 'tenant_a', NULL, 'OWNER', 'ACTIVE', '[]', NOW()),
        ('mem_b', 'u_owner_b', 'tenant_b', NULL, 'OWNER', 'ACTIVE', '[]', NOW()),
        ('mem_a_susp_c', 'u_owner_a', 'tenant_c', NULL, 'OWNER', 'SUSPENDED', '[]', NOW()),
        ('mem_a_susp_t', 'u_owner_a', 'tenant_d', NULL, 'OWNER', 'ACTIVE', '[]', NOW());

      INSERT INTO "RestaurantSetting" ("id", "tenantId", "receiptHeader", "gstNumber", "fssaiNumber") VALUES
        ('set_a', 'tenant_a', 'Alpha Legal Foods LLP', '33ALPHA1234F1Z5', '12425009000999'),
        ('set_b', 'tenant_b', 'Beta Coffee House',     '27BETAB1234F1Z2', NULL),
        ('set_c', 'tenant_c', 'Gamma Grill Co',        NULL,              NULL);

      INSERT INTO "TenantPaymentGatewayConfig" ("id", "tenantId", "provider", "isEnabled", "keyId", "merchantName", "cashEnabled", "cardTerminalEnabled", "upiManualEnabled", "updatedAt") VALUES
        ('gw_b', 'tenant_b', 'DIRECT_UPI', true, 'beta.pay@okicici', 'Beta Coffee Pay', true, true, true, NOW());

      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "sortOrder", "isActive") VALUES
        ('plan_growth', 'Growth', 'growth', 19900, 199000, 5, 25, '[]', 1, true);

      INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "billingCycle", "currentPeriodStart", "currentPeriodEnd", "updatedAt") VALUES
        ('sub_a', 'tenant_a', 'plan_growth', 'ACTIVE', 'MONTHLY', NOW(), NOW() + INTERVAL '30 days', NOW()),
        ('sub_b', 'tenant_b', 'plan_growth', 'ACTIVE', 'MONTHLY', NOW(), NOW() + INTERVAL '30 days', NOW()),
        ('sub_c', 'tenant_c', 'plan_growth', 'ACTIVE', 'MONTHLY', NOW(), NOW() + INTERVAL '30 days', NOW());

      INSERT INTO "MenuCategory" ("id", "tenantId", "name", "slug", "sortOrder", "isActive") VALUES
        ('cat_a', 'tenant_a', 'Mains', 'mains-a', 1, true),
        ('cat_b', 'tenant_b', 'Coffee', 'coffee-b', 1, true),
        ('cat_c', 'tenant_c', 'Grill', 'grill-c', 1, true);

      INSERT INTO "MenuItem" ("id", "tenantId", "categoryId", "name", "pricePaise", "isActive", "isSoldOut") VALUES
        ('item_a1', 'tenant_a', 'cat_a', 'Dosa', 12000, true, false),
        ('item_b1', 'tenant_b', 'cat_b', 'Latte', 18000, true, false),
        ('item_c1', 'tenant_c', 'cat_c', 'Skewer', 22000, true, false);

      INSERT INTO "Table" ("id", "tenantId", "outletId", "number", "area", "capacity", "qrToken", "qrOrderingEnabled", "status", "orderTotalPaise") VALUES
        ('tbl_a1', 'tenant_a', 'outlet_a1', 'T1', 'Main', 4, 'tok_qr_alpha_unconf', true, 'AVAILABLE', 0),
        ('tbl_b1', 'tenant_b', 'outlet_b1', 'T1', 'Main', 4, 'tok_qr_beta_upi', true, 'AVAILABLE', 0);
    `);

    appPool = new pg.Pool({ connectionString: appUrl, max: 1, connectionTimeoutMillis: 10000 });
    appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });
    (globalThis as any).prisma = appPrisma;

    const { prisma } = await import("../src/lib/db");
    const { appCache } = await import("../src/lib/cache");
    const {
      normalizeValidUpiVpa,
      buildUpiDeepLink,
      isPhonePeEnvConfigured,
    } = await import("../src/lib/upi");
    const {
      resolvePrintableReceiptHeader,
      RECEIPT_POWERED_BY_FOOTER,
    } = await import("../src/lib/receipt-display");
    const { listActiveOrganizationsForUser } = await import("../src/lib/organization-discovery");
    const { queueAndDispatchBillPrintJob } = await import("../src/lib/thermal-printer");
    const { GET: paySettingsGET, POST: paySettingsPOST } = await import("../src/app/api/settings/payments/route");
    const { GET: qrGET } = await import("../src/app/api/qr/[token]/route");
    const { POST: ordersPOST } = await import("../src/app/api/orders/route");
    const { GET: tenantsGET } = await import("../src/app/api/tenants/route");
    const { POST: tenantsSelectPOST } = await import("../src/app/api/tenants/select/route");
    const OrganizationPage = (await import("../src/app/app/organization/page")).default;

    let passed = 0;
    const pass = (label: string) => {
      passed += 1;
      console.log(`  [PASS ${passed}] ${label}`);
    };

    // ==================== P0-3 ====================
    // 1. UPI validator & builder edge cases
    assert.equal(normalizeValidUpiVpa("business@okhdfcbank"), "business@okhdfcbank");
    assert.equal(normalizeValidUpiVpa("  shop.1_pay@ybl "), "shop.1_pay@ybl");
    assert.equal(normalizeValidUpiVpa(""), null);
    assert.equal(normalizeValidUpiVpa("not-a-vpa"), null);
    assert.equal(normalizeValidUpiVpa("bad?param=1@ybl"), null);
    assert.equal(normalizeValidUpiVpa("user@1234"), null);
    assert.equal(buildUpiDeepLink({ upiId: "", amountPaise: 10000 }), null);
    assert.equal(buildUpiDeepLink({ upiId: "invalid", amountPaise: 10000 }), null);
    assert.equal(isPhonePeEnvConfigured(), false);
    const builtLink = buildUpiDeepLink({
      upiId: "alpha@okicici",
      merchantName: "Alpha Kitchen",
      amountPaise: 12550,
      transactionNote: "Table-T1",
    });
    assert.ok(builtLink?.includes("pa=alpha%40okicici"));
    assert.ok(builtLink?.includes("am=125.50"));
    pass("P0-3.1 UPI VPA validator & deep-link builder fail closed when invalid/unconfigured");

    // 2. Unconfigured GET /api/settings/payments never returns hardcoded developer defaults
    setSession("u_owner_a", "tenant_a");
    let res = await paySettingsGET(new NextRequest("http://localhost/api/settings/payments"));
    assert.equal(res.status, 200);
    let body = await res.json();
    assert.equal(body.upiId, "");
    assert.equal(body.phonepeMid, "");
    assert.equal(body.hasPhonepeSecret, false);
    assert.equal(body.isEnabled, false);
    assert.equal(body.merchantName, "Alpha Kitchen");
    assert.ok(!JSON.stringify(body).includes("ajaydpi2005"));
    assert.ok(!JSON.stringify(body).includes("PGTESTPAYUAT86"));
    assert.ok(!JSON.stringify(body).includes("WAFFLE PLUM HOUSE"));
    pass("P0-3.2 Unconfigured GET /api/settings/payments returns clean empty credentials");

    // 3. POST /api/settings/payments rejects missing PhonePe MID / SaltKey and invalid DIRECT_UPI VPA
    res = await paySettingsPOST(
      new NextRequest("http://localhost/api/settings/payments", {
        method: "POST",
        body: JSON.stringify({ provider: "PHONEPE" }),
      })
    );
    assert.equal(res.status, 400);

    res = await paySettingsPOST(
      new NextRequest("http://localhost/api/settings/payments", {
        method: "POST",
        body: JSON.stringify({ provider: "PHONEPE", phonepeMid: "MID12345" }),
      })
    );
    assert.equal(res.status, 400);

    res = await paySettingsPOST(
      new NextRequest("http://localhost/api/settings/payments", {
        method: "POST",
        body: JSON.stringify({ provider: "DIRECT_UPI", upiId: "bad-upi" }),
      })
    );
    assert.equal(res.status, 400);
    pass("P0-3.3 POST /api/settings/payments rejects missing PhonePe creds & invalid UPI VPAs (400)");

    // 4. GET /api/qr/[token] when unconfigured returns null UPI & disabled PhonePe (no ajaydpi2005@ptyes)
    setSession(null, null);
    appCache.del("qr_table_tok_qr_alpha_unconf");
    res = await qrGET(new NextRequest("http://localhost/api/qr/tok_qr_alpha_unconf"), {
      params: Promise.resolve({ token: "tok_qr_alpha_unconf" }),
    });
    assert.equal(res.status, 200);
    body = await res.json();
    assert.equal(body.paymentConfig.upiId, null);
    assert.equal(body.paymentConfig.phonepeEnabled, false);
    assert.equal(body.paymentConfig.razorpayKeyId, null);
    assert.equal(body.paymentConfig.isOnlinePaymentEnabled, false);
    assert.equal(body.paymentConfig.merchantName, "Alpha Kitchen");
    pass("P0-3.4 GET /api/qr/[token] omits UPI & PhonePe when unconfigured");

    // 5. GET /api/qr/[token] for configured DIRECT_UPI returns exact tenant VPA & merchantName
    appCache.del("qr_table_tok_qr_beta_upi");
    res = await qrGET(new NextRequest("http://localhost/api/qr/tok_qr_beta_upi"), {
      params: Promise.resolve({ token: "tok_qr_beta_upi" }),
    });
    assert.equal(res.status, 200);
    body = await res.json();
    assert.equal(body.paymentConfig.upiId, "beta.pay@okicici");
    assert.equal(body.paymentConfig.merchantName, "Beta Coffee Pay");
    assert.equal(body.paymentConfig.isOnlinePaymentEnabled, true);
    pass("P0-3.5 GET /api/qr/[token] returns configured tenant UPI VPA accurately");

    // 6. POST /api/settings/payments saves valid DIRECT_UPI & thermal-printer ignores RESTAURANT_UPI_VPA cross-tenant leak
    setSession("u_owner_a", "tenant_a");
    process.env.RESTAURANT_UPI_VPA = "leak@okaxis";
    const unpaidOrderRes = await adminPool.query(`
      INSERT INTO "Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "subtotalPaise", "taxPaise", "totalPaise", "isPaid", "updatedAt")
      VALUES ('ord_unpaid_a', 'tenant_a', 'outlet_a1', 'ORD-UNPAID-A', 'DINE_IN', 'DINE_IN', 'PLACED', 10000, 500, 10500, false, NOW())
      RETURNING "id"
    `);
    assert.equal(unpaidOrderRes.rows[0].id, "ord_unpaid_a");
    const printUnconf = await queueAndDispatchBillPrintJob("ord_unpaid_a", {
      baseUrl: "https://test.restronex.local",
      rlsContext: { userId: "u_owner_a", tenantId: "tenant_a", outletId: "outlet_a1", accessMode: "tenant_member" },
    });
    assert.ok(!printUnconf.qrData?.includes("leak@okaxis"), "Must never use env RESTAURANT_UPI_VPA cross-tenant fallback");
    assert.ok(!printUnconf.qrData?.startsWith("upi://"), "Unconfigured tenant unpaid print job must not use fake UPI QR");
    assert.ok(printUnconf.qrData?.includes("/api/invoices/"), "Unconfigured unpaid print job falls back to signed invoice URL, not UPI leak");
    delete process.env.RESTAURANT_UPI_VPA;

    res = await paySettingsPOST(
      new NextRequest("http://localhost/api/settings/payments", {
        method: "POST",
        body: JSON.stringify({
          provider: "DIRECT_UPI",
          upiId: "alpha.cafe@okaxis",
          merchantName: "Alpha Cafe Billing",
        }),
      })
    );
    assert.equal(res.status, 200);
    body = await res.json();
    assert.equal(body.config.upiId, "alpha.cafe@okaxis");

    await adminPool.query(`
      INSERT INTO "Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "subtotalPaise", "taxPaise", "totalPaise", "isPaid", "updatedAt")
      VALUES ('ord_unpaid_a2', 'tenant_a', 'outlet_a1', 'ORD-UNPAID-A2', 'DINE_IN', 'DINE_IN', 'PLACED', 10000, 500, 10500, false, NOW())
    `);
    const printWithUpi = await queueAndDispatchBillPrintJob("ord_unpaid_a2", {
      baseUrl: "https://test.restronex.local",
      rlsContext: { userId: "u_owner_a", tenantId: "tenant_a", outletId: "outlet_a1", accessMode: "tenant_member" },
    });
    assert.ok(
      printWithUpi.qrData?.startsWith("upi://pay?pa=alpha.cafe%40okaxis"),
      `Configured tenant unpaid print job should use own VPA, got: ${printWithUpi.qrData}`
    );
    pass("P0-3.6 Direct UPI persists cleanly and thermal printer isolates per-tenant UPI config");

    // ==================== P0-4 ====================
    // 7. POST /api/orders returns tenant RestaurantSetting receiptMeta (both GSTIN+FSSAI)
    res = await ordersPOST(
      new NextRequest("http://localhost/api/orders", {
        method: "POST",
        body: JSON.stringify({
          outletId: "outlet_a1",
          type: "TAKEAWAY",
          items: [{ menuItemId: "item_a1", name: "Dosa", quantity: 1, unitPricePaise: 12000 }],
          paymentMethod: "CASH",
        }),
      })
    );
    assert.equal(res.status, 200);
    body = await res.json();
    assert.equal(body.receiptMeta.restaurantName, "Alpha Legal Foods LLP");
    assert.equal(body.receiptMeta.outletName, "Alpha Main");
    assert.equal(body.receiptMeta.gstin, "33ALPHA1234F1Z5");
    assert.equal(body.receiptMeta.fssai, "12425009000999");

    // 8. Tenant B with GSTIN only -> FSSAI null
    setSession("u_owner_b", "tenant_b");
    res = await ordersPOST(
      new NextRequest("http://localhost/api/orders", {
        method: "POST",
        body: JSON.stringify({
          outletId: "outlet_b1",
          type: "TAKEAWAY",
          items: [{ menuItemId: "item_b1", name: "Latte", quantity: 1, unitPricePaise: 18000 }],
          paymentMethod: "CASH",
        }),
      })
    );
    assert.equal(res.status, 200);
    body = await res.json();
    assert.equal(body.receiptMeta.gstin, "27BETAB1234F1Z2");
    assert.equal(body.receiptMeta.fssai, null);

    // 9. resolvePrintableReceiptHeader matrix (both / gstin-only / none / missing brand name)
    const hBoth = resolvePrintableReceiptHeader({
      restaurantName: "Alpha Legal Foods LLP",
      outletName: "Alpha Main",
      gstin: "33ALPHA1234F1Z5",
      fssai: "12425009000999",
    });
    assert.equal(hBoth.heading, "Alpha Legal Foods LLP");
    assert.equal(hBoth.outletSubline, "Alpha Main");
    assert.equal(hBoth.registrationSummary, "GSTIN: 33ALPHA1234F1Z5 • FSSAI: 12425009000999");

    const hGstOnly = resolvePrintableReceiptHeader({
      restaurantName: "Beta Coffee House",
      outletName: "Beta Main",
      gstin: "27BETAB1234F1Z2",
      fssai: null,
    });
    assert.equal(hGstOnly.registrationSummary, "GSTIN: 27BETAB1234F1Z2");

    const hNone = resolvePrintableReceiptHeader({
      restaurantName: "Gamma Grill Co",
      outletName: "Gamma Main",
      gstin: null,
      fssai: "",
    });
    assert.equal(hNone.registrationSummary, null);

    const hNeutral = resolvePrintableReceiptHeader({
      restaurantName: "",
      outletName: null,
      gstin: null,
      fssai: null,
    });
    assert.equal(hNeutral.heading, "Tax Invoice");
    assert.equal(RECEIPT_POWERED_BY_FOOTER, "Powered by RestroNex");
    pass("P0-4.1 Dynamic receipt headers & registration summary omit missing GSTIN/FSSAI accurately");

    // 10. Source guards across runtime UI & API files
    const runtimeFiles = [
      "src/app/api/settings/payments/route.ts",
      "src/app/app/payments/PaymentsClient.tsx",
      "src/app/order/table/[token]/page.tsx",
      "src/components/app/POSClient.tsx",
      "src/app/invoice/[token]/page.tsx",
      "src/app/app/organization/OrganizationClient.tsx",
      "src/lib/thermal-printer.ts",
    ];
    for (const rel of runtimeFiles) {
      const content = fs.readFileSync(path.join(ROOT_DIR, rel), "utf8");
      for (const banned of [
        "ajaydpi2005@ptyes",
        "9513008467@upi",
        "PGTESTPAYUAT86",
        "96434309-7796-489d-8924-ab56988a6076",
        "WAFFLE PLUM HOUSE",
        "Powered by Waffle Plum House",
        "33AAACW1234F1Z5",
        "12423008000123",
        'defaultValue="29ABCDE1234F1Z5"',
      ]) {
        assert.ok(!content.includes(banned), `Banned hardcoded string "${banned}" still present in ${rel}`);
      }
    }
    pass("P0-3/P0-4 Source guard: zero banned hardcoded strings remain across remediated files");

    // ==================== P1-7 ====================
    // 11. Unauthenticated /app/organization redirects cleanly
    setSession(null, null);
    await assert.rejects(
      () => OrganizationPage(),
      (err: any) => err?.url === "/sign-in?next=/app/organization",
      "Unauthenticated OrganizationPage must redirect to /sign-in?next=/app/organization"
    );
    pass("P1-7.1 Unauthenticated OrganizationPage redirects safely");

    // 12. Direct prisma query without RLS context fails closed (0 rows) under restronex_app FORCE RLS
    const directLeakCheck = await prisma.membership.findMany();
    assert.equal(directLeakCheck.length, 0, "Unwrapped prisma.membership.findMany must return 0 rows under RLS");
    pass("P1-7.2 Unwrapped Prisma membership query returns 0 rows under PostgreSQL FORCE RLS");

    // 13. RLS-wrapped organization discovery returns ONLY user_a's ACTIVE membership on ACTIVE tenant_a
    const orgsA = await listActiveOrganizationsForUser({ userId: "u_owner_a" });
    assert.equal(orgsA.length, 1);
    assert.equal(orgsA[0].tenantId, "tenant_a");
    assert.equal(orgsA[0].tenant.name, "Alpha Kitchen");

    setSession("u_owner_a", "tenant_a");
    const pageTree = await OrganizationPage();
    assert.equal((pageTree as any).props.initialOrgs.length, 1);
    assert.equal((pageTree as any).props.initialOrgs[0].tenant.id, "tenant_a");

    const apiTenantsRes = await tenantsGET();
    assert.equal(apiTenantsRes.status, 200);
    const apiTenants = await apiTenantsRes.json();
    assert.equal(apiTenants.length, 1);
    assert.equal(apiTenants[0].tenantId, "tenant_a");
    pass("P1-7.3 OrganizationPage & GET /api/tenants return only ACTIVE memberships on ACTIVE tenants under RLS");

    // 14. /api/tenants/select permits active member tenant and denies foreign or suspended tenants
    let selectRes = await tenantsSelectPOST(
      new NextRequest("http://localhost/api/tenants/select", {
        method: "POST",
        body: JSON.stringify({ tenantId: "tenant_a" }),
      })
    );
    assert.equal(selectRes.status, 200);

    for (const forbiddenTenant of ["tenant_b", "tenant_c", "tenant_d"]) {
      selectRes = await tenantsSelectPOST(
        new NextRequest("http://localhost/api/tenants/select", {
          method: "POST",
          body: JSON.stringify({ tenantId: forbiddenTenant }),
        })
      );
      assert.equal(
        selectRes.status,
        403,
        `Switching to unauthorized/suspended tenant ${forbiddenTenant} must return 403`
      );
    }
    pass("P1-7.4 Tenant switching allows active member and rejects foreign/suspended memberships with 403");

    assert.equal(unexpectedErrors.length, 0, `Unexpected async errors: ${unexpectedErrors.join("\n")}`);
    console.log(
      "PRE_HANDOVER_REMEDIATION_SUITE_PASSED",
      JSON.stringify({ passed, total: 12, unexpectedErrors: unexpectedErrors.length })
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
  console.error("PRE_HANDOVER_REMEDIATION_SUITE_FAILED:", err);
  process.exit(1);
});
