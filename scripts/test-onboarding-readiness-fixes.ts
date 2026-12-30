/**
 * Isolated Onboarding & Payment Readiness Regression Suite (PG17 RLS)
 * Exercises real Next.js route handlers and domain libraries against an ephemeral
 * PostgreSQL 17 cluster connected strictly as `restronex_app` (`NOBYPASSRLS`, `PG_POOL_MAX=1`).
 */
process.env.NEXT_PUBLIC_PLATFORM_GSTIN = "27AAPFU0939F1ZV";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import jwt from "jsonwebtoken";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { NextRequest } from "next/server";

const PORT = 55461;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");

const MIGRATIONS = [
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql",
  "supabase/migrations/20261205000001_platform_coupons_rls.sql",
  "supabase/migrations/20261215000001_phase61e_security_advisory_remediation.sql",
  "supabase/migrations/20261218000001_outlet_insert_returning_rls_fix.sql",
  "supabase/migrations/20261219000001_phase6n_f1_outlet_insert_rbac.sql",
  "supabase/migrations/20261224000001_rls_fast_path.sql",
  "supabase/migrations/20261224120000_subscription_lifecycle.sql",
  "supabase/migrations/20261225000001_background_bill_read_access.sql",
];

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

const clerkInvitesSent: Array<{ emailAddress: string; redirectUrl?: string }> = [];
const clerkDirectory: Record<string, { email: string; name: string }> = {};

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
      auth: async () => ({ userId: authState.clerkUserId, orgId: authState.orgId, sessionId: "sess_test" }),
      currentUser: async () => {
        if (!authState.clerkUserId) return null;
        const entry = clerkDirectory[authState.clerkUserId];
        if (!entry) return null;
        return {
          id: authState.clerkUserId,
          emailAddresses: [{ emailAddress: entry.email }],
          primaryEmailAddress: { emailAddress: entry.email },
          fullName: entry.name,
          firstName: entry.name,
          lastName: "",
          imageUrl: null,
        };
      },
      clerkClient: async () => ({
        authenticateRequest: async () =>
          authState.clerkUserId
            ? {
                isSignedIn: true,
                toAuth: () => ({ userId: authState.clerkUserId, orgId: authState.orgId }),
              }
            : { isSignedIn: false, toAuth: () => ({ userId: null, orgId: null }) },
        users: {
          getUser: async (id: string) => {
            const entry = clerkDirectory[id];
            if (!entry) throw new Error(`Clerk user not found: ${id}`);
            return {
              id,
              primaryEmailAddressId: "em_1",
              emailAddresses: [
                {
                  id: "em_1",
                  emailAddress: entry.email,
                  verification: { status: "verified" },
                },
              ],
              fullName: entry.name,
            };
          },
        },
        invitations: {
          createInvitation: async (opts: { emailAddress: string; redirectUrl?: string }) => {
            clerkInvitesSent.push({ emailAddress: opts.emailAddress, redirectUrl: opts.redirectUrl });
            return { id: `clerk_inv_${clerkInvitesSent.length}` };
          },
        },
        organizations: {
          createOrganizationInvitation: async () => ({ id: "clerk_org_inv_1" }),
          createOrganizationMembership: async () => ({ id: "clerk_mem_1" }),
          getOrganization: async () => ({ name: "Test Org", slug: "test-org" }),
        },
      }),
    };
  }
  if (request === "razorpay") {
    return function MockRazorpay(opts: { key_id: string; key_secret: string }) {
      return {
        orders: {
          create: async (orderOpts: any) => ({
            id: `order_rzp_${opts.key_id.slice(-4)}_${Date.now()}`,
            amount: orderOpts.amount,
            currency: orderOpts.currency || "INR",
            status: "created",
          }),
        },
      };
    };
  }
  return originalLoad.apply(this, arguments);
};

const SAAS_RZP_KEY_ID = "rzp_test_saas_platform_001";
const SAAS_RZP_SECRET = "saas_platform_secret_32chars_min!!";
const TENANT_RZP_KEY_ID = "rzp_test_merchant_custom_999";
const TENANT_RZP_SECRET = "merchant_custom_secret_32chars_!!";

const mockOrdersById = new Map<string, any>();
const mockPaymentsById = new Map<string, any>();

(globalThis as any).fetch = (async (url: string | URL) => {
  const u = String(url);
  const ordMatch = u.match(/api\.razorpay\.com\/v1\/orders\/([^/?]+)$/);
  if (ordMatch) {
    const o = mockOrdersById.get(decodeURIComponent(ordMatch[1]));
    return o ? new Response(JSON.stringify(o), { status: 200 }) : new Response("{}", { status: 404 });
  }
  const payMatch = u.match(/api\.razorpay\.com\/v1\/payments\/([^/?]+)$/);
  if (payMatch) {
    const p = mockPaymentsById.get(decodeURIComponent(payMatch[1]));
    return p ? new Response(JSON.stringify(p), { status: 200 }) : new Response("{}", { status: 404 });
  }
  return new Response(JSON.stringify({ error: `Unexpected fetch ${u}` }), { status: 500 });
}) as any;

function setJwtSession(user: { id: string; email: string; name: string } | null, tenantId?: string | null) {
  authState.clerkUserId = null;
  authState.orgId = null;
  authState.cookies = {};
  if (user) {
    authState.cookies["restronex_session"] = jwt.sign(
      { sub: user.id, email: user.email, name: user.name, isPlatformAdmin: false },
      process.env.JWT_SECRET!,
      { expiresIn: "1h" }
    );
  }
  if (tenantId) {
    authState.cookies["restronex_org"] = tenantId;
  }
}

function setClerkSession(clerkId: string, email: string, name: string, orgId?: string | null) {
  clerkDirectory[clerkId] = { email, name };
  authState.clerkUserId = clerkId;
  authState.orgId = orgId ?? null;
  authState.cookies = {};
}

async function main() {
  const dataDir = fs.mkdtempSync("/tmp/restronex_pg17_onb_ready_");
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
      ["-D", dataDir, "-l", logFile, "-o", `-p ${PORT} -k ${dataDir} -h 127.0.0.1 -c timezone=UTC`, "-w", "start"],
      { stdio: "pipe" }
    );

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/postgres`;
    const appUrl = `postgresql://restronex_app:restronex_app_test_pw@127.0.0.1:${PORT}/postgres`;

    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = adminUrl;
    process.env.PG_POOL_MAX = "1";
    process.env.JWT_SECRET = "isolated_onb_ready_jwt_secret_1234567890abcdef";
    process.env.INVOICE_SIGNING_SECRET = "isolated_onb_ready_invoice_secret_32chars_min";
    process.env.PAYMENT_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    // Deliberately populate SaaS / env credentials to prove unconfigured tenants do NOT inherit them!
    process.env.RAZORPAY_KEY_ID = SAAS_RZP_KEY_ID;
    process.env.RAZORPAY_KEY_SECRET = SAAS_RZP_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = "whsec_isolated_onb_ready";
    process.env.PHONEPE_MERCHANT_ID = "PGTESTPAYUAT99";
    process.env.PHONEPE_SALT_KEY = "099eb0cd-02cf-4e2a-8aca-3e6c6aff0399";
    process.env.PHONEPE_SALT_INDEX = "1";
    process.env.PHONEPE_ALLOW_UAT = "true";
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
    for (const rel of MIGRATIONS) {
      await adminPool.query(fs.readFileSync(path.join(ROOT_DIR, rel), "utf8"));
    }
    await adminPool.query(`ALTER ROLE restronex_app WITH LOGIN PASSWORD 'restronex_app_test_pw';`);

    const { encryptSecret } = await import("../src/lib/encryption");
    const encRzpSecret = encryptSecret(TENANT_RZP_SECRET);
    const encPpSalt = encryptSecret("merchant_pp_salt_secret_123456");
    const encPpIdx = encryptSecret("1");

    await adminPool.query(`
      INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
        ('u_unconf', 'clk_unconf', 'unconf@test.local', 'Unconf Owner', 'OWNER', false, NOW()),
        ('u_rzp', 'clk_rzp', 'rzp@test.local', 'Razorpay Owner', 'OWNER', false, NOW()),
        ('u_pp', 'clk_pp', 'pp@test.local', 'PhonePe Owner', 'OWNER', false, NOW()),
        ('u_direct_sub', 'clk_direct_sub', 'directowner@test.local', 'Direct Buyer', 'OWNER', false, NOW()),
        ('u_pending_sub', 'clk_pending_sub', 'pendingowner@test.local', 'Wizard Buyer', 'OWNER', false, NOW()),
        ('u_verify_sub', 'clk_verify_sub', 'verifyowner@test.local', 'Verify Buyer', 'OWNER', false, NOW());

      INSERT INTO "Tenant" ("id", "name", "slug", "businessType", "email", "phone", "status", "currency", "onboardingComplete", "onboardingStep", "updatedAt") VALUES
        ('ten_unconf', 'Unconfigured Cafe', 'unconf-cafe', 'Cafe', 'unconf@test.local', '+919999000001', 'ACTIVE', 'INR', true, 10, NOW()),
        ('ten_rzp', 'Razorpay Diner', 'rzp-diner', 'Restaurant', 'rzp@test.local', '+919999000002', 'ACTIVE', 'INR', true, 10, NOW()),
        ('ten_pp', 'PhonePe Bistro', 'pp-bistro', 'Bistro', 'pp@test.local', '+919999000003', 'ACTIVE', 'INR', true, 10, NOW());

      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "status", "city", "address", "phone", "updatedAt") VALUES
        ('out_unconf', 'ten_unconf', 'Unconf Main', 'unconf-main', 'ACTIVE', 'BLR', '1 St', '+919999000001', NOW()),
        ('out_rzp', 'ten_rzp', 'Rzp Main', 'rzp-main', 'ACTIVE', 'BLR', '2 St', '+919999000002', NOW()),
        ('out_pp', 'ten_pp', 'PP Main', 'pp-main', 'ACTIVE', 'BLR', '3 St', '+919999000003', NOW());

      INSERT INTO "Membership" ("id", "userId", "tenantId", "outletId", "role", "status", "permissionsJson", "updatedAt") VALUES
        ('mem_unconf', 'u_unconf', 'ten_unconf', NULL, 'OWNER', 'ACTIVE', '[]', NOW()),
        ('mem_rzp', 'u_rzp', 'ten_rzp', NULL, 'OWNER', 'ACTIVE', '[]', NOW()),
        ('mem_pp', 'u_pp', 'ten_pp', NULL, 'OWNER', 'ACTIVE', '[]', NOW());

      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "sortOrder", "isActive") VALUES
        ('plan_starter', 'Starter', 'starter', 9900, 99900, 1, 5, '[]', 1, true),
        ('plan_growth', 'Growth', 'growth', 19900, 199900, 3, 20, '[]', 2, true),
        ('plan_business', 'Business', 'business', 29900, 299900, 10, 100, '[]', 3, true);

      INSERT INTO "Subscription" ("id","tenantId","planId","status","billingCycle","currentPeriodStart","currentPeriodEnd","updatedAt") VALUES
        ('sub_unconf','ten_unconf','plan_growth','ACTIVE','MONTHLY',NOW() - interval '1 day', NOW() + interval '29 days', NOW()),
        ('sub_rzp','ten_rzp','plan_growth','ACTIVE','MONTHLY',NOW() - interval '1 day', NOW() + interval '29 days', NOW()),
        ('sub_pp','ten_pp','plan_growth','ACTIVE','MONTHLY',NOW() - interval '1 day', NOW() + interval '29 days', NOW());

      INSERT INTO "Table" ("id", "tenantId", "outletId", "number", "area", "capacity", "qrToken", "qrOrderingEnabled", "status", "orderTotalPaise") VALUES
        ('tbl_unconf', 'ten_unconf', 'out_unconf', 'T1', 'Main', 4, 'tok_unconf', true, 'AVAILABLE', 0),
        ('tbl_rzp', 'ten_rzp', 'out_rzp', 'T1', 'Main', 4, 'tok_rzp', true, 'AVAILABLE', 0),
        ('tbl_pp', 'ten_pp', 'out_pp', 'T1', 'Main', 4, 'tok_pp', true, 'AVAILABLE', 0);

      INSERT INTO "Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "tableId", "subtotalPaise", "taxPaise", "totalPaise", "isPaid", "updatedAt") VALUES
        ('ord_unconf', 'ten_unconf', 'out_unconf', 'ORD-U-1', 'DINE_IN', 'DINE_IN', 'PLACED', 'tbl_unconf', 10000, 0, 10000, false, NOW()),
        ('ord_rzp', 'ten_rzp', 'out_rzp', 'ORD-R-1', 'DINE_IN', 'DINE_IN', 'PLACED', 'tbl_rzp', 10000, 0, 10000, false, NOW()),
        ('ord_pp', 'ten_pp', 'out_pp', 'ORD-P-1', 'DINE_IN', 'DINE_IN', 'PLACED', 'tbl_pp', 10000, 0, 10000, false, NOW());

      INSERT INTO "PendingRegistration" ("id", "businessName", "ownerName", "email", "phone", "restaurantType", "planSlug", "billingCycle", "status", "updatedAt") VALUES
        ('preg_1', 'Wizard Kitchen', 'Wizard Buyer', 'pendingowner@test.local', '+919876501111', 'Fine Dine', 'growth', 'MONTHLY', 'PENDING', NOW());

      INSERT INTO "PlatformCoupon" ("id", "code", "description", "discountType", "discountValue", "allowedPlans", "allowedCycles", "perTenantLimit", "isActive", "updatedAt") VALUES
        ('cpn_launch30', 'LAUNCH30', '30% off Growth', 'PERCENT', 30, ARRAY['growth'], ARRAY[]::TEXT[], 1, true, NOW()),
        ('cpn_expired', 'EXPIRED50', 'Expired', 'PERCENT', 50, ARRAY[]::TEXT[], ARRAY[]::TEXT[], 1, true, NOW()),
        ('cpn_once', 'ONCE100', 'Once per tenant', 'FLAT_PAISE', 5000, ARRAY[]::TEXT[], ARRAY[]::TEXT[], 1, true, NOW());

      UPDATE "PlatformCoupon" SET "expiresAt" = NOW() - interval '1 day' WHERE id = 'cpn_expired';

      INSERT INTO "PlatformCouponRedemption" ("id", "couponId", "tenantId", "razorpayOrderId", "discountPaise") VALUES
        ('red_rzp_1', 'cpn_once', 'ten_rzp', 'ord_prev_once', 5000);
    `);

    await adminPool.query(
      `INSERT INTO "TenantPaymentGatewayConfig" ("id", "tenantId", "provider", "isEnabled", "keyId", "keySecretEncrypted", "webhookSecretEncrypted", "merchantName", "updatedAt") VALUES
        ('gw_rzp', 'ten_rzp', 'RAZORPAY', true, $1, $2, NULL, 'Razorpay Diner Official', NOW()),
        ('gw_pp', 'ten_pp', 'PHONEPE', true, 'PGTESTPAYUAT77', $3, $4, 'PhonePe Bistro Official', NOW())`,
      [TENANT_RZP_KEY_ID, encRzpSecret, encPpSalt, encPpIdx]
    );

    appPool = new pg.Pool({ connectionString: appUrl, max: 1, connectionTimeoutMillis: 10000 });
    appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });
    (globalThis as any).prisma = appPrisma;

    const { resolveTenantGateway } = await import("../src/lib/tenant-gateway");
    const { getPhonePeConfig } = await import("../src/lib/phonepe");
    const { settleOrderForOwner } = await import("../src/lib/subscription-settlement");
    const { GET: qrGET } = await import("../src/app/api/qr/[token]/route");
    const { POST: createIntentPOST } = await import("../src/app/api/payments/create-intent/route");
    const { POST: validateCouponPOST } = await import("../src/app/api/checkout/validate-coupon/route");
    const { POST: checkoutVerifyPOST } = await import("../src/app/api/checkout/verify/route");
    const { POST: onboardingStepPOST } = await import("../src/app/api/onboarding/step/route");
    const { GET: invitationsGET } = await import("../src/app/api/staff/invitations/route");
    const { POST: invitationsAcceptPOST } = await import("../src/app/api/staff/invitations/accept/route");
    const { GET: staffGET } = await import("../src/app/api/staff/route");
    const menuRoute = await import("../src/app/api/menu/route");
    const addonsRoute = await import("../src/app/api/menu/addons/route");
    const tablesRoute = await import("../src/app/api/tables/route");
    const inventoryRoute = await import("../src/app/api/inventory/route");
    const suppliersRoute = await import("../src/app/api/suppliers/route");
    const mobileContextRoute = await import("../src/app/api/mobile/context/route");

    let passed = 0;
    const pass = (msg: string) => {
      passed += 1;
      console.log(`  [PASS ${passed}] ${msg}`);
    };

    // 1. Gateway isolation & Guest QR Razorpay exposure
    const gwUnconf = await resolveTenantGateway("ten_unconf");
    assert.equal(gwUnconf.mode, "OFFLINE_ONLY");
    assert.equal(gwUnconf.keyId, null);
    await assert.rejects(() => getPhonePeConfig("ten_unconf"), /not configured/i);

    const gwPpAsRzp = await resolveTenantGateway("ten_pp");
    assert.equal(gwPpAsRzp.mode, "OFFLINE_ONLY", "PHONEPE config must not resolve as Razorpay gateway");

    const gwRzp = await resolveTenantGateway("ten_rzp");
    assert.equal(gwRzp.mode, "DIRECT");
    assert.equal(gwRzp.keyId, TENANT_RZP_KEY_ID);

    const qrUnconfRes = await qrGET(new NextRequest("http://localhost/api/qr/tok_unconf"), {
      params: Promise.resolve({ token: "tok_unconf" }),
    });
    const qrUnconf = await qrUnconfRes.json();
    assert.equal(qrUnconf.paymentConfig.phonepeEnabled, false, "PhonePe env vars must not enable PhonePe on unconfigured tenant");
    assert.equal(qrUnconf.paymentConfig.razorpayKeyId, null);

    const intentUnconfRes = await createIntentPOST(
      new NextRequest("http://localhost/api/payments/create-intent", {
        method: "POST",
        body: JSON.stringify({ orderId: "ord_unconf", qrToken: "tok_unconf" }),
      })
    );
    const intentUnconf = await intentUnconfRes.json();
    assert.equal(intentUnconfRes.status, 200);
    assert.equal(intentUnconf.onlinePaymentAvailable, false, "Unconfigured tenant must return OFFLINE_ONLY instead of platform Razorpay");

    const qrRzpRes = await qrGET(new NextRequest("http://localhost/api/qr/tok_rzp"), {
      params: Promise.resolve({ token: "tok_rzp" }),
    });
    const qrRzp = await qrRzpRes.json();
    assert.equal(qrRzp.paymentConfig.razorpayKeyId, TENANT_RZP_KEY_ID);
    assert.equal(qrRzp.paymentConfig.phonepeEnabled, false);

    const intentRzpRes = await createIntentPOST(
      new NextRequest("http://localhost/api/payments/create-intent", {
        method: "POST",
        body: JSON.stringify({ orderId: "ord_rzp", qrToken: "tok_rzp" }),
      })
    );
    const intentRzp = await intentRzpRes.json();
    assert.equal(intentRzpRes.status, 200);
    assert.equal(intentRzp.onlinePaymentAvailable, true);
    assert.equal(intentRzp.keyId, TENANT_RZP_KEY_ID);
    assert.notEqual(intentRzp.keyId, SAAS_RZP_KEY_ID);

    const qrPpRes = await qrGET(new NextRequest("http://localhost/api/qr/tok_pp"), {
      params: Promise.resolve({ token: "tok_pp" }),
    });
    const qrPp = await qrPpRes.json();
    assert.equal(qrPp.paymentConfig.phonepeEnabled, true);
    assert.equal(qrPp.paymentConfig.razorpayKeyId, null);
    pass("Unconfigured tenants fail closed cleanly; tenant Razorpay & PhonePe isolate per merchant");

    // 2. DB coupon validation endpoint (including perTenantLimit)
    setJwtSession(null, null);
    let couponRes = await validateCouponPOST(
      new NextRequest("http://localhost/api/checkout/validate-coupon", {
        method: "POST",
        body: JSON.stringify({ code: "LAUNCH30", planSlug: "growth", billingCycle: "MONTHLY", outletCount: 1 }),
      })
    );
    assert.equal(couponRes.status, 200);
    const couponJson = await couponRes.json();
    assert.equal(couponJson.valid, true);
    assert.equal(couponJson.code, "LAUNCH30");
    assert.equal(couponJson.discountPaise, 5970);

    couponRes = await validateCouponPOST(
      new NextRequest("http://localhost/api/checkout/validate-coupon", {
        method: "POST",
        body: JSON.stringify({ code: "LAUNCH30", planSlug: "starter", billingCycle: "MONTHLY", outletCount: 1 }),
      })
    );
    assert.equal(couponRes.status, 400);

    couponRes = await validateCouponPOST(
      new NextRequest("http://localhost/api/checkout/validate-coupon", {
        method: "POST",
        body: JSON.stringify({ code: "EXPIRED50", planSlug: "growth", billingCycle: "MONTHLY", outletCount: 1 }),
      })
    );
    assert.equal(couponRes.status, 400);

    // Same coupon works before redemption vs blocked once tenant already redeemed it
    couponRes = await validateCouponPOST(
      new NextRequest("http://localhost/api/checkout/validate-coupon", {
        method: "POST",
        body: JSON.stringify({ code: "ONCE100", planSlug: "growth", billingCycle: "MONTHLY", outletCount: 1 }),
      })
    );
    assert.equal(couponRes.status, 200);

    setJwtSession({ id: "u_rzp", email: "rzp@test.local", name: "Razorpay Owner" }, "ten_rzp");
    couponRes = await validateCouponPOST(
      new NextRequest("http://localhost/api/checkout/validate-coupon", {
        method: "POST",
        body: JSON.stringify({ code: "ONCE100", planSlug: "growth", billingCycle: "MONTHLY", outletCount: 1 }),
      })
    );
    assert.equal(couponRes.status, 400, "validate-coupon must enforce perTenantLimit for authenticated tenant");
    pass("Checkout validate-coupon validates DB PlatformCoupon & authenticated perTenantLimit under RLS");

    // 3. Onboarding Step 1 preservation when PendingRegistration is absent vs present
    const directRes = await settleOrderForOwner({
      userId: "u_direct_sub",
      order: {
        id: "ord_rzp_direct_1",
        amount: 23482,
        currency: "INR",
        status: "paid",
        notes: { userId: "u_direct_sub", planSlug: "growth", billingCycle: "MONTHLY", outletCount: "1" },
      },
      payment: { id: "pay_rzp_direct_1", amount: 23482, currency: "INR" },
      resolveTenantId: async () => null,
    });
    const directTenant = (
      await adminPool.query(`SELECT "onboardingStep" FROM "Tenant" WHERE id = $1`, [directRes.tenantId])
    ).rows[0];
    assert.equal(directTenant.onboardingStep, 0, "Direct checkout without PendingRegistration must start at onboardingStep=0 (Step 1)");

    const wizardRes = await settleOrderForOwner({
      userId: "u_pending_sub",
      order: {
        id: "ord_rzp_wizard_1",
        amount: 23482,
        currency: "INR",
        status: "paid",
        notes: { userId: "u_pending_sub", planSlug: "growth", billingCycle: "MONTHLY", outletCount: "1" },
      },
      payment: { id: "pay_rzp_wizard_1", amount: 23482, currency: "INR" },
      resolveTenantId: async () => null,
    });
    const wizardTenant = (
      await adminPool.query(`SELECT "onboardingStep" FROM "Tenant" WHERE id = $1`, [wizardRes.tenantId])
    ).rows[0];
    assert.equal(wizardTenant.onboardingStep, 1, "Checkout with PendingRegistration resumes at onboardingStep=1 (Step 2)");

    // Also test POST /api/checkout/verify directly without PendingRegistration
    setJwtSession({ id: "u_verify_sub", email: "verifyowner@test.local", name: "Verify Buyer" }, null);
    const verifyOrderId = "ord_verify_direct_1";
    const verifyPaymentId = "pay_verify_direct_1";
    mockOrdersById.set(verifyOrderId, {
      id: verifyOrderId,
      amount: 11682,
      currency: "INR",
      status: "paid",
      notes: { userId: "u_verify_sub", planSlug: "starter", billingCycle: "MONTHLY", outletCount: "1" },
    });
    mockPaymentsById.set(verifyPaymentId, {
      id: verifyPaymentId,
      order_id: verifyOrderId,
      amount: 11682,
      currency: "INR",
      status: "captured",
    });
    const verifySig = crypto.createHmac("sha256", SAAS_RZP_SECRET).update(`${verifyOrderId}|${verifyPaymentId}`).digest("hex");
    const verifyRes = await checkoutVerifyPOST(
      new NextRequest("http://localhost/api/checkout/verify", {
        method: "POST",
        body: JSON.stringify({
          razorpay_order_id: verifyOrderId,
          razorpay_payment_id: verifyPaymentId,
          razorpay_signature: verifySig,
          planSlug: "starter",
          billingCycle: "MONTHLY",
          outletCount: 1,
        }),
      })
    );
    assert.equal(verifyRes.status, 200);
    const verifyJson = await verifyRes.json();
    const verifiedTenant = (
      await adminPool.query(
        `SELECT t.id, t."onboardingStep" FROM "Tenant" t JOIN "Subscription" s ON s."tenantId" = t.id WHERE s.id = $1`,
        [verifyJson.subscriptionId]
      )
    ).rows[0];
    assert.equal(verifiedTenant.onboardingStep, 0, "checkout/verify without PendingRegistration must set onboardingStep=0");
    pass("Subscription checkout preserves Step 1 when PendingRegistration is absent and resumes Step 2 when present");

    // 4. Onboarding Step 6 generates valid StaffInvitation & dispatches Clerk invitation
    setJwtSession({ id: "u_verify_sub", email: "verifyowner@test.local", name: "Verify Buyer" }, verifiedTenant.id);
    const step6Res = await onboardingStepPOST(
      new NextRequest("https://app.restronex.local/api/onboarding/step", {
        method: "POST",
        headers: { host: "app.restronex.local", "x-forwarded-proto": "https" },
        body: JSON.stringify({
          step: 6,
          staffList: [
            { name: "Shift Cashier", email: "  Cashier.One@Test.Local ", role: "CASHIER" },
            { name: "Self Owner", email: "verifyowner@test.local", role: "CASHIER" },
            { name: "Escalation", email: "escalate@test.local", role: "OWNER" },
            { name: "Blank Row", email: "", role: "WAITER" },
          ],
        }),
      })
    );
    assert.equal(step6Res.status, 200);
    const step6Json = await step6Res.json();
    assert.equal(step6Json.invitations.length, 2, "Must generate invitations for valid non-owner staff only");
    const cashierInv = step6Json.invitations.find((i: any) => i.email === "cashier.one@test.local");
    const escInv = step6Json.invitations.find((i: any) => i.email === "escalate@test.local");
    assert.ok(cashierInv?.inviteUrl.includes("/staff/accept-invitation/"));
    assert.equal(cashierInv.emailSent, true);
    assert.equal(escInv.role, "CASHIER", "Role escalation in Step 6 must downgrade OWNER to CASHIER");

    // Owner membership was NOT downgraded
    const ownerMem = (
      await adminPool.query(
        `SELECT role FROM "Membership" WHERE "tenantId" = $1 AND "userId" = 'u_verify_sub'`,
        [verifiedTenant.id]
      )
    ).rows[0];
    assert.equal(ownerMem.role, "OWNER", "Step 6 must never overwrite owner membership");

    // Invite token validates publicly via GET /api/staff/invitations?token=... and can be accepted via Clerk login
    const rawToken = cashierInv.inviteUrl.split("/staff/accept-invitation/")[1];
    setJwtSession(null, null);
    const invGetRes = await invitationsGET(
      new NextRequest(`https://app.restronex.local/api/staff/invitations?token=${rawToken}`)
    );
    assert.equal(invGetRes.status, 200);
    const invGetJson = await invGetRes.json();
    assert.equal(invGetJson.email, "cashier.one@test.local");
    assert.equal(invGetJson.role, "CASHIER");

    setClerkSession("clk_new_cashier_1", "cashier.one@test.local", "Cashier One");
    const invAccRes = await invitationsAcceptPOST(
      new NextRequest("https://app.restronex.local/api/staff/invitations/accept", {
        method: "POST",
        body: JSON.stringify({ token: rawToken }),
      })
    );
    assert.equal(invAccRes.status, 200, `Expected invite accept 200, got ${await invAccRes.clone().text()}`);

    // Verify staff endpoint redacts rawToken on GET and shows accepted member
    setJwtSession({ id: "u_verify_sub", email: "verifyowner@test.local", name: "Verify Buyer" }, verifiedTenant.id);
    const staffListRes = await staffGET(
      new NextRequest(`http://localhost/api/staff?tenantId=${verifiedTenant.id}`)
    );
    assert.equal(staffListRes.status, 200);
    const staffListJson = await staffListRes.json();
    assert.ok(
      staffListJson.pendingInvitations.every((p: any) => !("rawToken" in p) && !("tokenHash" in p)),
      "GET /api/staff must never leak rawToken or tokenHash"
    );
    pass("Onboarding Step 6 creates real StaffInvitation links accepted end-to-end without owner downgrade");

    // 5. Static UI & Mobile POS checks
    const mobilePos = fs.readFileSync(path.join(ROOT_DIR, "apps/mobile/app/(app)/pos.tsx"), "utf8");
    assert.ok(mobilePos.includes('["CASH", "UPI", "CARD", "SPLIT"]'), "Mobile POS must expose supported counter tenders only");
    assert.ok(!mobilePos.includes('"PHONEPE"'), "Mobile POS must not offer unsupported PHONEPE tender");

    const onboardingUi = fs.readFileSync(path.join(ROOT_DIR, "src/app/app/onboarding/page.tsx"), "utf8");
    assert.ok(!onboardingUi.includes("cashier@restaurant.local"), "Onboarding UI must not prefill dummy cashier@restaurant.local");
    assert.ok(onboardingUi.includes("subscription?.hasAccess"), "Onboarding status badge must be gated on subscription.hasAccess");

    const guestQrUi = fs.readFileSync(path.join(ROOT_DIR, "src/app/order/table/[token]/page.tsx"), "utf8");
    assert.ok(guestQrUi.includes("razorpayKeyId") && guestQrUi.includes("/api/payments/create-intent"), "Guest QR page must support Razorpay Checkout");
    pass("Mobile POS, Onboarding UI & Guest QR UI contracts verified");

    // 6. CRUD Delete Safety, Archival Fallbacks & Anti-Stale Cache Verification
    await adminPool.query(`
      INSERT INTO "Table" ("id", "tenantId", "outletId", "number", "area", "capacity", "qrToken", "qrOrderingEnabled", "status", "orderTotalPaise") VALUES
        ('tbl_rzp_hist', 'ten_rzp', 'out_rzp', 'T2', 'Main', 4, 'tok_rzp_hist', true, 'AVAILABLE', 0);

      INSERT INTO "Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "tableId", "subtotalPaise", "taxPaise", "totalPaise", "isPaid", "updatedAt") VALUES
        ('ord_rzp_closed', 'ten_rzp', 'out_rzp', 'ORD-R-CLOSED', 'DINE_IN', 'DINE_IN', 'COMPLETED', 'tbl_rzp_hist', 20000, 0, 20000, true, NOW());

      INSERT INTO "MenuCategory" ("id", "tenantId", "name", "slug", "sortOrder", "isActive") VALUES
        ('cat_rzp', 'ten_rzp', 'Starters', 'starters', 1, true);

      INSERT INTO "MenuItem" ("id", "tenantId", "categoryId", "name", "pricePaise", "isActive", "isSoldOut") VALUES
        ('mi_rzp_hist', 'ten_rzp', 'cat_rzp', 'Ordered Paneer Tikka', 20000, true, false),
        ('mi_rzp_unused', 'ten_rzp', 'cat_rzp', 'Unused Fresh Salad', 15000, true, false);

      INSERT INTO "OrderItem" ("id", "orderId", "menuItemId", "name", "quantity", "unitPricePaise", "totalPaise") VALUES
        ('oi_rzp_hist', 'ord_rzp_closed', 'mi_rzp_hist', 'Ordered Paneer Tikka', 1, 20000, 20000);

      INSERT INTO "AddonGroup" ("id", "tenantId", "name", "selectionType", "isActive") VALUES
        ('ag_rzp', 'ten_rzp', 'Dips', 'MULTIPLE', true);

      INSERT INTO "AddonOption" ("id", "tenantId", "addonGroupId", "name", "pricePaise", "isActive", "sortOrder") VALUES
        ('ao_rzp_keep', 'ten_rzp', 'ag_rzp', 'Mint Mayo', 2000, true, 0),
        ('ao_rzp_del', 'ten_rzp', 'ag_rzp', 'Garlic Dip', 2500, true, 1);

      INSERT INTO "ProductAddonGroup" ("id", "tenantId", "menuItemId", "addonGroupId", "isActive") VALUES
        ('pag_rzp', 'ten_rzp', 'mi_rzp_hist', 'ag_rzp', true);

      INSERT INTO "Supplier" ("id", "tenantId", "name", "phone") VALUES
        ('sup_rzp_hist', 'ten_rzp', 'Hist Vendor', '+919999001122');

      INSERT INTO "InventoryItem" ("id", "tenantId", "outletId", "supplierId", "name", "unit", "currentStock", "costPerUnitPaise") VALUES
        ('inv_rzp_hist', 'ten_rzp', 'out_rzp', 'sup_rzp_hist', 'Hist Flour', 'KG', 10, 5000);

      INSERT INTO "StockMovement" ("id", "tenantId", "outletId", "inventoryItemId", "type", "quantity", "previousStock", "newStock", "unit", "costPaise") VALUES
        ('sm_rzp_hist', 'ten_rzp', 'out_rzp', 'inv_rzp_hist', 'OPENING_STOCK', 10, 0, 10, 'KG', 50000);

      INSERT INTO "PurchaseOrder" ("id", "tenantId", "supplierId", "outletId", "poNumber", "status", "totalPaise", "updatedAt") VALUES
        ('po_rzp_hist', 'ten_rzp', 'sup_rzp_hist', 'out_rzp', 'PO-RZP-1', 'RECEIVED', 50000, NOW());
    `);

    setJwtSession({ id: "u_rzp", email: "rzp@test.local", name: "Razorpay Owner" }, "ten_rzp");

    // Verify no-store headers on admin GET routes
    const menuGet1 = await menuRoute.GET(new NextRequest(`http://localhost/api/menu?tenantId=ten_rzp`));
    assert.equal(menuGet1.status, 200);
    assert.equal(menuGet1.headers.get("Cache-Control"), "private, no-store");
    const tablesGet1 = await tablesRoute.GET(new NextRequest(`http://localhost/api/tables?tenantId=ten_rzp`));
    assert.equal(tablesGet1.status, 200);
    assert.equal(tablesGet1.headers.get("Cache-Control"), "private, no-store");

    // Prime QR menu cache with fresh read, then archive ordered item & hard-delete unused item
    const qrPrimed = await (
      await qrGET(new NextRequest("http://localhost/api/qr/tok_rzp?fresh=1"), {
        params: Promise.resolve({ token: "tok_rzp" }),
      })
    ).json();
    const primedNames = qrPrimed.categories.flatMap((c: any) => c.items.map((i: any) => i.id));
    assert.ok(primedNames.includes("mi_rzp_hist") && primedNames.includes("mi_rzp_unused"));

    const delHistItemRes = await menuRoute.DELETE(
      new NextRequest("http://localhost/api/menu?type=item&id=mi_rzp_hist&tenantId=ten_rzp", { method: "DELETE" })
    );
    assert.equal(delHistItemRes.status, 200, `Ordered item delete must archive without P2003: ${await delHistItemRes.clone().text()}`);
    const delHistItemJson = await delHistItemRes.json();
    assert.equal(delHistItemJson.archived, true);

    const delUnusedItemRes = await menuRoute.DELETE(
      new NextRequest("http://localhost/api/menu?type=item&id=mi_rzp_unused&tenantId=ten_rzp", { method: "DELETE" })
    );
    assert.equal(delUnusedItemRes.status, 200);
    const delUnusedItemJson = await delUnusedItemRes.json();
    assert.equal(delUnusedItemJson.archived, false);

    // Verify immediate GET /api/menu & GET /api/qr?fresh=1 reflect both deletions without stale cache
    const menuAfterDel = await (
      await menuRoute.GET(new NextRequest("http://localhost/api/menu?tenantId=ten_rzp"))
    ).json();
    const allItemsAfter = menuAfterDel.categories.flatMap((c: any) => c.items);
    assert.equal(allItemsAfter.find((i: any) => i.id === "mi_rzp_unused"), undefined, "Unused item must be hard-deleted immediately");
    assert.equal(allItemsAfter.find((i: any) => i.id === "mi_rzp_hist")?.isActive, false, "Ordered item must be archived immediately");

    const qrFreshAfterDel = await (
      await qrGET(new NextRequest("http://localhost/api/qr/tok_rzp?fresh=1"), {
        params: Promise.resolve({ token: "tok_rzp" }),
      })
    ).json();
    const qrItemIdsAfter = qrFreshAfterDel.categories.flatMap((c: any) => c.items.map((i: any) => i.id));
    assert.equal(qrItemIdsAfter.includes("mi_rzp_hist"), false, "Archived item must vanish from QR menu");
    assert.equal(qrItemIdsAfter.includes("mi_rzp_unused"), false, "Deleted item must vanish from QR menu");

    // Addon option delete round-trip via PUT
    const addonPutRes = await addonsRoute.PUT(
      new NextRequest("http://localhost/api/menu/addons", {
        method: "PUT",
        body: JSON.stringify({
          id: "ag_rzp",
          name: "Dips",
          options: [
            { id: "ao_rzp_keep", name: "Mint Mayo", pricePaise: 2000 },
            { id: "ao_rzp_del", delete: true },
          ],
        }),
      })
    );
    assert.equal(addonPutRes.status, 200);
    const addonGetRes = await addonsRoute.GET(new NextRequest("http://localhost/api/menu/addons?tenantId=ten_rzp"));
    assert.equal(addonGetRes.headers.get("Cache-Control"), "private, no-store");
    const addonJson = await addonGetRes.json();
    const dipsGroup = addonJson.groups.find((g: any) => g.id === "ag_rzp");
    assert.deepEqual(
      dipsGroup.options.map((o: any) => o.id),
      ["ao_rzp_keep"],
      "Deleted addon option must not reappear"
    );

    // Table delete: open order blocks (400), closed paid order detaches tableId & deletes table (200)
    const delOpenTblRes = await tablesRoute.DELETE(
      new NextRequest("http://localhost/api/tables?tableId=tbl_rzp&tenantId=ten_rzp", { method: "DELETE" })
    );
    assert.equal(delOpenTblRes.status, 400);

    const delHistTblRes = await tablesRoute.DELETE(
      new NextRequest("http://localhost/api/tables?tableId=tbl_rzp_hist&tenantId=ten_rzp", { method: "DELETE" })
    );
    assert.equal(delHistTblRes.status, 200, `Table with closed order must delete cleanly: ${await delHistTblRes.clone().text()}`);
    const closedOrdRow = (await adminPool.query(`SELECT "tableId" FROM "Order" WHERE id = 'ord_rzp_closed'`)).rows[0];
    assert.equal(closedOrdRow.tableId, null, "Historical closed order must have tableId detached cleanly");
    const tablesAfter = await (await tablesRoute.GET(new NextRequest("http://localhost/api/tables?tenantId=ten_rzp"))).json();
    assert.equal(tablesAfter.some((t: any) => t.id === "tbl_rzp_hist"), false, "Deleted table must vanish from GET /api/tables immediately");

    // Inventory archive on StockMovement history + Supplier 409 on historical PO
    const delInvRes = await inventoryRoute.DELETE(
      new NextRequest("http://localhost/api/inventory?itemId=inv_rzp_hist&tenantId=ten_rzp", { method: "DELETE" })
    );
    assert.equal(delInvRes.status, 200);
    const delInvJson = await delInvRes.json();
    assert.equal(delInvJson.archived, true);

    const invDefaultRes = await inventoryRoute.GET(new NextRequest("http://localhost/api/inventory?tenantId=ten_rzp"));
    assert.equal(invDefaultRes.headers.get("Cache-Control"), "private, no-store");
    const invDefault = await invDefaultRes.json();
    assert.equal(invDefault.items.some((i: any) => i.id === "inv_rzp_hist"), false, "Archived ingredient must hide from default inventory GET");

    const invArchRes = await inventoryRoute.GET(new NextRequest("http://localhost/api/inventory?tenantId=ten_rzp&includeArchived=1"));
    const invArch = await invArchRes.json();
    assert.equal(invArch.items.find((i: any) => i.id === "inv_rzp_hist")?.isActive, false);

    const delSupRes = await suppliersRoute.DELETE(
      new NextRequest("http://localhost/api/suppliers?supplierId=sup_rzp_hist&tenantId=ten_rzp", { method: "DELETE" })
    );
    assert.equal(delSupRes.status, 409, "Supplier with historical POs must return 409 Conflict instead of 500");
    pass("Menu/Table/Addon/Inventory/Supplier CRUD deletes, archives & no-store caches verified under RLS");

    // 7. Compact Menu Mode, Single-Item Toggle & Consolidated Mobile Context
    const compactSeedRes = await menuRoute.POST(
      new NextRequest("http://localhost/api/menu", {
        method: "POST",
        body: JSON.stringify({
          type: "item",
          tenantId: "ten_rzp",
          categoryId: "cat_rzp",
          name: "Express Masala Chai",
          pricePaise: 4000,
          isVeg: true,
        }),
      })
    );
    assert.equal(compactSeedRes.status, 200);
    const createdChai = await compactSeedRes.json();

    const compactGetRes = await menuRoute.GET(
      new NextRequest("http://localhost/api/menu?tenantId=ten_rzp&outletId=out_rzp&compact=1")
    );
    assert.equal(compactGetRes.status, 200);
    assert.equal(compactGetRes.headers.get("Cache-Control"), "private, no-store");
    const compactJson = await compactGetRes.json();
    assert.equal(
      compactJson.items.some((i: any) => i.id === "mi_rzp_hist"),
      false,
      "compact=1 must exclude archived items"
    );
    const chaiRow = compactJson.items.find((i: any) => i.id === createdChai.id);
    assert.ok(chaiRow, "compact=1 must return active items");
    assert.equal(chaiRow.isAvailable, true);
    assert.equal("recipe" in chaiRow, false, "compact=1 must omit heavy recipe trees");

    const toggleOffRes = await menuRoute.PATCH(
      new NextRequest("http://localhost/api/menu", {
        method: "PATCH",
        body: JSON.stringify({
          tenantId: "ten_rzp",
          id: createdChai.id,
          itemId: createdChai.id,
          isAvailable: false,
        }),
      })
    );
    assert.equal(toggleOffRes.status, 200);
    const toggleOffJson = await toggleOffRes.json();
    assert.equal(toggleOffJson.item.isSoldOut, true);
    assert.equal(toggleOffJson.item.isAvailable, false);

    const mobCtxRes = await mobileContextRoute.GET(
      new NextRequest("http://localhost/api/mobile/context", {
        headers: { "x-tenant-id": "ten_rzp" },
      })
    );
    assert.equal(mobCtxRes.status, 200);
    assert.equal(mobCtxRes.headers.get("Cache-Control"), "private, no-store");
    const mobCtxJson = await mobCtxRes.json();
    assert.equal(mobCtxJson.activeTenantId, "ten_rzp");
    assert.equal(mobCtxJson.outlets.length, 1);
    assert.equal(mobCtxJson.entitlements?.hasActiveSubscription, true);
    pass("Compact mobile menu, single-item toggle, and consolidated mobile context verified under RLS");

    assert.equal(unexpectedErrors.length, 0, `Unexpected async errors: ${unexpectedErrors.join("\n")}`);
    console.log("ONBOARDING_READINESS_FIXES_PASSED", { passed, total: 7, unexpectedErrors: 0 });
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
  console.error("ONBOARDING_READINESS_FIXES_FAILED:", err);
  process.exit(1);
});
