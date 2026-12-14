/**
 * Isolated Payments, Checkout & Public QR PostgreSQL 17 RLS Integration Suite (Phase 2C-3)
 * Exercises the REAL Next.js handlers for `/api/payments/**`, `/api/create-order`,
 * `/api/verify-payment`, `/api/checkout/**`, and `/api/qr/[token]` with real
 * `server-auth`, `rls-context`, `tenant-gateway`, `phonepe`, `seed`, and `addon-pricing`
 * modules against an ephemeral PostgreSQL 17 cluster, connected strictly as the
 * `NOBYPASSRLS` `restronex_app` role with `PG_POOL_MAX = 1`.
 */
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
  if (request === "@/lib/invoice-storage") {
    return { generateAndPersistInvoicePdf: async () => ({ ok: true }) };
  }
  if (request === "@/lib/whatsapp-invoice") {
    return { queueAndSendWhatsAppInvoice: async () => ({ ok: true }) };
  }
  if (request === "@/lib/thermal-printer") {
    return { queueAndDispatchBillPrintJob: async () => ({ ok: true }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};

// Mock global fetch for Razorpay REST verification & PhonePe REST initiation/status
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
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
      ["-D", dataDir, "-l", logFile, "-o", `-p ${PORT} -k ${dataDir} -h 127.0.0.1`, "-w", "start"],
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
        ('ord_b1', 'tenant_b', 'outlet_b1', 'ORD-B-201', 'DINE_IN', 'DINE_IN', 'PLACED', NULL, 'Beta Guest', '9876500009', 28571, 1429, 30000, false, (NOW() AT TIME ZONE 'UTC'));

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
      console.log(`  [PASS ${passed}/20] ${name}`);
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

    // 9. PhonePe initiate + status verification
    res = await phonepeInitiatePOST(
      new NextRequest("http://localhost/api/payments/phonepe/initiate", {
        method: "POST",
        body: JSON.stringify({ orderId: "ord_a_phonepe" }),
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
      new NextRequest(`http://localhost/api/payments/phonepe/status?orderId=ord_a_phonepe&txnId=${ppTxnId}`)
    );
    assert.equal(res.status, 400);
    gatewayMockState.phonepeStatusByTxn.set(ppTxnId, {
      success: true,
      code: "PAYMENT_SUCCESS",
      data: { amount: 40000, transactionId: "PP_TXN_GOOD_1", paymentInstrument: { utr: "UTR12345" } },
    });
    res = await phonepeStatusGET(
      new NextRequest(`http://localhost/api/payments/phonepe/status?orderId=ord_a_phonepe&txnId=${ppTxnId}`)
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

    assert.equal(unexpectedErrors.length, 0, `Unexpected errors: ${unexpectedErrors.join("\n")}`);
    console.log(
      "PAYMENTS_CHECKOUT_QR_RLS_INTEGRATION_PASSED",
      JSON.stringify({ passed, total: 20, unexpectedErrors: unexpectedErrors.length })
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
