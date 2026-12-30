/**
 * Isolated Payments, Checkout & Public QR PostgreSQL 17 RLS Integration Suite (Phase 2C-3)
 * Exercises the REAL Next.js handlers for `/api/payments/**`, `/api/create-order`,
 * `/api/verify-payment`, `/api/checkout/**`, and `/api/qr/[token]` with real
 * `server-auth`, `rls-context`, `tenant-gateway`, `phonepe`, `seed`, and `addon-pricing`
 * modules against an ephemeral PostgreSQL 17 cluster, connected strictly as the
 * `NOBYPASSRLS` `restronex_app` role with `PG_POOL_MAX = 1`.
 */
// These amounts are for a RestroNex registered for GST (18% added); test-no-gst-number.ts covers the other case
process.env.NEXT_PUBLIC_PLATFORM_GSTIN = "27AAPFU0939F1ZV";
process.env.INVOICE_SIGNING_SECRET ||= "test-only-invoice-signing-secret-000000";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import jwt from "jsonwebtoken";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { NextRequest } from "next/server";

const PORT = 55437;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);

const RZP_KEY_ID = "rzp_test_tenant_a_123";
const RZP_KEY_SECRET = "rzp_secret_tenant_a_very_secret_key";
const SAAS_RZP_KEY_ID = "rzp_test_saas_123";
const SAAS_RZP_KEY_SECRET = "rzp_secret_saas_very_secret_key";
const PHONEPE_MID = "PGTESTPAYUAT99";
const PHONEPE_SALT_KEY = "099eb0cd-02cf-4e2a-8aca-3e6c6aff0399";
const PHONEPE_SALT_INDEX = "1";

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

interface AuthState {
  clerkUserId: string | null;
  orgId: string | null;
  cookies: Record<string, string>;
}

const authState: AuthState = {
  clerkUserId: null,
  orgId: null,
  cookies: {},
};

const userDirectory: Record<string, { email: string; name: string }> = {
  clk_owner_a: { email: "ownera@alpha.test", name: "Owner A" },
  clk_cash_a1: { email: "casha1@alpha.test", name: "Cashier A1" },
  clk_owner_b: { email: "ownerb@beta.test", name: "Owner B" },
  clk_signup_c: { email: "signupc@newbiz.test", name: "Founder C" },
};

const orgDirectory: Record<string, { name: string; slug: string }> = {
  org_a: { name: "Alpha Kitchen", slug: "alpha" },
  org_b: { name: "Beta Bistro", slug: "beta" },
};

// Deterministic gateway mock state (no real Razorpay or PhonePe HTTP calls)
const gatewayMockState = {
  nextRzpOrderId: "order_rzp_mock_1",
  nextRzpRefundId: "rfnd_rzp_mock_1",
  rzpOrders: new Map<string, any>(),
  rzpPayments: new Map<string, any>(),
  rzpOrderPayments: new Map<string, any[]>(),
  phonepeStatusByTxn: new Map<string, any>(),
};

// Mock Next headers, Clerk SDK, Razorpay SDK, and async invoice/print side-effects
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
        sessionId: authState.clerkUserId ? "sess_isolated" : null,
      }),
      currentUser: async () => {
        if (!authState.clerkUserId) return null;
        const info = userDirectory[authState.clerkUserId] || {
          email: `${authState.clerkUserId}@test.local`,
          name: authState.clerkUserId,
        };
        return {
          id: authState.clerkUserId,
          emailAddresses: [{ id: "em_1", emailAddress: info.email, verification: { status: "verified" } }],
          primaryEmailAddressId: "em_1",
          primaryEmailAddress: { emailAddress: info.email },
          fullName: info.name,
          firstName: info.name.split(" ")[0],
          lastName: info.name.split(" ")[1] || "",
          imageUrl: null,
        };
      },
      clerkClient: async () => ({
        organizations: {
          getOrganization: async ({ organizationId }: { organizationId: string }) => {
            const o = orgDirectory[organizationId] || { name: organizationId, slug: organizationId };
            return { id: organizationId, name: o.name, slug: o.slug };
          },
          getOrganizationMembershipList: async () => ({ data: [] }),
        },
      }),
    };
  }
  if (request === "razorpay") {
    return class MockRazorpay {
      orders = {
        create: async (params: any) => {
          const id = gatewayMockState.nextRzpOrderId;
          const obj = {
            id,
            amount: params.amount,
            currency: params.currency || "INR",
            receipt: params.receipt,
            status: "created",
            notes: params.notes || {},
          };
          gatewayMockState.rzpOrders.set(id, obj);
          return obj;
        },
        fetch: async (orderId: string) => {
          const obj = gatewayMockState.rzpOrders.get(orderId);
          if (!obj) throw new Error("Order not found");
          return obj;
        },
      };
      payments = {
        refund: async (_paymentId: string, params: any) => ({
          id: gatewayMockState.nextRzpRefundId,
          amount: params.amount,
          status: "processed",
        }),
      };
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

// Mock global fetch for Razorpay REST verification & PhonePe REST initiation/status
const metaSends: { to: string; template: string }[] = [];
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
  if (u.startsWith("https://graph.facebook.com/")) {
    const body = JSON.parse(String(init?.body || "{}"));
    metaSends.push({ to: body.to, template: body.template?.name });
    return new Response(JSON.stringify({ messages: [{ id: `wamid.test.${metaSends.length}` }] }), { status: 200 });
  }
  if (u.includes("api.razorpay.com/v1/orders") && init?.method === "POST") {
    const body = JSON.parse(String(init.body || "{}"));
    const id = gatewayMockState.nextRzpOrderId;
    const obj = {
      id,
      amount: body.amount,
      currency: body.currency || "INR",
      receipt: body.receipt,
      status: "created",
      notes: body.notes || {},
    };
    gatewayMockState.rzpOrders.set(id, obj);
    return new Response(JSON.stringify(obj), { status: 200 });
  }
  const orderPaymentsMatch = u.match(/api\.razorpay\.com\/v1\/orders\/([^/]+)\/payments/);
  if (orderPaymentsMatch) {
    const oid = decodeURIComponent(orderPaymentsMatch[1]);
    return new Response(
      JSON.stringify({ items: gatewayMockState.rzpOrderPayments.get(oid) || [] }),
      { status: 200 }
    );
  }
  const orderMatch = u.match(/api\.razorpay\.com\/v1\/orders\/([^/?]+)/);
  if (orderMatch) {
    const oid = decodeURIComponent(orderMatch[1]);
    const o = gatewayMockState.rzpOrders.get(oid);
    if (!o) return new Response(JSON.stringify({ error: { description: "Not found" } }), { status: 404 });
    return new Response(JSON.stringify(o), { status: 200 });
  }
  const payMatch = u.match(/api\.razorpay\.com\/v1\/payments\/([^/?]+)/);
  if (payMatch) {
    const pid = decodeURIComponent(payMatch[1]);
    const p = gatewayMockState.rzpPayments.get(pid);
    if (!p) return new Response(JSON.stringify({ error: { description: "Not found" } }), { status: 404 });
    return new Response(JSON.stringify(p), { status: 200 });
  }
  if (u.includes("/pg/v1/pay")) {
    return new Response(
      JSON.stringify({
        success: true,
        code: "PAYMENT_INITIATED",
        data: { instrumentResponse: { redirectInfo: { url: "https://phonepe.mock/pay/redirect" } } },
      }),
      { status: 200 }
    );
  }
  const ppStatusMatch = u.match(/\/pg\/v1\/status\/[^/]+\/([^/?]+)/);
  if (ppStatusMatch) {
    const txnId = decodeURIComponent(ppStatusMatch[1]);
    const statusObj = gatewayMockState.phonepeStatusByTxn.get(txnId) || {
      success: false,
      code: "PAYMENT_PENDING",
      message: "Pending",
    };
    return new Response(JSON.stringify(statusObj), { status: 200 });
  }
  return new Response(JSON.stringify({ error: `Unexpected fetch: ${u}` }), { status: 500 });
}) as any;

function signRazorpay(orderId: string, paymentId: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
}

const clerkToUser: Record<string, { userId: string; email: string; name: string }> = {
  clk_owner_a: { userId: "user_owner_a", email: "ownera@alpha.test", name: "Owner A" },
  clk_cash_a1: { userId: "user_cash_a1", email: "casha1@alpha.test", name: "Cashier A1" },
  clk_owner_b: { userId: "user_owner_b", email: "ownerb@beta.test", name: "Owner B" },
  clk_signup_c: { userId: "user_signup_c", email: "signupc@newbiz.test", name: "Founder C" },
};

const orgToTenant: Record<string, string> = {
  org_a: "tenant_a",
  org_b: "tenant_b",
};

function setAuth(clerkUserId: string | null, orgId: string | null, tenantIdForCookie?: string | null) {
  authState.clerkUserId = clerkUserId;
  authState.orgId = orgId;
  authState.cookies = {};
  if (clerkUserId && clerkToUser[clerkUserId]) {
    const info = clerkToUser[clerkUserId];
    authState.cookies["restronex_session"] = jwt.sign(
      { sub: info.userId, email: info.email, name: info.name, isPlatformAdmin: false },
      process.env.JWT_SECRET!,
      { expiresIn: "1h" }
    );
  }
  const resolvedTenant = tenantIdForCookie || (orgId ? orgToTenant[orgId] || orgId : null);
  if (resolvedTenant) {
    authState.cookies["restronex_org"] = resolvedTenant;
  }
}

function setOrgCookieForUser(_userId: string, tenantId: string) {
  authState.cookies["restronex_org"] = tenantId;
}

async function main() {
  const dataDir = fs.mkdtempSync("/tmp/restronex_pg17_payqr_");
  const logFile = path.join(dataDir, "postgres.log");
  let adminPool: pg.Pool | null = null;
  let appPool: pg.Pool | null = null;
  let appPrisma: PrismaClient | null = null;

  try {
    console.log(`[PG17] Initializing ephemeral PostgreSQL 17 cluster in ${dataDir}...`);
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
    process.env.JWT_SECRET = "isolated_phase2c3_jwt_secret_1234567890abcdef";
    process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.RAZORPAY_KEY_ID = SAAS_RZP_KEY_ID;
    process.env.RAZORPAY_KEY_SECRET = SAAS_RZP_KEY_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = "whsec_isolated";
    process.env.PHONEPE_MERCHANT_ID = PHONEPE_MID;
    process.env.PHONEPE_SALT_KEY = PHONEPE_SALT_KEY;
    process.env.PHONEPE_SALT_INDEX = PHONEPE_SALT_INDEX;
    process.env.PHONEPE_ALLOW_UAT = "true";

    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;

    console.log("[PG17] Generating & applying Prisma schema DDL...");
    const schemaDdl = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, maxBuffer: 10 * 1024 * 1024 }
    ).toString("utf8");

    adminPool = new pg.Pool({ connectionString: adminUrl, max: 2 });

    await adminPool.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
          CREATE ROLE authenticated NOLOGIN;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
          CREATE ROLE anon NOLOGIN;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
          CREATE ROLE service_role NOLOGIN;
        END IF;
      END
      $$;
    `);
    await adminPool.query(schemaDdl);

    console.log("[PG17] Applying comprehensive RLS migration...");
    const migrationSql = fs.readFileSync(MIGRATION_PATH, "utf8");
    await adminPool.query(migrationSql);
    await adminPool.query(
      fs.readFileSync(path.join(ROOT_DIR, "supabase/migrations/20261225000001_background_bill_read_access.sql"), "utf8")
    );
    await adminPool.query(`ALTER ROLE restronex_app WITH LOGIN PASSWORD 'restronex_app_test_pw';`);

    // Seed baseline data via adminPool
    const { encryptSecret } = await import("../src/lib/encryption");
    const encRzpSecret = encryptSecret(RZP_KEY_SECRET);
    const encPhonePeSalt = encryptSecret(PHONEPE_SALT_KEY);
    const encPhonePeIdx = encryptSecret(PHONEPE_SALT_INDEX);

    await adminPool.query(`
      INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
        ('user_owner_a', 'clk_owner_a', 'ownera@alpha.test', 'Owner A', 'OWNER', false, (NOW() AT TIME ZONE 'UTC')),
        ('user_cash_a1', 'clk_cash_a1', 'casha1@alpha.test', 'Cashier A1', 'CASHIER', false, (NOW() AT TIME ZONE 'UTC')),
        ('user_owner_b', 'clk_owner_b', 'ownerb@beta.test', 'Owner B', 'OWNER', false, (NOW() AT TIME ZONE 'UTC')),
        ('user_signup_c', 'clk_signup_c', 'signupc@newbiz.test', 'Founder C', 'OWNER', false, (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "Tenant" ("id", "clerkOrgId", "name", "slug", "businessType", "email", "phone", "status", "currency", "onboardingComplete", "updatedAt") VALUES
        ('tenant_a', 'org_a', 'Alpha Kitchen', 'alpha-kitchen', 'Restaurant', 'alpha@test.local', '9999900001', 'ACTIVE', 'INR', true, (NOW() AT TIME ZONE 'UTC')),
        ('tenant_b', 'org_b', 'Beta Bistro', 'beta-bistro', 'Restaurant', 'beta@test.local', '9999900002', 'ACTIVE', 'INR', true, (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "status", "city", "address", "phone", "updatedAt") VALUES
        ('outlet_a1', 'tenant_a', 'Alpha Main', 'alpha-main', 'ACTIVE', 'Bengaluru', '12 MG Road', '9999900001', (NOW() AT TIME ZONE 'UTC')),
        ('outlet_b1', 'tenant_b', 'Beta Main', 'beta-main', 'ACTIVE', 'Mumbai', '34 Bandra', '9999900002', (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "Membership" ("id", "userId", "tenantId", "outletId", "role", "status", "permissionsJson", "updatedAt") VALUES
        ('mem_owner_a', 'user_owner_a', 'tenant_a', NULL, 'OWNER', 'ACTIVE', '[]', (NOW() AT TIME ZONE 'UTC')),
        ('mem_cash_a1', 'user_cash_a1', 'tenant_a', 'outlet_a1', 'CASHIER', 'ACTIVE', '["pos.view","pos.process_payment","pos.refund"]', (NOW() AT TIME ZONE 'UTC')),
        ('mem_owner_b', 'user_owner_b', 'tenant_b', NULL, 'OWNER', 'ACTIVE', '[]', (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "sortOrder", "isActive") VALUES
        ('plan_starter', 'Starter', 'starter', 9900, 99000, 1, 5, '[]', 1, true),
        ('plan_growth', 'Growth', 'growth', 19900, 199000, 3, 20, '[]', 2, true),
        ('plan_business', 'Business', 'business', 29900, 299000, 10, 100, '[]', 3, true);

      INSERT INTO "Subscription" ("id","tenantId","planId","status","billingCycle","currentPeriodStart","currentPeriodEnd","updatedAt") VALUES
        ('sub_fix_a','tenant_a','plan_starter','ACTIVE','MONTHLY',(NOW() AT TIME ZONE 'UTC') - interval '5 days',(NOW() AT TIME ZONE 'UTC') + interval '25 days',(NOW() AT TIME ZONE 'UTC')),
        ('sub_fix_b','tenant_b','plan_starter','ACTIVE','MONTHLY',(NOW() AT TIME ZONE 'UTC') - interval '5 days',(NOW() AT TIME ZONE 'UTC') + interval '25 days',(NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "TaxConfig" ("id", "tenantId", "name", "rateBps") VALUES
        ('tax_a_cgst', 'tenant_a', 'CGST', 250),
        ('tax_a_sgst', 'tenant_a', 'SGST', 250);

      INSERT INTO "MenuCategory" ("id", "tenantId", "name", "slug", "sortOrder", "isActive") VALUES
        ('cat_a1', 'tenant_a', 'Mains', 'mains', 1, true),
        ('cat_b1', 'tenant_b', 'Mains', 'mains', 1, true);

      INSERT INTO "MenuItem" ("id", "tenantId", "categoryId", "name", "pricePaise", "isActive", "isSoldOut") VALUES
        ('item_a1', 'tenant_a', 'cat_a1', 'Paneer Tikka', 25000, true, false),
        ('item_b1_foreign', 'tenant_b', 'cat_b1', 'Beta Burger', 30000, true, false);

      INSERT INTO "Table" ("id", "tenantId", "outletId", "number", "area", "capacity", "qrToken", "qrOrderingEnabled", "status", "orderTotalPaise") VALUES
        ('tbl_a1', 'tenant_a', 'outlet_a1', 'T1', 'Main', 4, 'tok_qr_alpha_1', true, 'AVAILABLE', 0),
        ('tbl_a_disabled', 'tenant_a', 'outlet_a1', 'T2', 'Main', 4, 'tok_qr_disabled', false, 'AVAILABLE', 0);

      INSERT INTO "Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "tableId", "customerName", "customerPhone", "subtotalPaise", "taxPaise", "totalPaise", "isPaid", "updatedAt") VALUES
        ('ord_a1', 'tenant_a', 'outlet_a1', 'ORD-A-101', 'DINE_IN', 'DINE_IN', 'PLACED', 'tbl_a1', 'Alice PII', '9876500001', 47619, 2381, 50000, false, (NOW() AT TIME ZONE 'UTC')),
        ('ord_a_offline', 'tenant_a', 'outlet_a1', 'ORD-A-102', 'TAKEAWAY', 'TAKEAWAY', 'PLACED', NULL, 'Bob Offline', '9876500002', 19048, 952, 20000, false, (NOW() AT TIME ZONE 'UTC')),
        ('ord_a_phonepe', 'tenant_a', 'outlet_a1', 'ORD-A-103', 'DINE_IN', 'DINE_IN', 'PLACED', 'tbl_a1', 'Carol PhonePe', '9876500003', 38095, 1905, 40000, false, (NOW() AT TIME ZONE 'UTC')),
        ('ord_b1', 'tenant_b', 'outlet_b1', 'ORD-B-201', 'DINE_IN', 'DINE_IN', 'PLACED', NULL, 'Beta Guest', '9876500009', 28571, 1429, 30000, false, (NOW() AT TIME ZONE 'UTC')),
        ('ord_b_phonepe', 'tenant_b', 'outlet_b1', 'ORD-B-202', 'DINE_IN', 'DINE_IN', 'PLACED', NULL, 'Beta PhonePe', '9876500010', 38095, 1905, 40000, false, (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "PendingRegistration" ("id", "ownerName", "email", "businessName", "restaurantType", "phone", "status", "updatedAt") VALUES
        ('reg_c1', 'Founder C', 'signupc@newbiz.test', 'NewBiz Cafe', 'Cafe', '+91 98888 77777', 'PENDING', (NOW() AT TIME ZONE 'UTC'));
    `);

    await adminPool.query(
      `INSERT INTO "TenantPaymentGatewayConfig" ("id", "tenantId", "provider", "isEnabled", "keyId", "keySecretEncrypted", "webhookSecretEncrypted", "merchantName", "autoCapture", "cashEnabled", "cardTerminalEnabled", "upiManualEnabled", "updatedAt") VALUES
        ('gw_a', 'tenant_a', 'RAZORPAY', true, $1, $2, NULL, 'Alpha Kitchen Pay', true, true, true, true, (NOW() AT TIME ZONE 'UTC')),
        ('gw_b', 'tenant_b', 'PHONEPE', true, $3, $4, $5, 'Beta Bistro Pay', true, true, true, true, (NOW() AT TIME ZONE 'UTC'))`,
      [RZP_KEY_ID, encRzpSecret, PHONEPE_MID, encPhonePeSalt, encPhonePeIdx]
    );

    console.log("[PG17] Seeded OK, loading db & routes...");
    // Initialize PrismaClient connected strictly as restronex_app (NOBYPASSRLS, PG_POOL_MAX=1)
    appPool = new pg.Pool({ connectionString: appUrl, max: 1, connectionTimeoutMillis: 10000 });
    appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });
    (globalThis as any).prisma = appPrisma;

    const { prisma } = await import("../src/lib/db");
    assert.ok(prisma, "db module loaded");
    assert.equal(prisma, appPrisma, "db.prisma must match appPrisma");
    const { appCache } = await import("../src/lib/cache");

    // Import real route handlers
    const { GET: paymentsGET } = await import("../src/app/api/payments/route");
    const { POST: createIntentPOST } = await import("../src/app/api/payments/create-intent/route");
    const { POST: paymentsVerifyPOST } = await import("../src/app/api/payments/verify/route");
    const { POST: recordOfflinePOST } = await import("../src/app/api/payments/record-offline/route");
    const { POST: refundPOST } = await import("../src/app/api/payments/refund/route");
    const { POST: phonepeInitiatePOST } = await import("../src/app/api/payments/phonepe/initiate/route");
    const { GET: phonepeStatusGET } = await import("../src/app/api/payments/phonepe/status/route");
    const { POST: createOrderPOST } = await import("../src/app/api/create-order/route");
    const { POST: verifyPaymentPOST } = await import("../src/app/api/verify-payment/route");
    const { POST: checkoutCreateOrderPOST } = await import("../src/app/api/checkout/create-order/route");
    const { GET: checkoutCheckStatusGET } = await import("../src/app/api/checkout/check-status/route");
    const { POST: checkoutVerifyPOST } = await import("../src/app/api/checkout/verify/route");
    const { POST: startTrialPOST } = await import("../src/app/api/checkout/start-trial/route");
    const { GET: qrGET, POST: qrPOST, PATCH: qrPATCH } = await import("../src/app/api/qr/[token]/route");

    let passed = 0;
    const pass = (name: string) => {
      passed += 1;
      console.log(`  [PASS ${passed}/21] ${name}`);
    };

    // 1. Authenticated staff payment listing scoped to tenant + outlet
    setAuth("clk_cash_a1", "org_a");
    let res = await paymentsGET(new NextRequest("http://localhost/api/payments"));
    if (res.status !== 200) {
      throw new Error(`GET /api/payments failed (${res.status}): ${await res.text()}`);
    }
    let data = await res.json();
    assert.ok(Array.isArray(data.payments));
    pass("GET /api/payments scoped to tenant + outlet under restronex_app");

    // 2. Cross-tenant order rejection on create-intent & verify & record-offline
    setAuth("clk_owner_b", "org_b");
    res = await createIntentPOST(
      new NextRequest("http://localhost/api/payments/create-intent", {
        method: "POST",
        body: JSON.stringify({ orderId: "ord_a1" }),
      })
    );
    assert.ok([403, 404].includes(res.status), `Expected 403/404, got ${res.status}`);
    res = await recordOfflinePOST(
      new NextRequest("http://localhost/api/payments/record-offline", {
        method: "POST",
        body: JSON.stringify({ orderId: "ord_a1", method: "CASH" }),
      })
    );
    assert.ok([403, 404].includes(res.status));
    pass("Cross-tenant payment create-intent & record-offline blocked");

    // 3. Create payment intent for ord_a1
    setAuth("clk_cash_a1", "org_a");
    gatewayMockState.nextRzpOrderId = "order_rzp_a1";
    res = await createIntentPOST(
      new NextRequest("http://localhost/api/payments/create-intent", {
        method: "POST",
        body: JSON.stringify({ orderId: "ord_a1" }),
      })
    );
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.razorpayOrderId, "order_rzp_a1");
    assert.equal(data.amountPaise, 50000);
    const attemptIdA1 = data.attemptId;
    pass("POST /api/payments/create-intent creates PaymentAttempt under RLS");

    // 4. Reject mock_verified and bad HMAC on /api/payments/verify
    res = await paymentsVerifyPOST(
      new NextRequest("http://localhost/api/payments/verify", {
        method: "POST",
        body: JSON.stringify({
          orderId: "ord_a1",
          attemptId: attemptIdA1,
          razorpay_order_id: "order_rzp_a1",
          razorpay_payment_id: "pay_rzp_a1",
          razorpay_signature: "mock_verified",
        }),
      })
    );
    assert.equal(res.status, 400);
    res = await paymentsVerifyPOST(
      new NextRequest("http://localhost/api/payments/verify", {
        method: "POST",
        body: JSON.stringify({
          orderId: "ord_a1",
          attemptId: attemptIdA1,
          razorpay_order_id: "order_rzp_a1",
          razorpay_payment_id: "pay_rzp_a1",
          razorpay_signature: "0".repeat(64),
        }),
      })
    );
    assert.equal(res.status, 400);
    pass("POST /api/payments/verify rejects mock_verified & bad HMAC");

    // Re-create attempt (previous bad HMAC marked attempt FAILED, still valid attemptId, or verify works on valid HMAC)
    gatewayMockState.rzpOrders.set("order_rzp_a1", {
      id: "order_rzp_a1",
      amount: 50000,
      currency: "INR",
      status: "paid",
    });
    gatewayMockState.rzpPayments.set("pay_rzp_a1", {
      id: "pay_rzp_a1",
      order_id: "order_rzp_a1",
      amount: 50000,
      currency: "INR",
      status: "captured",
    });
    const validSigA1 = signRazorpay("order_rzp_a1", "pay_rzp_a1", RZP_KEY_SECRET);

    // 5. Valid verification settles order atomically
    res = await paymentsVerifyPOST(
      new NextRequest("http://localhost/api/payments/verify", {
        method: "POST",
        body: JSON.stringify({
          orderId: "ord_a1",
          attemptId: attemptIdA1,
          razorpay_order_id: "order_rzp_a1",
          razorpay_payment_id: "pay_rzp_a1",
          razorpay_signature: validSigA1,
        }),
      })
    );
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.isPaid, true);
    const verifiedPaymentId = data.paymentId;
    pass("POST /api/payments/verify settles order & Payment atomically");

    // 6. Duplicate verification rejected (409)
    res = await paymentsVerifyPOST(
      new NextRequest("http://localhost/api/payments/verify", {
        method: "POST",
        body: JSON.stringify({
          orderId: "ord_a1",
          attemptId: attemptIdA1,
          razorpay_order_id: "order_rzp_a1",
          razorpay_payment_id: "pay_rzp_a1",
          razorpay_signature: validSigA1,
        }),
      })
    );
    assert.equal(res.status, 409);
    pass("Duplicate POST /api/payments/verify returns 409");

    // 7. Record offline payment (CASH, isGatewayConfirmed: false)
    res = await recordOfflinePOST(
      new NextRequest("http://localhost/api/payments/record-offline", {
        method: "POST",
        body: JSON.stringify({ orderId: "ord_a_offline", method: "CASH", amountPaise: 20000 }),
      })
    );
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.isPaid, true);
    assert.equal(data.isGatewayConfirmed, false);
    pass("POST /api/payments/record-offline settles CASH payment with AuditLog");

    // 8. Partial refund -> over-refund rejected -> remaining full refund
    gatewayMockState.nextRzpRefundId = "rfnd_part_1";
    res = await refundPOST(
      new NextRequest("http://localhost/api/payments/refund", {
        method: "POST",
        body: JSON.stringify({ paymentId: verifiedPaymentId, amountPaise: 20000, reason: "Partial item" }),
      })
    );
    assert.equal(res.status, 200);
    res = await refundPOST(
      new NextRequest("http://localhost/api/payments/refund", {
        method: "POST",
        body: JSON.stringify({ paymentId: verifiedPaymentId, amountPaise: 40000, reason: "Too much" }),
      })
    );
    assert.equal(res.status, 400);
    gatewayMockState.nextRzpRefundId = "rfnd_full_2";
    res = await refundPOST(
      new NextRequest("http://localhost/api/payments/refund", {
        method: "POST",
        body: JSON.stringify({ paymentId: verifiedPaymentId, amountPaise: 30000, reason: "Rest" }),
      })
    );
    assert.equal(res.status, 200);
    const ordA1Row = await adminPool.query(`SELECT "status" FROM "Order" WHERE "id" = 'ord_a1'`);
    assert.equal(ordA1Row.rows[0].status, "CANCELLED");
    pass("POST /api/payments/refund handles partial, over-refund block & full refund");

    // 9. PhonePe initiate rejects unconfigured/non-PhonePe tenant_a and succeeds for PhonePe-configured tenant_b
    const unconfPpRes = await phonepeInitiatePOST(
      new NextRequest("http://localhost/api/payments/phonepe/initiate", {
        method: "POST",
        body: JSON.stringify({ orderId: "ord_a_phonepe" }),
      })
    );
    assert.equal(unconfPpRes.status, 500, "Tenant without PhonePe config must not fall back to env PhonePe");

    setAuth("clk_owner_b", "org_b");
    res = await phonepeInitiatePOST(
      new NextRequest("http://localhost/api/payments/phonepe/initiate", {
        method: "POST",
        body: JSON.stringify({ orderId: "ord_b_phonepe" }),
      })
    );
    assert.equal(res.status, 200);
    data = await res.json();
    const ppTxnId = data.merchantTransactionId;
    gatewayMockState.phonepeStatusByTxn.set(ppTxnId, {
      success: true,
      code: "PAYMENT_SUCCESS",
      data: { amount: 999, transactionId: "PP_TXN_BAD" },
    });
    res = await phonepeStatusGET(
      new NextRequest(`http://localhost/api/payments/phonepe/status?orderId=ord_b_phonepe&txnId=${ppTxnId}`)
    );
    assert.equal(res.status, 400);
    gatewayMockState.phonepeStatusByTxn.set(ppTxnId, {
      success: true,
      code: "PAYMENT_SUCCESS",
      data: { amount: 40000, transactionId: "PP_TXN_GOOD_1", paymentInstrument: { utr: "UTR12345" } },
    });
    res = await phonepeStatusGET(
      new NextRequest(`http://localhost/api/payments/phonepe/status?orderId=ord_b_phonepe&txnId=${ppTxnId}`)
    );
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.isPaid, true);
    pass("PhonePe initiate & status verify amount and settle atomically");

    // 10. POST /api/create-order for orderId ignores client amount & blocks cross-tenant
    gatewayMockState.nextRzpOrderId = "order_co_ord_b1";
    setAuth("clk_owner_b", "org_b");
    res = await createOrderPOST(
      new NextRequest("http://localhost/api/create-order", {
        method: "POST",
        body: JSON.stringify({ orderId: "ord_b1", amount: 100 }),
      })
    );
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.amount, 30000);
    setAuth("clk_owner_a", "org_a");
    res = await createOrderPOST(
      new NextRequest("http://localhost/api/create-order", {
        method: "POST",
        body: JSON.stringify({ orderId: "ord_b1" }),
      })
    );
    assert.ok([403, 404].includes(res.status));
    pass("POST /api/create-order uses authoritative DB order total & blocks cross-tenant");

    // 11. Subscription create-order enforces OWNER and DB pricing
    setAuth("clk_cash_a1", "org_a");
    res = await checkoutCreateOrderPOST(
      new NextRequest("http://localhost/api/checkout/create-order", {
        method: "POST",
        body: JSON.stringify({ planSlug: "growth", billingCycle: "MONTHLY", outletCount: 1 }),
      })
    );
    assert.equal(res.status, 403);

    setAuth("clk_owner_a", "org_a");
    gatewayMockState.nextRzpOrderId = "order_sub_a1";
    res = await checkoutCreateOrderPOST(
      new NextRequest("http://localhost/api/checkout/create-order", {
        method: "POST",
        body: JSON.stringify({ planSlug: "growth", billingCycle: "MONTHLY", outletCount: 1 }),
      })
    );
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.amountPaise, 23482);
    pass("POST /api/checkout/create-order enforces OWNER & DB GST totals");

    // 12. POST /api/verify-payment authenticates user, binds order ownership, and checks HMAC + amount
    gatewayMockState.rzpOrders.set("order_demo_1", {
      id: "order_demo_1",
      amount: 23482,
      currency: "INR",
      status: "paid",
      notes: {
        tenantId: "tenant_a",
        userId: "user_owner_a",
      },
    });
    gatewayMockState.rzpPayments.set("pay_demo_1", {
      id: "pay_demo_1",
      order_id: "order_demo_1",
      amount: 23482,
      currency: "INR",
      status: "captured",
    });
    gatewayMockState.rzpOrderPayments.set("order_demo_1", [
      { id: "pay_demo_1", order_id: "order_demo_1", amount: 23482, currency: "INR", status: "captured" },
    ]);
    const demoSig = signRazorpay("order_demo_1", "pay_demo_1", SAAS_RZP_KEY_SECRET);
    res = await verifyPaymentPOST(
      new NextRequest("http://localhost/api/verify-payment", {
        method: "POST",
        body: JSON.stringify({
          razorpay_order_id: "order_demo_1",
          razorpay_payment_id: "pay_demo_1",
          razorpay_signature: demoSig,
        }),
      })
    );
    assert.equal(res.status, 200);
    setAuth("clk_cash_a1", "org_a");
    res = await verifyPaymentPOST(
      new NextRequest("http://localhost/api/verify-payment", {
        method: "POST",
        body: JSON.stringify({
          razorpay_order_id: "order_demo_1",
          razorpay_payment_id: "pay_demo_1",
          razorpay_signature: demoSig,
        }),
      })
    );
    assert.equal(res.status, 403);
    setAuth("clk_owner_a", "org_a");
    res = await verifyPaymentPOST(
      new NextRequest("http://localhost/api/verify-payment", {
        method: "POST",
        body: JSON.stringify({
          razorpay_order_id: "order_demo_1",
          razorpay_payment_id: "pay_demo_1",
          razorpay_signature: "f".repeat(64),
        }),
      })
    );
    assert.equal(res.status, 400);
    pass("POST /api/verify-payment binds order ownership & validates HMAC cleanly");

    // 13. GET /api/checkout/check-status activates subscription & dedupes repeat poll
    gatewayMockState.rzpOrders.set("order_sub_a1", {
      id: "order_sub_a1",
      amount: 23482,
      currency: "INR",
      status: "paid",
      notes: {
        tenantId: "tenant_a",
        userId: "user_owner_a",
        planSlug: "growth",
        billingCycle: "MONTHLY",
        outletCount: "1",
        coupon: "",
      },
    });
    gatewayMockState.rzpOrderPayments.set("order_sub_a1", [
      { id: "pay_sub_a1", order_id: "order_sub_a1", amount: 23482, currency: "INR", status: "captured" },
    ]);
    res = await checkoutCheckStatusGET(
      new NextRequest("http://localhost/api/checkout/check-status?orderId=order_sub_a1")
    );
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.paid, true);
    res = await checkoutCheckStatusGET(
      new NextRequest("http://localhost/api/checkout/check-status?orderId=order_sub_a1")
    );
    assert.equal(res.status, 200);
    const subPayCnt = await adminPool.query(
      `SELECT COUNT(*)::int AS cnt FROM "SubscriptionPayment" WHERE "razorpayPaymentId" = 'pay_sub_a1'`
    );
    assert.equal(subPayCnt.rows[0].cnt, 1);
    pass("GET /api/checkout/check-status activates once & dedupes polls");

    // 14. POST /api/checkout/verify signup_flow creates Tenant + OWNER + Subscription + PendingRegistration ACTIVATED
    setAuth("clk_signup_c", null);
    gatewayMockState.rzpOrders.set("order_signup_c1", {
      id: "order_signup_c1",
      amount: 23482,
      currency: "INR",
      status: "paid",
      notes: {
        userId: "user_signup_c",
        tenantId: "",
        planSlug: "growth",
        billingCycle: "MONTHLY",
        outletCount: "1",
        coupon: "",
      },
    });
    gatewayMockState.rzpPayments.set("pay_signup_c1", {
      id: "pay_signup_c1",
      order_id: "order_signup_c1",
      amount: 23482,
      currency: "INR",
      status: "captured",
    });
    const signupSig = signRazorpay("order_signup_c1", "pay_signup_c1", SAAS_RZP_KEY_SECRET);
    res = await checkoutVerifyPOST(
      new NextRequest("http://localhost/api/checkout/verify", {
        method: "POST",
        body: JSON.stringify({
          razorpay_order_id: "order_signup_c1",
          razorpay_payment_id: "pay_signup_c1",
          razorpay_signature: signupSig,
          planSlug: "growth",
          billingCycle: "MONTHLY",
          outletCount: 1,
        }),
      })
    );
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.ok, true);
    const regRow = await adminPool.query(`SELECT "status", "tenantId" FROM "PendingRegistration" WHERE "id" = 'reg_c1'`);
    assert.equal(regRow.rows[0].status, "ACTIVATED");
    assert.ok(regRow.rows[0].tenantId);
    pass("POST /api/checkout/verify signup_flow provisions Tenant + OWNER + PendingRegistration");

    // 15. Duplicate checkout/verify replay rejected (409)
    setOrgCookieForUser("user_signup_c", regRow.rows[0].tenantId);
    res = await checkoutVerifyPOST(
      new NextRequest("http://localhost/api/checkout/verify", {
        method: "POST",
        body: JSON.stringify({
          razorpay_order_id: "order_signup_c1",
          razorpay_payment_id: "pay_signup_c1",
          razorpay_signature: signupSig,
          planSlug: "growth",
          billingCycle: "MONTHLY",
          outletCount: 1,
        }),
      })
    );
    assert.equal(res.status, 409);
    pass("Duplicate POST /api/checkout/verify returns 409");

    // 16. Trial disabled returns 403
    res = await startTrialPOST();
    assert.equal(res.status, 403);
    pass("POST /api/checkout/start-trial returns 403 TRIAL_DISABLED");

    // 17. GET /api/qr/[token] strips PII and exposes only safe gateway summary
    setAuth(null, null);
    await adminPool.query(`UPDATE "Table" SET "currentOrderId" = 'ord_a1' WHERE "id" = 'tbl_a1'`);
    appCache.del("qr_table_tok_qr_alpha_1");
    res = await qrGET(new NextRequest("http://localhost/api/qr/tok_qr_alpha_1"), {
      params: Promise.resolve({ token: "tok_qr_alpha_1" }),
    });
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.paymentConfig.razorpayKeyId, RZP_KEY_ID);
    assert.equal(data.activeOrder.customerName, undefined);
    assert.equal(data.activeOrder.customerPhone, undefined);
    assert.ok(!JSON.stringify(data).includes(RZP_KEY_SECRET));
    pass("GET /api/qr/[token] uses gateway summary & strips guest PII + secrets");

    // 18. Disabled/invalid QR token rejected
    res = await qrGET(new NextRequest("http://localhost/api/qr/tok_qr_disabled"), {
      params: Promise.resolve({ token: "tok_qr_disabled" }),
    });
    assert.ok([403, 404].includes(res.status));
    res = await qrGET(new NextRequest("http://localhost/api/qr/tok_nonexistent"), {
      params: Promise.resolve({ token: "tok_nonexistent" }),
    });
    assert.equal(res.status, 404);
    pass("GET /api/qr/[token] rejects disabled & invalid QR tokens");

    // 19. POST /api/qr/[token] places unpaid QR order with idempotency & blocks cross-tenant item
    res = await qrPOST(
      new NextRequest("http://localhost/api/qr/tok_qr_alpha_1", {
        method: "POST",
        body: JSON.stringify({
          items: [{ menuItemId: "item_a1", quantity: 2 }],
          payOnline: true,
          idempotencyKey: "qr_idem_1",
        }),
      }),
      { params: Promise.resolve({ token: "tok_qr_alpha_1" }) }
    );
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.isPaid, false);
    const qrOrderId = data.orderId;
    res = await qrPOST(
      new NextRequest("http://localhost/api/qr/tok_qr_alpha_1", {
        method: "POST",
        body: JSON.stringify({
          items: [{ menuItemId: "item_a1", quantity: 2 }],
          idempotencyKey: "qr_idem_1",
        }),
      }),
      { params: Promise.resolve({ token: "tok_qr_alpha_1" }) }
    );
    assert.equal(res.status, 200);
    assert.equal((await res.json()).orderId, qrOrderId);
    pass("POST /api/qr/[token] creates unpaid QR order & honors idempotencyKey");

    // Guest order numbers carry the restaurant's own date (UTC+14 or UTC-11 is always on another day than UTC).
    for (const timeZone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kolkata"]) {
      await adminPool.query(
        `UPDATE "Tenant" SET "timeZone" = $1 WHERE id = (SELECT "tenantId" FROM "Table" WHERE "qrToken" = 'tok_qr_alpha_1')`,
        [timeZone]
      );
      const day = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date()).replace(/-/g, "");
      res = await qrPOST(
        new NextRequest("http://localhost/api/qr/tok_qr_alpha_1", {
          method: "POST",
          body: JSON.stringify({ items: [{ menuItemId: "item_a1", quantity: 1 }], idempotencyKey: `qr_zone_${timeZone}` }),
        }),
        { params: Promise.resolve({ token: "tok_qr_alpha_1" }) }
      );
      data = await res.json();
      assert.equal(res.status, 200, JSON.stringify(data));
      assert.ok(data.orderNumber.startsWith(`QR-${day}-`), `${timeZone}: ${data.orderNumber}`);
    }
    pass("POST /api/qr/[token] numbers the order with the restaurant's own date");

    // 20. PATCH /api/qr/[token] requires verified gateway proof & settles QR bill atomically
    res = await qrPATCH(
      new NextRequest("http://localhost/api/qr/tok_qr_alpha_1", {
        method: "PATCH",
        body: JSON.stringify({ orderId: qrOrderId }),
      }),
      { params: Promise.resolve({ token: "tok_qr_alpha_1" }) }
    );
    assert.equal(res.status, 401);

    gatewayMockState.nextRzpOrderId = "order_qr_rzp_1";
    res = await createIntentPOST(
      new NextRequest("http://localhost/api/payments/create-intent", {
        method: "POST",
        body: JSON.stringify({ orderId: qrOrderId, qrToken: "tok_qr_alpha_1" }),
      })
    );
    assert.equal(res.status, 200);

    const qrOrdRow = await adminPool.query(`SELECT "totalPaise" FROM "Order" WHERE "id" = $1`, [qrOrderId]);
    const qrTotal = qrOrdRow.rows[0].totalPaise;
    gatewayMockState.rzpOrders.set("order_qr_rzp_1", {
      id: "order_qr_rzp_1",
      amount: qrTotal,
      currency: "INR",
      status: "paid",
    });
    gatewayMockState.rzpPayments.set("pay_qr_rzp_1", {
      id: "pay_qr_rzp_1",
      order_id: "order_qr_rzp_1",
      amount: qrTotal,
      currency: "INR",
      status: "captured",
    });
    const qrSig = signRazorpay("order_qr_rzp_1", "pay_qr_rzp_1", RZP_KEY_SECRET);
    res = await qrPATCH(
      new NextRequest("http://localhost/api/qr/tok_qr_alpha_1", {
        method: "PATCH",
        body: JSON.stringify({
          orderId: qrOrderId,
          razorpay_order_id: "order_qr_rzp_1",
          razorpay_payment_id: "pay_qr_rzp_1",
          razorpay_signature: qrSig,
        }),
      }),
      { params: Promise.resolve({ token: "tok_qr_alpha_1" }) }
    );
    assert.equal(res.status, 200);
    data = await res.json();
    assert.equal(data.isPaid, true);
    pass("PATCH /api/qr/[token] rejects unverified proof & settles verified QR Razorpay bill");


    // Money rules. Each check runs even if an earlier one fails, so one run lists every fault.
    const { getEntitlements } = await import("../src/lib/entitlements");
    const { getTenantSubscriptionEntitlements } = await import("../src/lib/subscription");
    const { resolveUserCustomerJourney } = await import("../src/lib/customer-journey");
    const { POST: manualRenewPOST } = await import("../src/app/api/subscription/manual-renew/route");
    const { POST: changePlanPOST } = await import("../src/app/api/subscription/change-plan/route");
    const { POST: razorpayWebhookPOST } = await import("../src/app/api/webhooks/razorpay/route");
    const failures: string[] = [];
    let moneyChecks = 0;
    const check = async (name: string, fn: () => Promise<void>) => {
      moneyChecks += 1;
      try {
        await fn();
        console.log(`  [PASS money ${moneyChecks}] ${name}`);
      } catch (err) {
        failures.push(name);
        console.log(`  [FAIL money ${moneyChecks}] ${name}: ${(err as Error).message.split("\n")[0]}`);
      }
    };
    const post = (handler: (r: NextRequest) => Promise<Response>, url: string, body: unknown) =>
      handler(new NextRequest(`http://localhost${url}`, { method: "POST", body: JSON.stringify(body) }));
    const q = async (sql: string, args: unknown[] = []) => (await adminPool!.query(sql, args)).rows;
    // pg reads "timestamp without time zone" as local time; ask the database for the days instead
    const subOf = async (tenant: string, plan: string) =>
      (
        await q(
          `SELECT s.*, ROUND(EXTRACT(EPOCH FROM ("currentPeriodEnd" - (NOW() AT TIME ZONE 'UTC')))/86400)::int AS days,
             ("gracePeriodEndsAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') =
               date_trunc('day', "currentPeriodEnd" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') + interval '1 day' - interval '1 millisecond' AS "endsWithFinalDay"
           FROM "Subscription" s WHERE "tenantId" = $1 AND "planId" = $2`,
          [tenant, plan]
        )
      )[0];
    /** Pays the gateway order the server just created, then confirms it the way the browser does. */
    const payAndVerify = async (orderId: string, body: Record<string, unknown>) => {
      const order = gatewayMockState.rzpOrders.get(orderId);
      order.status = "paid";
      const paymentId = `pay_${orderId}`;
      const payment = { id: paymentId, order_id: orderId, amount: order.amount, currency: "INR", status: "captured" };
      gatewayMockState.rzpPayments.set(paymentId, payment);
      gatewayMockState.rzpOrderPayments.set(orderId, [payment]);
      return post(checkoutVerifyPOST, "/api/checkout/verify", {
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signRazorpay(orderId, paymentId, SAAS_RZP_KEY_SECRET),
        ...body,
      });
    };
    const webhook = async (event: unknown, id: string) => {
      const raw = JSON.stringify(event);
      return razorpayWebhookPOST(
        new NextRequest("http://localhost/api/webhooks/razorpay", {
          method: "POST",
          body: raw,
          headers: {
            "x-razorpay-signature": crypto.createHmac("sha256", "whsec_isolated").update(raw).digest("hex"),
            "x-razorpay-event-id": id,
          },
        })
      );
    };

    await adminPool.query(`DELETE FROM "Subscription" WHERE id = 'sub_fix_b'`);
    await adminPool.query(`INSERT INTO "Subscription" ("id","tenantId","planId","status","billingCycle","currentPeriodStart","currentPeriodEnd","createdAt","updatedAt")
      VALUES ('sub_b_starter','tenant_b','plan_starter','ACTIVE','MONTHLY',(NOW() AT TIME ZONE 'UTC') - interval '20 days',(NOW() AT TIME ZONE 'UTC') + interval '10 days',(NOW() AT TIME ZONE 'UTC') - interval '20 days',(NOW() AT TIME ZONE 'UTC'))`);
    setAuth("clk_owner_b", "org_b");

    await check("opening the checkout for another plan and leaving keeps the paid plan working", async () => {
      gatewayMockState.nextRzpOrderId = "order_b_abandoned";
      const r = await post(checkoutCreateOrderPOST, "/api/checkout/create-order", { planSlug: "business", billingCycle: "ANNUAL", outletCount: 1 });
      assert.equal(r.status, 200);
      const pending = await subOf("tenant_b", "plan_business");
      assert.equal(pending.status, "PENDING");
      const e = await getEntitlements("tenant_b", { userId: "user_owner_b" });
      assert.deepEqual([e.hasActiveSubscription, e.planSlug], [true, "starter"]);
      // Rows already in the database were created with a future period
      await q(`UPDATE "Subscription" SET "currentPeriodEnd" = (NOW() AT TIME ZONE 'UTC') + interval '365 days', "gracePeriodEndsAt" = NULL WHERE id = $1`, [pending.id]);
      const e2 = await getEntitlements("tenant_b", { userId: "user_owner_b" });
      assert.deepEqual([e2.hasActiveSubscription, e2.planSlug], [true, "starter"]);
    });
    await check("the subscription page and sign-in also show the paid plan", async () => {
      const e = await getTenantSubscriptionEntitlements("tenant_b", { rlsContext: { userId: "user_owner_b", tenantId: "tenant_b", accessMode: "tenant_member" } });
      assert.deepEqual([e.hasAccess, e.plan?.slug], [true, "starter"]);
      const j = await resolveUserCustomerJourney("user_owner_b");
      assert.deepEqual([j.status, j.planSlug], ["ACTIVE_PAID_ONBOARDED", "starter"]);
    });
    await check("renewing early adds to the days already paid for", async () => {
      gatewayMockState.nextRzpOrderId = "order_b_renew";
      const r = await post(manualRenewPOST, "/api/subscription/manual-renew", {});
      const j = await r.json();
      assert.equal(r.status, 200);
      assert.equal(j.plan.slug, "starter");
      const v = await payAndVerify("order_b_renew", { planSlug: "starter", billingCycle: j.plan.billingCycle, outletCount: j.outletCount });
      assert.equal(v.status, 200, await v.text());
      const s = await subOf("tenant_b", "plan_starter");
      assert.deepEqual([s.status, s.days, s.endsWithFinalDay], ["ACTIVE", 40, true]);
    });
    await check("paying for a better plan gives that plan, even if the old one ends later", async () => {
      gatewayMockState.nextRzpOrderId = "order_b_upgrade";
      await post(checkoutCreateOrderPOST, "/api/checkout/create-order", { planSlug: "business", billingCycle: "MONTHLY", outletCount: 1 });
      const v = await payAndVerify("order_b_upgrade", { planSlug: "business", billingCycle: "MONTHLY", outletCount: 1 });
      assert.equal(v.status, 200, await v.text());
      assert.equal((await subOf("tenant_b", "plan_business")).days, 30);
      const e = await getEntitlements("tenant_b", { userId: "user_owner_b" });
      assert.deepEqual([e.hasActiveSubscription, e.planSlug], [true, "business"]);
    });
    await check("a renewal confirmed only by the webhook keeps remaining days and access to the end of the final day", async () => {
      const amount = gatewayMockState.rzpOrders.get("order_b_upgrade").amount;
      await q(`UPDATE "Subscription" SET "gracePeriodEndsAt" = "currentPeriodStart" WHERE "tenantId" = 'tenant_b' AND "planId" = 'plan_business'`);
      const notes = { tenantId: "tenant_b", userId: "user_owner_b", planSlug: "business", billingCycle: "MONTHLY", outletCount: "1", coupon: "", type: "SUBSCRIPTION_RENEWAL" };
      const entity = { id: "pay_b_hook", order_id: "order_b_hook", amount, currency: "INR", status: "captured", notes };
      gatewayMockState.rzpPayments.set("pay_b_hook", entity);
      gatewayMockState.rzpOrders.set("order_b_hook", { id: "order_b_hook", amount, currency: "INR", status: "paid", notes });
      const r = await webhook({ event: "payment.captured", payload: { payment: { entity } } }, "evt_b_hook");
      assert.equal(r.status, 200, await r.text());
      const s = await subOf("tenant_b", "plan_business");
      assert.deepEqual([s.status, s.days, s.endsWithFinalDay], ["ACTIVE", 60, true]);
    });
    await check("a declined renewal does not switch off a plan the platform activated", async () => {
      await q(`DELETE FROM "SubscriptionPayment" WHERE "tenantId" = 'tenant_b'`);
      const sub = await subOf("tenant_b", "plan_business");
      await q(`INSERT INTO "SubscriptionPayment" (id,"subscriptionId","tenantId","amountPaise",status,provider,"providerPaymentId","razorpayOrderId") VALUES ('sp_b_decl',$1,'tenant_b',100,'PENDING','RAZORPAY','order_b_decl','order_b_decl')`, [sub.id]);
      const entity = { id: "pay_b_decl", order_id: "order_b_decl", amount: 100, currency: "INR", status: "failed", notes: { tenantId: "tenant_b", planSlug: "business" } };
      const r = await webhook({ event: "payment.failed", payload: { payment: { entity } } }, "evt_b_decl");
      assert.equal(r.status, 200);
      assert.equal((await q(`SELECT status FROM "SubscriptionPayment" WHERE id = 'sp_b_decl'`))[0].status, "FAILED");
      assert.equal((await subOf("tenant_b", "plan_business")).status, "ACTIVE");
    });
    await check("a dearer plan or another cycle needs a payment; a cheaper one is a free switch", async () => {
      await q(`UPDATE "Subscription" SET "planId" = 'plan_growth', "billingCycle" = 'ANNUAL' WHERE "tenantId" = 'tenant_b' AND "planId" = 'plan_business'`);
      for (const body of [
        { newPlanSlug: "business", billingCycle: "MONTHLY" },
        { newPlanSlug: "business", billingCycle: "ANNUAL" },
        { newPlanSlug: "business" },
        { newPlanSlug: "growth", billingCycle: "WEEKLY" },
      ]) {
        const r = await post(changePlanPOST, "/api/subscription/change-plan", body);
        assert.equal(r.status, 409, JSON.stringify(body));
      }
      assert.equal((await subOf("tenant_b", "plan_growth")).billingCycle, "ANNUAL");
      const ok = await post(changePlanPOST, "/api/subscription/change-plan", { newPlanSlug: "starter" });
      assert.equal(ok.status, 200);
    });

    setAuth("clk_owner_a", "org_a");
    await check("a restaurant with two outlets can renew", async () => {
      await q(`INSERT INTO "Outlet" ("id","tenantId","name","slug","status","city","address","phone","updatedAt") VALUES ('outlet_a2','tenant_a','Alpha Two','alpha-two','ACTIVE','Bengaluru','1 X','9999900003',(NOW() AT TIME ZONE 'UTC'))`);
      gatewayMockState.nextRzpOrderId = "order_a_renew2";
      const r = await post(manualRenewPOST, "/api/subscription/manual-renew", {});
      const j = await r.json();
      assert.equal(r.status, 200);
      const v = await payAndVerify("order_a_renew2", { planSlug: j.plan.slug, billingCycle: j.plan.billingCycle, outletCount: j.outletCount });
      assert.equal(v.status, 200, await v.text());
    });

    await q(`INSERT INTO "Order" ("id","tenantId","outletId","orderNumber","type","serviceMode","status","subtotalPaise","taxPaise","totalPaise","isPaid","updatedAt")
      SELECT 'ord_m'||n,'tenant_a','outlet_a1','ORD-M-'||n,'TAKEAWAY','TAKEAWAY',CASE WHEN n = 3 THEN 'CANCELLED' ELSE 'PLACED' END,10000,0,10000,false,(NOW() AT TIME ZONE 'UTC') FROM generate_series(1,4) n`);
    const offline = (body: unknown) => post(recordOfflinePOST, "/api/payments/record-offline", body);
    const refund = (body: unknown) => post(refundPOST, "/api/payments/refund", body);
    await check("a cash payment cannot exceed the balance, and defaults to the balance", async () => {
      assert.equal((await offline({ orderId: "ord_m1", amountPaise: 15000 })).status, 400);
      assert.equal((await offline({ orderId: "ord_m1", amountPaise: 6000 })).status, 200);
      assert.equal((await offline({ orderId: "ord_m1", amountPaise: 6000 })).status, 400);
      const rest = await offline({ orderId: "ord_m1", method: "MANUAL_UPI" });
      assert.deepEqual([(await rest.json()).amountRecorded, rest.status], [4000, 200]);
    });
    await check("cancelled orders, zero or part-paise amounts and unknown methods are refused", async () => {
      assert.equal((await offline({ orderId: "ord_m3" })).status, 409);
      for (const bad of [{ amountPaise: 0 }, { amountPaise: -1 }, { amountPaise: 10.5 }, { amountPaise: "abc" }, { method: "CHEQUE" }]) {
        assert.equal((await offline({ orderId: "ord_m2", ...bad })).status, 400, JSON.stringify(bad));
      }
    });
    await check("a refund of 0, a part-paise or nonsense amount is refused, never a full refund", async () => {
      const [p] = await q(`SELECT id FROM "Payment" WHERE "orderId" = 'ord_m1' AND "amountPaise" = 6000`);
      for (const amountPaise of [0, -5, 10.5, "abc"]) {
        assert.equal((await refund({ paymentId: p.id, amountPaise })).status, 400, String(amountPaise));
      }
      assert.equal((await q(`SELECT COUNT(*)::int c FROM "PaymentRefund" WHERE "orderId" = 'ord_m1'`))[0].c, 0);
    });
    await check("refunding one half of a split bill keeps the order; refunding both cancels it", async () => {
      const pays = await q(`SELECT id FROM "Payment" WHERE "orderId" = 'ord_m1' ORDER BY "amountPaise"`);
      const status = async () => (await q(`SELECT status FROM "Order" WHERE id = 'ord_m1'`))[0].status;
      assert.equal((await refund({ paymentId: pays[0].id })).status, 200);
      assert.equal(await status(), "BILLED");
      assert.equal((await refund({ paymentId: pays[0].id })).status, 409);
      assert.equal((await refund({ paymentId: pays[1].id })).status, 200);
      assert.equal(await status(), "CANCELLED");
    });
    await check("two refunds at the same moment cannot return the money twice", async () => {
      assert.equal((await offline({ orderId: "ord_m4" })).status, 200);
      const [p] = await q(`SELECT id FROM "Payment" WHERE "orderId" = 'ord_m4'`);
      // Another till is half way through refunding the whole payment
      const other = await adminPool!.connect();
      try {
        await other.query("BEGIN");
        await other.query(`UPDATE "Payment" SET "refundedPaise" = "amountPaise", status = 'REFUNDED' WHERE id = $1`, [p.id]);
        const mine = refund({ paymentId: p.id });
        await new Promise((r) => setTimeout(r, 1500));
        await other.query("COMMIT");
        assert.equal((await mine).status, 400);
      } finally {
        await other.query("ROLLBACK").catch(() => {});
        other.release();
      }
    });

    // Guest QR orders, from the table to the till
    const { POST: ordersPOST, PATCH: ordersPATCH } = await import("../src/app/api/orders/route");
    const { PATCH: kdsPATCH } = await import("../src/app/api/kds/route");
    const send = (handler: (r: NextRequest) => Promise<Response>, url: string, body: unknown) =>
      handler(new NextRequest(`http://localhost${url}`, { method: "PATCH", body: JSON.stringify(body) }));
    await q(`INSERT INTO "Table" ("id","tenantId","outletId","number","area","capacity","qrToken","qrOrderingEnabled","status","orderTotalPaise")
      VALUES ('tbl_m','tenant_a','outlet_a1','M1','Main',4,'tok_qr_money',true,'AVAILABLE',0)`);
    await q(`INSERT INTO "InventoryItem" ("id","tenantId","name","unit","currentStock") VALUES ('inv_paneer','tenant_a','Paneer','KG',10)`);
    await q(`INSERT INTO "Recipe" ("id","menuItemId","yieldQty") VALUES ('rec_a1','item_a1',1)`);
    await q(`INSERT INTO "RecipeIngredient" ("id","recipeId","inventoryItemId","quantity") VALUES ('ri_a1','rec_a1','inv_paneer',0.5)`);
    const guestOrder = async (key: string) => {
      setAuth(null, null);
      const r = await qrPOST(
        new NextRequest("http://localhost/api/qr/tok_qr_money", {
          method: "POST",
          body: JSON.stringify({ items: [{ menuItemId: "item_a1", quantity: 2 }], idempotencyKey: key }),
        }),
        { params: Promise.resolve({ token: "tok_qr_money" }) }
      );
      assert.equal(r.status, 200);
      setAuth("clk_owner_a", "org_a");
      return (await r.json()).orderId as string;
    };
    const stock = async () => Number((await q(`SELECT "currentStock" AS quantity FROM "InventoryItem" WHERE id = 'inv_paneer'`))[0].quantity);
    const table = async () => (await q(`SELECT status, "currentOrderId" FROM "Table" WHERE id = 'tbl_m'`))[0];
    let first = "";
    let second = "";
    await check("the kitchen starting a guest's order uses its stock once", async () => {
      first = await guestOrder("money_qr_1");
      second = await guestOrder("money_qr_2");
      assert.equal(await stock(), 10);
      const [ticket] = await q(`SELECT id FROM "KitchenTicket" WHERE "orderId" = $1`, [first]);
      for (const status of ["ACCEPTED", "PREPARING", "READY"]) {
        const r = await send(kdsPATCH, "/api/kds", { ticketId: ticket.id, status });
        assert.equal(r.status, 200, await r.text());
      }
      assert.equal(await stock(), 9);
    });
    await check("an unpaid order cannot be marked settled", async () => {
      for (const status of ["BILLED", "PAID", "COMPLETED", "CLOSED"]) {
        assert.equal((await send(ordersPATCH, "/api/orders", { orderId: first, status })).status, 409, status);
      }
    });
    await check("taking its payment settles that order: one sale, an invoice, stock used once", async () => {
      const [{ total }] = await q(`SELECT "totalPaise" AS total FROM "Order" WHERE id = $1`, [first]);
      const [{ c: before }] = await q(`SELECT COUNT(*)::int c FROM "Order"`);
      const r = await offline({ orderId: first, payments: [{ method: "CASH", amountPaise: 10000 }, { method: "UPI", amountPaise: total - 10000 }] });
      const j = await r.json();
      assert.deepEqual([r.status, j.isPaid, j.amountRecorded, j.method], [200, true, total, "SPLIT"]);
      assert.ok(j.invoiceNumber && j.publicToken);
      assert.equal((await q(`SELECT COUNT(*)::int c FROM "Order"`))[0].c, before);
      assert.equal((await q(`SELECT COUNT(*)::int c FROM "Payment" WHERE "orderId" = $1`, [first]))[0].c, 2);
      assert.equal(await stock(), 9);
    });
    await check("the table stays with its other unpaid order, then becomes free", async () => {
      const t = await table();
      assert.deepEqual([t.status, t.currentOrderId], ["OCCUPIED", second]);
      assert.equal((await offline({ orderId: second, method: "CARD" })).status, 200);
      assert.equal(await stock(), 8);
      const free = await table();
      assert.deepEqual([free.status, free.currentOrderId], ["AVAILABLE", null]);
    });
    await check("a new bill paid at the POS does not hide a guest's unpaid order", async () => {
      const guest = await guestOrder("money_qr_3");
      const r = await post(ordersPOST, "/api/orders", {
        outletId: "outlet_a1", type: "DINE_IN", tableId: "tbl_m", paymentMethod: "CASH",
        items: [{ menuItemId: "item_a1", name: "Paneer Tikka", quantity: 1, unitPricePaise: 25000 }],
      });
      assert.equal(r.status, 200, await r.text());
      assert.equal((await table()).currentOrderId, guest);
    });
    await check("cancelling before cooking puts the stock back", async () => {
      const before = await stock();
      const id = await guestOrder("money_qr_4");
      assert.equal((await send(ordersPATCH, "/api/orders", { orderId: id, status: "ACCEPTED" })).status, 200);
      assert.equal(await stock(), before - 1);
      assert.equal((await send(ordersPATCH, "/api/orders", { orderId: id, status: "CANCELLED" })).status, 200);
      assert.equal(await stock(), before);
    });
    await check("loyalty points can be spent once", async () => {
      await q(`INSERT INTO "Customer" ("id","tenantId","name","phone","loyaltyPoints") VALUES ('cust_m','tenant_a','Loyal','+919800000001',50)`);
      const sale = () =>
        post(ordersPOST, "/api/orders", {
          outletId: "outlet_a1", type: "TAKEAWAY", paymentMethod: "CASH", customerPhone: "+919800000001",
          discountPaise: 5000, loyaltyPointsRedeemed: 50,
          items: [{ menuItemId: "item_a1", name: "Paneer Tikka", quantity: 1, unitPricePaise: 25000 }],
        });
      const ok = await sale();
      assert.equal(ok.status, 200, await ok.text());
      assert.equal((await sale()).status, 409);
    });
    await check("cancelling or refunding a bill takes it off the customer's spend, visits and points", async () => {
      const customer = async () =>
        (await q(`SELECT "totalSpentPaise" s, "visitCount" v, "loyaltyPoints" p FROM "Customer" WHERE phone = '+919800000077'`))[0];
      const sale = async () => {
        const r = await post(ordersPOST, "/api/orders", {
          outletId: "outlet_a1", type: "TAKEAWAY", paymentMethod: "CASH", customerPhone: "+919800000077",
          items: [{ menuItemId: "item_a1", name: "Paneer Tikka", quantity: 1, unitPricePaise: 25000 }],
        });
        const body = await r.json();
        assert.equal(r.status, 200, JSON.stringify(body));
        return body.orderId as string;
      };
      const kept = await sale();
      const one = await customer();
      assert.ok(one.s > 0 && one.v === 1 && one.p > 0);
      const cancelled = await sale();
      assert.equal((await customer()).v, 2);
      assert.equal((await send(ordersPATCH, "/api/orders", { orderId: cancelled, status: "CANCELLED" })).status, 200);
      assert.deepEqual(await customer(), one);

      const [payment] = await q(`SELECT id, "amountPaise" a FROM "Payment" WHERE "orderId" = '${kept}'`);
      const { POST: refundPOST } = await import("../src/app/api/payments/refund/route");
      assert.equal((await post(refundPOST, "/api/payments/refund", { paymentId: payment.id, amountPaise: 1000 })).status, 200);
      assert.deepEqual(await customer(), { ...one, s: one.s - 1000 });
      assert.equal((await post(refundPOST, "/api/payments/refund", { paymentId: payment.id, amountPaise: payment.a - 1000 })).status, 200);
      assert.deepEqual(await customer(), { s: 0, v: 0, p: 0 });
    });
    await check("a part-paid bill cannot be paid in full online", async () => {
      const id = await guestOrder("money_part_paid");
      await q(`INSERT INTO "Payment" ("id","orderId","tenantId","outletId","method","amountPaise","status") VALUES ('pay_part','${id}','tenant_a','outlet_a1','CASH',1000,'COMPLETED')`);
      const r = await post(createIntentPOST, "/api/payments/create-intent", { orderId: id });
      assert.equal(r.status, 409);
      assert.match((await r.json()).error, /already paid/);
      assert.equal((await post(phonepeInitiatePOST, "/api/payments/phonepe/initiate", { orderId: id })).status, 409);
    });
    await check("online money that arrives after the bill was settled in cash is recorded once", async () => {
      const id = await guestOrder("money_late_online");
      gatewayMockState.nextRzpOrderId = "order_late";
      assert.equal((await post(createIntentPOST, "/api/payments/create-intent", { orderId: id })).status, 200);
      const [{ t }] = await q(`UPDATE "Order" SET "isPaid" = true, status = 'BILLED' WHERE id = '${id}' RETURNING "totalPaise" t`);
      await q(`INSERT INTO "Payment" ("id","orderId","tenantId","outletId","method","amountPaise","status") VALUES ('pay_late_cash','${id}','tenant_a','outlet_a1','CASH',${t},'COMPLETED')`);
      const entity = { id: "pay_late", order_id: "order_late", amount: t, currency: "INR", status: "captured" };
      for (const evt of ["evt_late_1", "evt_late_2"]) {
        const r = await webhook({ event: "payment.captured", payload: { payment: { entity } } }, evt);
        assert.equal(r.status, 200, await r.text());
      }
      const rows = await q(`SELECT method FROM "Payment" WHERE "orderId" = '${id}' ORDER BY method`);
      assert.deepEqual(rows.map((r: any) => r.method), ["CASH", "RAZORPAY_ONLINE"]);
    });
    await check("order totals cover every order, not only the listed ones", async () => {
      const { GET: ordersGET } = await import("../src/app/api/orders/route");
      const r = await ordersGET(new NextRequest("http://localhost/api/orders?limit=1&summary=1"));
      assert.equal((await r.json()).length, 1);
      const counted = JSON.parse(r.headers.get("X-Order-Summary")!).reduce((n: number, g: any) => n + g.count, 0);
      const [{ c }] = await q(`SELECT COUNT(*)::int c FROM "Order" WHERE "tenantId" = 'tenant_a'`);
      assert.equal(counted, c);
    });
    await check("staff without the discount permission cannot give one", async () => {
      await q(`INSERT INTO "User" ("id","clerkId","email","name","role","isPlatformAdmin","updatedAt") VALUES ('user_wait_a','clk_wait_a','wait@alpha.test','Waiter A','WAITER',false,(NOW() AT TIME ZONE 'UTC'))`);
      await q(`INSERT INTO "Membership" ("id","userId","tenantId","outletId","role","status","permissionsJson","updatedAt") VALUES ('mem_wait_a','user_wait_a','tenant_a','outlet_a1','WAITER','ACTIVE','[]',(NOW() AT TIME ZONE 'UTC'))`);
      userDirectory.clk_wait_a = { email: "wait@alpha.test", name: "Waiter A" };
      clerkToUser.clk_wait_a = { userId: "user_wait_a", email: "wait@alpha.test", name: "Waiter A" };
      setAuth("clk_wait_a", "org_a");
      const sale = (discountPaise: number) =>
        post(ordersPOST, "/api/orders", {
          outletId: "outlet_a1", type: "TAKEAWAY", paymentMethod: "CASH", discountPaise,
          items: [{ menuItemId: "item_a1", name: "Paneer Tikka", quantity: 1, unitPricePaise: 25000 }],
        });
      assert.equal((await sale(20000)).status, 403);
      const full = await sale(0);
      assert.equal(full.status, 200, await full.text());
    });

    // Closing the day, tax and stock files, and attendance
    const { POST: dayEndPOST } = await import("../src/app/api/day-end/route");
    const { GET: financeGET } = await import("../src/app/api/finance/route");
    const { GET: exportGET } = await import("../src/app/api/reports/export/route");
    const { POST: clockInPOST } = await import("../src/app/api/staff/attendance/route");
    setAuth("clk_owner_a", "org_a");
    const get = (handler: (r: NextRequest) => Promise<Response>, url: string) => handler(new NextRequest(`http://localhost${url}`));
    await check("the day closes when every bill is paid, and stays open while one is not", async () => {
      await q(`UPDATE "Order" SET status = 'CANCELLED' WHERE "tenantId" = 'tenant_a' AND "isPaid" = false`);
      const [{ c }] = await q(`SELECT COUNT(*)::int c FROM "Order" WHERE "tenantId" = 'tenant_a' AND "outletId" = 'outlet_a1' AND status = 'BILLED' AND "isPaid"`);
      assert.ok(c > 0, "needs a paid bill");
      await q(`UPDATE "Order" SET status = 'BILLED' WHERE "tenantId" = 'tenant_a' AND "isPaid" AND status <> 'CANCELLED'`);
      const ok = await post(dayEndPOST, "/api/day-end", { outletId: "outlet_a1" });
      assert.equal(ok.status, 200, await ok.text());
      await guestOrder("money_qr_open");
      assert.equal((await post(dayEndPOST, "/api/day-end", { outletId: "outlet_a1" })).status, 409);
    });
    await check("a fully refunded bill leaves sales once, not twice", async () => {
      const net = async () => {
        const z = (await (await post(dayEndPOST, "/api/day-end", { outletId: "outlet_a1", forceCloseWithOpenOrders: true })).json()).zReport;
        const f = await (await get(financeGET, "/api/finance?outletId=outlet_a1")).json();
        return [z.netSalesPaise as number, JSON.stringify(f).match(/"netSalesPaise":(\d+)/)![1]].map(Number);
      };
      const sale = await post(ordersPOST, "/api/orders", {
        outletId: "outlet_a1", type: "TAKEAWAY", paymentMethod: "CASH",
        items: [{ menuItemId: "item_a1", name: "Paneer Tikka", quantity: 1, unitPricePaise: 25000 }],
      });
      assert.equal(sale.status, 200);
      const saleJson = await sale.json();
      const [o] = await q(`SELECT o.id, o."totalPaise" AS total, p.id AS pay FROM "Order" o JOIN "Payment" p ON p."orderId" = o.id WHERE o."orderNumber" = $1`, [saleJson.orderNumber]);
      const before = await net();
      const { POST: refundPOST } = await import("../src/app/api/payments/refund/route");
      const r = await post(refundPOST, "/api/payments/refund", { paymentId: o.pay, reason: "test" });
      assert.equal(r.status, 200, await r.text());
      assert.deepEqual(await net(), before.map((n) => n - o.total));
    });
    const { GET: outletsGET } = await import("../src/app/api/outlets/route");
    const takings = async () => (await (await get(paymentsGET, "/api/payments")).json()).metrics;
    await check("a refund lowers net revenue by exactly the refund, in part and then in full", async () => {
      const { POST: refundPOST } = await import("../src/app/api/payments/refund/route");
      const sale = await post(ordersPOST, "/api/orders", {
        outletId: "outlet_a1", type: "TAKEAWAY", paymentMethod: "CASH",
        items: [{ menuItemId: "item_a1", name: "Paneer Tikka", quantity: 1, unitPricePaise: 25000 }],
      });
      assert.equal(sale.status, 200);
      const [p] = await q(`SELECT p.id, p."amountPaise" AS paid FROM "Payment" p JOIN "Order" o ON o.id = p."orderId" WHERE o."orderNumber" = $1`, [(await sale.json()).orderNumber]);
      const before = await takings();
      const expectAfter = async (refunded: number, count: number) => {
        const m = await takings();
        assert.equal(m.totalSalesPaise, before.totalSalesPaise);
        assert.equal(m.netSalesPaise, before.netSalesPaise - refunded);
        assert.equal(m.cashPaise, before.cashPaise - refunded);
        assert.equal(m.totalRefundsPaise, before.totalRefundsPaise + refunded);
        assert.equal(m.totalSuccessfulCount, count);
        assert.equal(m.onlineGatewayPaise + m.cashPaise + m.cardTerminalPaise + m.upiManualPaise + m.otherPaise, m.netSalesPaise);
      };
      assert.equal((await post(refundPOST, "/api/payments/refund", { paymentId: p.id, amountPaise: 5000 })).status, 200);
      await expectAfter(5000, before.totalSuccessfulCount);
      assert.equal((await post(refundPOST, "/api/payments/refund", { paymentId: p.id })).status, 200);
      await expectAfter(p.paid, before.totalSuccessfulCount - 1);
    });
    await check("delivery app money is named, so the payment types add up to net revenue", async () => {
      const before = await takings();
      await q(`INSERT INTO "Payment" (id, "orderId", "tenantId", "outletId", method, "amountPaise", status)
        SELECT 'pay_swiggy', "orderId", "tenantId", "outletId", 'SWIGGY_PAY', 199000, 'COMPLETED' FROM "Payment" WHERE "tenantId" = 'tenant_a' AND "outletId" = 'outlet_a1' LIMIT 1`);
      const m = await takings();
      assert.equal(m.netSalesPaise, before.netSalesPaise + 199000);
      assert.equal(m.otherPaise, before.otherPaise + 199000);
      assert.equal(m.onlineGatewayPaise + m.cashPaise + m.cardTerminalPaise + m.upiManualPaise + m.otherPaise, m.netSalesPaise);
      await q(`DELETE FROM "Payment" WHERE id = 'pay_swiggy'`);
    });
    await check("only people who may see reports get the takings", async () => {
      const outletSales = async () => {
        const j = await (await get(outletsGET, "/api/outlets")).json();
        assert.ok(j.outlets.length > 0);
        return [j.analytics.totalRevenuePaise, ...j.outlets.map((o: { revenuePaise: number }) => o.revenuePaise)];
      };
      assert.ok((await outletSales())[0] > 0);
      const role = (r: string, extra: string[] = []) =>
        q(`UPDATE "Membership" SET role = $1, "permissionsJson" = $2 WHERE id = 'mem_wait_a'`, [r, JSON.stringify(extra)]);
      setAuth("clk_wait_a", "org_a");
      try {
        for (const r of ["CASHIER", "WAITER"]) {
          await role(r);
          assert.equal((await get(paymentsGET, "/api/payments")).status, 403, r);
          assert.ok((await outletSales()).every((n) => n === 0), r);
        }
        // May refund, so must find the payment, but still sees no totals
        await role("CASHIER", ["pos.refund"]);
        const list = await (await get(paymentsGET, "/api/payments")).json();
        assert.ok(list.payments.length > 0);
        assert.equal(list.metrics, null);
        await role("MANAGER");
        assert.ok((await takings()).netSalesPaise > 0);
        assert.ok((await outletSales())[0] > 0);
      } finally {
        await role("WAITER");
        setAuth("clk_owner_a", "org_a");
      }
    });
    await check("outlet sales keep a bill at every kitchen stage and drop it only when cancelled", async () => {
      const sales = async () => {
        const a = (await (await get(outletsGET, "/api/outlets")).json()).analytics;
        return [a.totalRevenuePaise, a.totalOrders];
      };
      const [o] = await q(`SELECT id, status, "totalPaise" AS total FROM "Order" WHERE "outletId" = 'outlet_a1' AND "isPaid" AND status = 'BILLED' AND "totalPaise" > 0 LIMIT 1`);
      const [sum, count] = await sales();
      const setStatus = (s: string) => q(`UPDATE "Order" SET status = $1 WHERE id = $2`, [s, o.id]);
      try {
        for (const s of ["PLACED", "ACCEPTED", "IN_PROGRESS", "PREPARING", "READY", "SERVED", "COMPLETED"]) {
          await setStatus(s);
          assert.deepEqual(await sales(), [sum, count], s);
        }
        await setStatus("CANCELLED");
        assert.deepEqual(await sales(), [sum - o.total, count - 1]);
      } finally {
        await setStatus(o.status);
      }
    });
    await check("the tax file shows the rate charged; the stock file lists every item", async () => {
      const gst = await (await get(exportGET, "/api/reports/export?type=gst_tax&outletId=outlet_a1")).text();
      const [row] = await q(`SELECT ROUND(100.0 * SUM("taxPaise") / SUM("subtotalPaise" - "discountPaise"), 1)::text AS rate FROM "Order" WHERE "outletId" = 'outlet_a1' AND status <> 'CANCELLED'`);
      assert.ok(gst.includes(`${row.rate}%`), `${row.rate} not in ${gst.replace(/\n/g, " | ").slice(-300)}`);
      assert.ok(!gst.includes("2.5%"));
      await q(`UPDATE "InventoryItem" SET "currentStock" = 100, "lowStockThreshold" = 5 WHERE id = 'inv_paneer'`);
      const stockFile = await (await get(exportGET, "/api/reports/export?type=inventory_valuation")).text();
      assert.match(stockFile, /"Paneer".*"IN_STOCK"/);
    });
    await check("two people clocking in at once are both recorded, on the restaurant's clock", async () => {
      const members = (await q(`SELECT id FROM "Membership" WHERE "tenantId" = 'tenant_a' AND status = 'ACTIVE' ORDER BY id LIMIT 2`)).map((x: any) => x.id);
      assert.equal(members.length, 2);
      const ist = new Date(Date.now() + 330 * 60_000);
      const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
      const at = (m: number) => { const x = Math.max(0, Math.min(1439, m)); return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };
      const res = await Promise.all(
        [at(minutes - 60), at(minutes + 5)].map((scheduledStartTime, i) =>
          post(clockInPOST, "/api/staff/attendance", { outletId: "outlet_a1", membershipId: members[i], employeeName: `S${i}`, scheduledStartTime })
        )
      );
      const records = await Promise.all(res.map(async (r) => { assert.equal(r.status, 200); return (await r.json()).record; }));
      assert.equal(records[1].status, "PRESENT");
      if (minutes > 80) assert.equal(records[0].status, "LATE");
      assert.equal(records[0].date, ist.toISOString().slice(0, 10));
      const [cfg] = await q(`SELECT "configJson" AS j FROM "IntegrationConfig" WHERE "tenantId" = 'tenant_a' AND provider ILIKE '%attendance%'`);
      assert.equal(JSON.parse(cfg.j).length, 2);
    });
    await check("the owner can correct the GST rate; bills use it and old bills keep theirs", async () => {
      const { GET: taxGET, POST: taxPOST } = await import("../src/app/api/tax/route");
      const bill = async () => {
        const r = await post(ordersPOST, "/api/orders", {
          outletId: "outlet_a1", type: "TAKEAWAY", paymentMethod: "CASH",
          items: [{ menuItemId: "item_a1", name: "Paneer Tikka", quantity: 1, unitPricePaise: 25000 }],
        });
        assert.equal(r.status, 200);
        const { orderNumber } = await r.json();
        const [o] = await q(`SELECT "subtotalPaise" AS sub, "taxPaise" AS tax FROM "Order" WHERE "orderNumber" = $1`, [orderNumber]);
        return { orderNumber, pct: Math.round((1000 * o.tax) / o.sub) / 10 };
      };
      const old = await bill();
      const shown = (await (await get(taxGET, "/api/tax")).json()).totalRateBps;
      assert.equal(shown / 100, old.pct);
      for (const bad of ["", -5, 41, "abc", null]) {
        assert.equal((await post(taxPOST, "/api/tax", { gstPct: bad })).status, 400, String(bad));
      }
      assert.equal((await post(taxPOST, "/api/tax", { name: "CGST", rateBps: -900 })).status, 400);
      assert.equal((await post(taxPOST, "/api/tax", { gstPct: "12" })).status, 200);
      assert.equal((await bill()).pct, 12);
      const [o] = await q(`SELECT "taxPaise" AS tax, "subtotalPaise" AS sub FROM "Order" WHERE "orderNumber" = $1`, [old.orderNumber]);
      assert.equal(Math.round((1000 * o.tax) / o.sub) / 10, old.pct);
      const [other] = await q(`SELECT COUNT(*)::int c FROM "AuditLog" WHERE action = 'TAX_RATE_UPDATED' AND "tenantId" <> 'tenant_a'`);
      assert.equal(other.c, 0);
      setAuth("clk_wait_a", "org_a");
      assert.equal((await post(taxPOST, "/api/tax", { gstPct: 0 })).status, 403);
      setAuth("clk_owner_a", "org_a");
    });
    // Bills for guests who pay online: the guest is not signed in, so nothing may depend on a member of staff
    const { POST: whatsappRetryPOST } = await import("../src/app/api/whatsapp/retry/route");
    const { POST: printRetryPOST } = await import("../src/app/api/print-jobs/retry/route");
    process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN = "test-token";
    process.env.PLATFORM_WHATSAPP_PHONE_NUMBER_ID = "test-number";
    await q(`INSERT INTO "OutletWhatsAppConfig" ("id","tenantId","outletId","enabled","status","connectionMode","updatedAt")
      VALUES ('wa_cfg_a1','tenant_a','outlet_a1',true,'CONNECTED','PLATFORM_GATEWAY',NOW())`);
    await q(`INSERT INTO "PrinterDevice" ("id","tenantId","outletId","name","type","status","isDefaultBilling","autoPrintEnabled","updatedAt")
      VALUES ('prn_bill','tenant_a','outlet_a1','Counter','USB_THERMAL','CONNECTED',true,true,NOW())`);
    let guestNo = 0;
    const qrGuestOrder = async (extra: Record<string, unknown> = {}) => {
      setAuth(null, null);
      const tok = `tok_guest_${++guestNo}`;
      await q(`INSERT INTO "Table" ("id","tenantId","outletId","number","area","capacity","qrToken","qrOrderingEnabled","status","orderTotalPaise")
        VALUES ($1,'tenant_a','outlet_a1',$2,'Main',4,$3,true,'AVAILABLE',0)`, [`tbl_guest_${guestNo}`, `G${guestNo}`, tok]);
      const r = await qrPOST(
        new NextRequest(`http://localhost/api/qr/${tok}`, {
          method: "POST",
          body: JSON.stringify({ items: [{ menuItemId: "item_a1", quantity: 1 }], idempotencyKey: `guest_${guestNo}`, ...extra }),
        }),
        { params: Promise.resolve({ token: tok }) }
      );
      assert.equal(r.status, 200);
      return { tok, orderId: (await r.json()).orderId as string };
    };
    const payByPhonePe = async (o: { tok: string; orderId: string }, billPhone?: string) => {
      const start = await post(phonepeInitiatePOST, "/api/payments/phonepe/initiate", { orderId: o.orderId, token: o.tok, billPhone });
      assert.equal(start.status, 200);
      const txn = (await start.json()).merchantTransactionId as string;
      const [{ total }] = await q(`SELECT "totalPaise" AS total FROM "Order" WHERE id = $1`, [o.orderId]);
      gatewayMockState.phonepeStatusByTxn.set(txn, {
        success: true,
        code: "PAYMENT_SUCCESS",
        data: { amount: total, transactionId: `PP_${o.orderId}` },
      });
      const r = await phonepeStatusGET(
        new NextRequest(`http://localhost/api/payments/phonepe/status?orderId=${o.orderId}&txnId=${txn}&token=${o.tok}`)
      );
      assert.equal(r.status, 200);
      assert.equal((await r.json()).isPaid, true);
    };
    const billsOf = async (orderId: string) => {
      const [r] = await q(`SELECT
        (SELECT COUNT(*)::int FROM "InvoiceRecord" WHERE "orderId" = $1) AS invoices,
        (SELECT COUNT(*)::int FROM "PrintJob" WHERE "orderId" = $1 AND "jobType" = 'BILL') AS prints,
        (SELECT string_agg("recipientPhone" || ' ' || status, ',') FROM "WhatsAppMessageQueue" WHERE "orderId" = $1) AS messages`, [orderId]);
      return [r.invoices, r.prints, r.messages];
    };

    const usePhonePeOnA = async (enabled: boolean) => {
      if (enabled) {
        await q(
          `UPDATE "TenantPaymentGatewayConfig" SET provider = 'PHONEPE', "keyId" = $1, "keySecretEncrypted" = $2, "webhookSecretEncrypted" = $3 WHERE "tenantId" = 'tenant_a'`,
          [PHONEPE_MID, encPhonePeSalt, encPhonePeIdx]
        );
      } else {
        await q(
          `UPDATE "TenantPaymentGatewayConfig" SET provider = 'RAZORPAY', "keyId" = $1, "keySecretEncrypted" = $2, "webhookSecretEncrypted" = NULL WHERE "tenantId" = 'tenant_a'`,
          [RZP_KEY_ID, encRzpSecret]
        );
      }
    };

    await usePhonePeOnA(true);
    await check("a guest who types a number while paying gets one bill: invoice, print and WhatsApp", async () => {
      const o = await qrGuestOrder();
      metaSends.length = 0;
      await payByPhonePe(o, "98765 11111");
      assert.deepEqual(await billsOf(o.orderId), [1, 1, "919876511111 SENT"]);
      assert.deepEqual(metaSends, [{ to: "919876511111", template: "order_invoice_utility" }]);
      const [{ content }] = await q(`SELECT "contentJson" AS content FROM "PrintJob" WHERE "orderId" = $1 AND "jobType" = 'BILL'`, [o.orderId]);
      const lines = JSON.parse(content).textLines.join("\n");
      for (const part of ["Alpha Main", "G1", "CGST"]) assert.ok(lines.includes(part), `printed bill lacks ${part}`);
      const { generateAndPersistInvoicePdf } = await import("../src/lib/invoice-storage");
      const pdf = await generateAndPersistInvoicePdf(o.orderId, "http://localhost", {
        rlsContext: { tenantId: "tenant_a", outletId: "outlet_a1", accessMode: "cron_system" },
      });
      assert.equal(pdf?.pdfBuffer.subarray(0, 4).toString(), "%PDF");
    });

    await check("a wrong number is refused before paying and changes nothing", async () => {
      const o = await qrGuestOrder({ customerPhone: "9876522222", whatsappConsent: true });
      const r = await post(phonepeInitiatePOST, "/api/payments/phonepe/initiate", { orderId: o.orderId, token: o.tok, billPhone: "12345" });
      assert.equal(r.status, 400);
      const [row] = await q(`SELECT "customerPhone" AS phone, "whatsappConsent" AS ok FROM "Order" WHERE id = $1`, [o.orderId]);
      assert.deepEqual([row.phone, row.ok], ["9876522222", true]);
      metaSends.length = 0;
      await payByPhonePe(o);
      assert.deepEqual(metaSends.map((m) => m.to), ["919876522222"]);
    });

    await check("a guest who unticked the box gets a printed bill and no message", async () => {
      const o = await qrGuestOrder({ customerPhone: "9876533333", whatsappConsent: false });
      metaSends.length = 0;
      await payByPhonePe(o);
      const [invoices, prints, messages] = await billsOf(o.orderId);
      assert.deepEqual([invoices, prints, metaSends.length], [1, 1, 0]);
      assert.ok(!String(messages).includes("SENT"), String(messages));
    });

    await usePhonePeOnA(false);
    await check("a Razorpay payment reported only by the webhook still sends the bill, once", async () => {
      const o = await qrGuestOrder({ customerPhone: "9876544444", whatsappConsent: true });
      const [{ total }] = await q(`SELECT "totalPaise" AS total FROM "Order" WHERE id = $1`, [o.orderId]);
      process.env.RAZORPAY_WEBHOOK_SECRET ||= "whsec_bill_test";
      const body = JSON.stringify({
        event: "payment.captured",
        payload: { payment: { entity: { id: "pay_guest_wh", order_id: "order_guest_wh", amount: total, currency: "INR", notes: { orderId: o.orderId, tenantId: "tenant_a" } } } },
      });
      const signature = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET!).update(body).digest("hex");
      metaSends.length = 0;
      for (let i = 0; i < 2; i++) {
        const r = await razorpayWebhookPOST(
          new NextRequest("http://localhost/api/webhooks/razorpay", { method: "POST", headers: { "x-razorpay-signature": signature }, body })
        );
        assert.equal(r.status, 200, await r.text());
      }
      assert.deepEqual(await billsOf(o.orderId), [1, 1, "919876544444 SENT"]);
      assert.equal(metaSends.length, 1);
    });

    await check("the background job reads and changes nothing of another restaurant", async () => {
      const { withRlsTransaction } = await import("../src/lib/rls-context");
      const ctx = { tenantId: "tenant_a", accessMode: "cron_system" as const };
      const seen = await withRlsTransaction(ctx, async (tx) => [
        ...(await tx.outlet.findMany({ select: { tenantId: true } })),
        ...(await tx.table.findMany({ select: { tenantId: true } })),
        ...(await tx.taxConfig.findMany({ select: { tenantId: true } })),
      ]);
      assert.deepEqual([...new Set(seen.map((r) => r.tenantId))], ["tenant_a"]);
      const changed = await withRlsTransaction(ctx, (tx) => tx.outlet.updateMany({ data: { city: "X" } }));
      assert.equal(changed.count, 0);
    });

    await usePhonePeOnA(true);
    await check("staff can resend a failed WhatsApp bill and a failed print", async () => {
      const o = await qrGuestOrder({ customerPhone: "9876555555", whatsappConsent: true });
      await payByPhonePe(o);
      await q(`UPDATE "WhatsAppMessageQueue" SET status = 'FAILED', "nextRetryAt" = NULL WHERE "orderId" = $1`, [o.orderId]);
      await q(`UPDATE "PrintJob" SET status = 'FAILED' WHERE "orderId" = $1`, [o.orderId]);
      const [{ id: queueId }] = await q(`SELECT id FROM "WhatsAppMessageQueue" WHERE "orderId" = $1`, [o.orderId]);
      setAuth("clk_owner_a", "org_a");
      metaSends.length = 0;
      const w = await post(whatsappRetryPOST, "/api/whatsapp/retry", { queueId });
      assert.equal(w.status, 200, await w.text());
      assert.equal(metaSends.length, 1);
      const p = await post(printRetryPOST, "/api/print-jobs/retry", { orderId: o.orderId });
      const pj = await p.json();
      assert.equal(p.status, 200);
      assert.ok(!pj.error, pj.error);
      const [job] = await q(`SELECT status FROM "PrintJob" WHERE "orderId" = $1 AND "jobType" = 'BILL'`, [o.orderId]);
      assert.notEqual(job.status, "FAILED");
    });

    console.log(`MONEY_RULES ${moneyChecks - failures.length}/${moneyChecks} passed`);
    assert.deepEqual(failures, [], "money rules failed");

    assert.equal(unexpectedErrors.length, 0, `Unexpected errors: ${unexpectedErrors.join("\n")}`);
    console.log(
      "PAYMENTS_CHECKOUT_QR_RLS_INTEGRATION_PASSED",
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
  console.error("PAYMENTS_CHECKOUT_QR_RLS_INTEGRATION_FAILED:", err);
  process.exit(1);
});
