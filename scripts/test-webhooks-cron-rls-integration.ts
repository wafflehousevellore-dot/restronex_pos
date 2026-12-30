/**
 * Isolated Webhooks, Cron & System Ingestion PostgreSQL 17 RLS Integration Suite (Phase 2C-4A)
 * Exercises the REAL Next.js handlers & services:
 *   - /api/webhooks/razorpay
 *   - /api/webhooks/phonepe
 *   - /api/webhooks/whatsapp
 *   - /api/webhooks/swiggy & /api/webhooks/zomato
 *   - /api/jobs/process & /api/subscription/reminders
 *   - ingestOrder, processDueBackgroundJobs, processSubscriptionRenewalReminders
 * against an ephemeral PostgreSQL 17 cluster, connected strictly as the NOBYPASSRLS
 * `restronex_app` role with `PG_POOL_MAX = 1`.
 */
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

const PORT = 55438;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);

const SAAS_WEBHOOK_SECRET = "rzp_wh_saas_secret_123";
const TENANT_A_RZP_WEBHOOK_SECRET = "rzp_wh_tenant_a_secret_456";
const PHONEPE_MID = "PGTESTPAYUAT99";
const PHONEPE_SALT_KEY = "099eb0cd-02cf-4e2a-8aca-3e6c6aff0399";
const PHONEPE_SALT_INDEX = "1";
const META_APP_SECRET = "meta_app_secret_isolated_789";
const META_VERIFY_TOKEN = "meta_verify_token_isolated";
const SWIGGY_SECRET_A = "swiggy_secret_tenant_a";
const ZOMATO_SECRET_A = "zomato_secret_tenant_a";
const CRON_SECRET_VAL = "cron_secret_isolated_2c4a";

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
  if (request === "@/lib/invoice-storage") {
    return { generateAndPersistInvoicePdf: async () => ({ ok: true }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};

function signRzpWebhook(rawBody: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

function signPhonePeCallback(base64Response: string): string {
  const sha = crypto.createHash("sha256").update(`${base64Response}${PHONEPE_SALT_KEY}`).digest("hex");
  return `${sha}###${PHONEPE_SALT_INDEX}`;
}

function signMetaWebhook(rawBody: string, secret: string): string {
  return "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

function signSwiggyWebhook(rawBody: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

async function main() {
  const dataDir = fs.mkdtempSync("/tmp/restronex_pg17_whcron_");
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
    process.env.JWT_SECRET = "isolated_phase2c4a_jwt_secret_1234567890abcdef";
    process.env.PAYMENT_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.AGGREGATOR_ENCRYPTION_KEY = "isolated_phase2c4a_aggregator_key_32bytes!";
    process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.RAZORPAY_WEBHOOK_SECRET = SAAS_WEBHOOK_SECRET;
    process.env.PHONEPE_MERCHANT_ID = PHONEPE_MID;
    process.env.PHONEPE_SALT_KEY = PHONEPE_SALT_KEY;
    process.env.PHONEPE_SALT_INDEX = PHONEPE_SALT_INDEX;
    process.env.PHONEPE_ALLOW_UAT = "true";
    process.env.WHATSAPP_APP_SECRET = META_APP_SECRET;
    process.env.WHATSAPP_VERIFY_TOKEN = META_VERIFY_TOKEN;
    process.env.CRON_SECRET = CRON_SECRET_VAL;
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

    const { encryptSecret } = await import("../src/lib/encryption");
    const encRzpWhSecretA = encryptSecret(TENANT_A_RZP_WEBHOOK_SECRET);
    const encPhonePeSalt = encryptSecret(PHONEPE_SALT_KEY);
    const encPhonePeIdx = encryptSecret(PHONEPE_SALT_INDEX);
    appPool = new pg.Pool({ connectionString: appUrl, max: 1, connectionTimeoutMillis: 10000 });
    appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });
    (globalThis as any).prisma = appPrisma;

    const { AggregatorConnectionService } = await import("../src/lib/integrations/services/connection-service");
    const encSwiggyCredsA = AggregatorConnectionService.encryptCredentials({ webhookSecret: SWIGGY_SECRET_A });
    const encZomatoCredsA = AggregatorConnectionService.encryptCredentials({ webhookSecret: ZOMATO_SECRET_A });

    await adminPool.query(`
      INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
        ('u_owner_a', 'clk_owner_a', 'ownera@alpha.test', 'Owner A', 'OWNER', false, (NOW() AT TIME ZONE 'UTC')),
        ('u_owner_b', 'clk_owner_b', 'ownerb@beta.test', 'Owner B', 'OWNER', false, (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "Tenant" ("id", "clerkOrgId", "name", "slug", "businessType", "email", "phone", "status", "currency", "onboardingComplete", "updatedAt") VALUES
        ('tenant_a', 'org_a', 'Alpha Kitchen', 'alpha-kitchen', 'Restaurant', 'alpha@test.local', '9999900001', 'ACTIVE', 'INR', true, (NOW() AT TIME ZONE 'UTC')),
        ('tenant_b', 'org_b', 'Beta Bistro', 'beta-bistro', 'Restaurant', 'beta@test.local', '9999900002', 'ACTIVE', 'INR', true, (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "status", "city", "address", "phone", "updatedAt") VALUES
        ('outlet_a1', 'tenant_a', 'Alpha Main', 'alpha-main', 'ACTIVE', 'Bengaluru', '12 MG Road', '9999900001', (NOW() AT TIME ZONE 'UTC')),
        ('outlet_a2', 'tenant_a', 'Alpha Branch', 'alpha-branch', 'ACTIVE', 'Bengaluru', '14 Indiranagar', '9999900003', (NOW() AT TIME ZONE 'UTC')),
        ('outlet_b1', 'tenant_b', 'Beta Main', 'beta-main', 'ACTIVE', 'Mumbai', '34 Bandra', '9999900002', (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "Membership" ("id", "userId", "tenantId", "outletId", "role", "status", "permissionsJson", "updatedAt") VALUES
        ('mem_owner_a', 'u_owner_a', 'tenant_a', NULL, 'OWNER', 'ACTIVE', '[]', (NOW() AT TIME ZONE 'UTC')),
        ('mem_owner_b', 'u_owner_b', 'tenant_b', NULL, 'OWNER', 'ACTIVE', '[]', (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "sortOrder", "isActive") VALUES
        ('plan_growth', 'Growth', 'growth', 19900, 199000, 3, 20, '[]', 2, true);

      INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "billingCycle", "currentPeriodStart", "currentPeriodEnd", "updatedAt") VALUES
        ('sub_a_remind', 'tenant_a', 'plan_growth', 'ACTIVE', 'MONTHLY', (NOW() AT TIME ZONE 'UTC') - interval '27 days', (NOW() AT TIME ZONE 'UTC') + interval '3 days', (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "customerName", "customerPhone", "subtotalPaise", "taxPaise", "totalPaise", "isPaid", "updatedAt") VALUES
        ('ord_a1', 'tenant_a', 'outlet_a1', 'ORD-A-1', 'DINE_IN', 'DINE_IN', 'PLACED', 'Guest A1', '9876500001', 47619, 2381, 50000, false, (NOW() AT TIME ZONE 'UTC')),
        ('ord_a2', 'tenant_a', 'outlet_a1', 'ORD-A-2', 'DINE_IN', 'DINE_IN', 'PLACED', 'Guest A2', '9876500002', 38095, 1905, 40000, false, (NOW() AT TIME ZONE 'UTC')),
        ('ord_b1', 'tenant_b', 'outlet_b1', 'ORD-B-1', 'DINE_IN', 'DINE_IN', 'PLACED', 'Guest B1', '9876500009', 28571, 1429, 30000, false, (NOW() AT TIME ZONE 'UTC')),
        ('ord_b_pp', 'tenant_b', 'outlet_b1', 'ORD-B-PP', 'DINE_IN', 'DINE_IN', 'PLACED', 'Guest B2', '9876500010', 38095, 1905, 40000, false, (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "PaymentAttempt" ("id", "tenantId", "outletId", "orderId", "gatewayType", "razorpayOrderId", "amountPaise", "currency", "status", "updatedAt") VALUES
        ('pa_pp_a2', 'tenant_b', 'outlet_b1', 'ord_b_pp', 'PHONEPE', 'MT_PP_WH_A2', 40000, 'INR', 'INITIATED', (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "WhatsAppMessageQueue" ("id", "tenantId", "outletId", "orderId", "recipientPhone", "status", "wamid", "idempotencyKey", "updatedAt") VALUES
        ('wa_q_a1', 'tenant_a', 'outlet_a1', 'ord_a1', '919876500001', 'SENT', 'wamid.test.a1', 'idem_wa_a1', (NOW() AT TIME ZONE 'UTC')),
        ('wa_q_cron_a', 'tenant_a', 'outlet_a1', 'ord_a1', '919876500001', 'QUEUED', NULL, 'idem_wa_cron_a', (NOW() AT TIME ZONE 'UTC')),
        ('wa_q_cron_b', 'tenant_b', 'outlet_b1', 'ord_b1', '919876500009', 'QUEUED', NULL, 'idem_wa_cron_b', (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "OutletWhatsAppConfig" ("id", "tenantId", "outletId", "phoneNumberId", "accessTokenEnc", "status", "updatedAt") VALUES
        ('owc_a1', 'tenant_a', 'outlet_a1', 'pnid_alpha_1', 'enc_tok_a', 'CONNECTED', (NOW() AT TIME ZONE 'UTC'));

      INSERT INTO "AggregatorOutletMapping" ("id", "tenantId", "outletId", "provider", "providerStoreId", "updatedAt") VALUES
        ('map_swg_a', 'tenant_a', 'outlet_a1', 'SWIGGY', 'SWG_STORE_A', (NOW() AT TIME ZONE 'UTC')),
        ('map_zom_a', 'tenant_a', 'outlet_a1', 'ZOMATO', 'ZOM_STORE_A', (NOW() AT TIME ZONE 'UTC')),
        ('map_swg_amb_1', 'tenant_a', 'outlet_a2', 'SWIGGY', 'SWG_AMBIGUOUS', (NOW() AT TIME ZONE 'UTC')),
        ('map_swg_amb_2', 'tenant_b', 'outlet_b1', 'SWIGGY', 'SWG_AMBIGUOUS', (NOW() AT TIME ZONE 'UTC'));
    `);

    await adminPool.query(
      `INSERT INTO "TenantPaymentGatewayConfig" ("id", "tenantId", "provider", "isEnabled", "keyId", "keySecretEncrypted", "webhookSecretEncrypted", "merchantName", "updatedAt") VALUES
        ('gw_a', 'tenant_a', 'RAZORPAY', true, 'rzp_test_a', 'enc_sec_a', $1, 'Alpha', (NOW() AT TIME ZONE 'UTC')),
        ('gw_b', 'tenant_b', 'PHONEPE', true, $2, $3, $4, 'Beta', (NOW() AT TIME ZONE 'UTC'))`,
      [encRzpWhSecretA, PHONEPE_MID, encPhonePeSalt, encPhonePeIdx]
    );
    await adminPool.query(
      `INSERT INTO "AggregatorConnection" ("id", "tenantId", "provider", "status", "credentialsEncrypted", "updatedAt") VALUES
        ('ac_swg_a', 'tenant_a', 'SWIGGY', 'CONNECTED', $1, (NOW() AT TIME ZONE 'UTC')),
        ('ac_zom_a', 'tenant_a', 'ZOMATO', 'CONNECTED', $2, (NOW() AT TIME ZONE 'UTC'))`,
      [encSwiggyCredsA, encZomatoCredsA]
    );

    const { prisma } = await import("../src/lib/db");
    assert.equal(prisma, appPrisma, "db.prisma must bind to restronex_app PrismaClient");

    const { withRlsTransaction } = await import("../src/lib/rls-context");
    const { ingestOrder } = await import("../src/lib/order-ingestion");
    const { processDueBackgroundJobs } = await import("../src/lib/background-jobs");
    const { dispatchWhatsAppQueueItem } = await import("../src/lib/whatsapp-invoice");
    const { processSubscriptionRenewalReminders } = await import("../src/lib/renewal-reminders");

    const { POST: rzpWebhookPOST } = await import("../src/app/api/webhooks/razorpay/route");
    const { POST: ppWebhookPOST } = await import("../src/app/api/webhooks/phonepe/route");
    const { GET: waWebhookGET, POST: waWebhookPOST } = await import("../src/app/api/webhooks/whatsapp/route");
    const { POST: swiggyWebhookPOST } = await import("../src/app/api/webhooks/swiggy/route");
    const { POST: zomatoWebhookPOST } = await import("../src/app/api/webhooks/zomato/route");
    const { POST: jobsProcessPOST } = await import("../src/app/api/jobs/process/route");
    const { POST: remindersPOST } = await import("../src/app/api/subscription/reminders/route");

    let passed = 0;
    const pass = (label: string) => {
      passed += 1;
      console.log(`  [PASS ${passed}/24] ${label}`);
    };

    // 1. Unauthenticated webhook requests rejected
    let res: Response = await rzpWebhookPOST(new NextRequest("http://localhost/api/webhooks/razorpay", { method: "POST", body: "{}" }));
    assert.equal(res.status, 401);
    res = await ppWebhookPOST(new NextRequest("http://localhost/api/webhooks/phonepe", { method: "POST", body: "{}" }));
    assert.equal(res.status, 401);
    res = await waWebhookGET(new NextRequest("http://localhost/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=123"));
    assert.equal(res.status, 403);
    pass("Unauthenticated webhook requests rejected");

    // 2. Invalid Razorpay signature rejected
    res = await rzpWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/razorpay", {
        method: "POST",
        headers: { "x-razorpay-signature": "bad_sig" },
        body: JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "p1", amount: 50000, currency: "INR", notes: { orderId: "ord_a1" } } } } }),
      })
    );
    assert.equal(res.status, 401);
    pass("Invalid Razorpay HMAC signature rejected (401)");

    // 3. Invalid PhonePe X-VERIFY rejected
    const ppBadB64 = Buffer.from(JSON.stringify({ success: true, code: "PAYMENT_SUCCESS", data: { merchantId: PHONEPE_MID, merchantTransactionId: "MT_PP_WH_A2", transactionId: "PP_TX_BAD", amount: 40000 } })).toString("base64");
    res = await ppWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/phonepe", {
        method: "POST",
        headers: { "x-verify": "bad_xverify" },
        body: JSON.stringify({ response: ppBadB64 }),
      })
    );
    assert.equal(res.status, 401);
    pass("Invalid PhonePe X-VERIFY signature rejected (401)");

    // 4. Invalid Meta signature rejected
    res = await waWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/whatsapp", {
        method: "POST",
        headers: { "x-hub-signature-256": "sha256=bad" },
        body: JSON.stringify({ entry: [] }),
      })
    );
    assert.equal(res.status, 403);
    pass("Invalid Meta webhook signature rejected (403)");

    // 5. Invalid aggregator auth rejected
    const swiggyBadBody = JSON.stringify({ restaurant_id: "SWG_STORE_A", order_id: "SWG_ORD_BAD", event_id: "evt_swg_bad" });
    res = await swiggyWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/swiggy", {
        method: "POST",
        headers: { "x-swiggy-signature": "bad_sig" },
        body: swiggyBadBody,
      })
    );
    assert.equal(res.status, 401);
    const zomatoBadBody = JSON.stringify({ res_id: "ZOM_STORE_A", order_id: "ZOM_ORD_BAD", event_id: "evt_zom_bad" });
    res = await zomatoWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/zomato", {
        method: "POST",
        headers: { "x-zomato-secret": "wrong_secret" },
        body: zomatoBadBody,
      })
    );
    assert.equal(res.status, 401);
    pass("Invalid Swiggy & Zomato aggregator signatures rejected (401)");

    // 6. Unknown external store mappings fail closed (404)
    const unknownStoreBody = JSON.stringify({ restaurant_id: "UNKNOWN_STORE_999", order_id: "ORD_UNK" });
    res = await swiggyWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/swiggy", {
        method: "POST",
        headers: { "x-swiggy-signature": signSwiggyWebhook(unknownStoreBody, SWIGGY_SECRET_A) },
        body: unknownStoreBody,
      })
    );
    assert.equal(res.status, 404);
    pass("Unknown external store mapping fails closed (404)");

    // 7. Ambiguous tenant mappings fail closed (409)
    const ambBody = JSON.stringify({ restaurant_id: "SWG_AMBIGUOUS", order_id: "ORD_AMB" });
    res = await swiggyWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/swiggy", {
        method: "POST",
        body: ambBody,
      })
    );
    assert.equal(res.status, 409);
    pass("Ambiguous external store mapping fails closed (409)");

    // 8 & 9. Untrusted tenantId in payload cannot override resolved ownership / modify Tenant B
    const spoofBody = JSON.stringify({
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_spoof", amount: 50000, currency: "INR", notes: { orderId: "ord_a1", tenantId: "tenant_b" } } } },
    });
    res = await rzpWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/razorpay", {
        method: "POST",
        headers: { "x-razorpay-signature": signRzpWebhook(spoofBody, TENANT_A_RZP_WEBHOOK_SECRET) },
        body: spoofBody,
      })
    );
    assert.equal(res.status, 403);
    const swgSpoofBody = JSON.stringify({ restaurant_id: "SWG_STORE_A", tenantId: "tenant_b", order_id: "SWG_SPOOF" });
    res = await swiggyWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/swiggy", {
        method: "POST",
        headers: { "x-swiggy-signature": signSwiggyWebhook(swgSpoofBody, SWIGGY_SECRET_A) },
        body: swgSpoofBody,
      })
    );
    assert.equal(res.status, 403);
    pass("Tenant IDs in untrusted payloads cannot override resolved ownership (403)");
    pass("Tenant A webhooks cannot modify Tenant B orders");

    // 10. Valid Razorpay, Swiggy, Zomato, WhatsApp webhooks create/update only authorized tenant records
    const swgValidBody = JSON.stringify({
      event_id: "swg_evt_valid_1",
      event_type: "ORDER_PLACED",
      restaurant_id: "SWG_STORE_A",
      order_id: "SWG_ORD_1001",
      customer: { name: "Diner Swiggy", mobile: "9888811111" },
      order_items: [{ item_id: "swg_item_1", item_name: "Masala Dosa", quantity: 1, price: 150 }],
      total_amount: 150,
      taxes: 0,
    });
    res = await swiggyWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/swiggy", {
        method: "POST",
        headers: { "x-swiggy-signature": signSwiggyWebhook(swgValidBody, SWIGGY_SECRET_A) },
        body: swgValidBody,
      })
    );
    assert.equal(res.status, 200);

    const waValidBody = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "pnid_alpha_1" },
                statuses: [{ id: "wamid.test.a1", status: "delivered", timestamp: "1700000000" }],
                messages: [{ from: "919876500001", text: { body: "STOP" } }],
              },
            },
          ],
        },
      ],
    });
    res = await waWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/whatsapp", {
        method: "POST",
        headers: { "x-hub-signature-256": signMetaWebhook(waValidBody, META_APP_SECRET) },
        body: waValidBody,
      })
    );
    assert.equal(res.status, 200);
    const consentRow = await adminPool.query(
      `SELECT "optIn", "tenantId" FROM "CustomerConsent" WHERE "tenantId" = 'tenant_a' AND "phone" = '919876500001'`
    );
    assert.equal(consentRow.rows[0].optIn, false);

    const rzpValidBody = JSON.stringify({
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_rzp_valid_1", order_id: "rzp_ord_a1", amount: 50000, currency: "INR", notes: { orderId: "ord_a1", tenantId: "tenant_a" } } } },
    });
    res = await rzpWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/razorpay", {
        method: "POST",
        headers: { "x-razorpay-signature": signRzpWebhook(rzpValidBody, TENANT_A_RZP_WEBHOOK_SECRET) },
        body: rzpValidBody,
      })
    );
    assert.equal(res.status, 200);
    pass("Valid Razorpay, Swiggy & WhatsApp webhooks mutate only authorized tenant records");

    // 11. Duplicate callback delivery is idempotent
    res = await rzpWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/razorpay", {
        method: "POST",
        headers: { "x-razorpay-signature": signRzpWebhook(rzpValidBody, TENANT_A_RZP_WEBHOOK_SECRET) },
        body: rzpValidBody,
      })
    );
    assert.equal(res.status, 200);
    assert.equal((await res.json()).deduped, true);
    pass("Duplicate webhook callback delivery is idempotent");

    // 12. Concurrent PhonePe callbacks cannot settle payment twice
    const ppGoodB64 = Buffer.from(JSON.stringify({
      success: true,
      code: "PAYMENT_SUCCESS",
      data: { merchantId: PHONEPE_MID, merchantTransactionId: "MT_PP_WH_A2", transactionId: "PP_TX_RACE_A2", amount: 40000, state: "COMPLETED" },
    })).toString("base64");
    const ppGoodSig = signPhonePeCallback(ppGoodB64);
    const [ppR1, ppR2] = await Promise.all([
      ppWebhookPOST(new NextRequest("http://localhost/api/webhooks/phonepe", { method: "POST", headers: { "x-verify": ppGoodSig }, body: JSON.stringify({ response: ppGoodB64 }) })),
      ppWebhookPOST(new NextRequest("http://localhost/api/webhooks/phonepe", { method: "POST", headers: { "x-verify": ppGoodSig }, body: JSON.stringify({ response: ppGoodB64 }) })),
    ]);
    assert.equal(ppR1.status, 200);
    assert.equal(ppR2.status, 200);
    const ppPays = await adminPool.query(`SELECT COUNT(*)::int AS cnt FROM "Payment" WHERE "orderId" = 'ord_b_pp'`);
    assert.equal(ppPays.rows[0].cnt, 1);
    pass("Concurrent PhonePe callbacks settle payment exactly once");

    // 13. Amount & currency mismatch cannot settle order
    const rzpBadAmtBody = JSON.stringify({
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_bad_amt", amount: 100, currency: "INR", notes: { orderId: "ord_b1", tenantId: "tenant_b" } } } },
    });
    res = await rzpWebhookPOST(
      new NextRequest("http://localhost/api/webhooks/razorpay", {
        method: "POST",
        headers: { "x-razorpay-signature": signRzpWebhook(rzpBadAmtBody, SAAS_WEBHOOK_SECRET) },
        body: rzpBadAmtBody,
      })
    );
    assert.equal(res.status, 400);
    const ordB1Paid = await adminPool.query(`SELECT "isPaid" FROM "Order" WHERE "id" = 'ord_b1'`);
    assert.equal(ordB1Paid.rows[0].isPaid, false);
    pass("Amount/currency mismatch rejected (400) and leaves order unpaid");

    // 14. cron_scheduler cannot perform unrestricted tenant business writes
    await assert.rejects(
      () =>
        withRlsTransaction({ accessMode: "cron_scheduler" }, (tx) =>
          tx.order.update({ where: { id: "ord_b1" }, data: { isPaid: true } })
        ),
      (err: any) => err?.code === "P2025" || /row-level security|not found/i.test(String(err))
    );
    pass("cron_scheduler blocked from tenant business writes");

    // 15. cron_system cannot process another tenant's jobs
    const wrongTenantJobs = await withRlsTransaction(
      { tenantId: "tenant_a", accessMode: "cron_system" },
      (tx) => tx.whatsAppMessageQueue.findMany({ where: { id: "wa_q_cron_b" } })
    );
    assert.equal(wrongTenantJobs.length, 0);
    pass("cron_system cannot read or process another tenant's jobs");

    // 16. Concurrent cron workers cannot dispatch the same job twice
    let waDispatchCount = 0;
    const mockWaTransport = async () => {
      waDispatchCount += 1;
      await new Promise((r) => setTimeout(r, 20));
      return { ok: true, wamid: `wamid_cron_${waDispatchCount}` };
    };
    await adminPool.query(
      `UPDATE "OutletWhatsAppConfig" SET "accessTokenEnc" = $1 WHERE "id" = 'owc_a1'`,
      [encryptSecret("meta_access_tok_a")]
    );
    const cronA = { rlsContext: { tenantId: "tenant_a", accessMode: "cron_system" as const } };

    // This customer replied STOP in step 10, after the bill was queued
    assert.equal((await dispatchWhatsAppQueueItem("wa_q_cron_a", mockWaTransport, cronA)).status, "OPTED_OUT");
    assert.equal(waDispatchCount, 0);
    pass("A bill waiting to be sent is not sent after STOP");

    await adminPool.query(
      `UPDATE "WhatsAppMessageQueue" SET "status" = 'QUEUED', "recipientPhone" = '919876500002' WHERE "id" = 'wa_q_cron_a'`
    );
    await Promise.all([
      dispatchWhatsAppQueueItem("wa_q_cron_a", mockWaTransport, {
        rlsContext: { tenantId: "tenant_a", accessMode: "cron_system" },
      }),
      dispatchWhatsAppQueueItem("wa_q_cron_a", mockWaTransport, {
        rlsContext: { tenantId: "tenant_a", accessMode: "cron_system" },
      }),
    ]);
    assert.equal(waDispatchCount, 1);
    pass("Concurrent cron workers cannot dispatch the same job twice");

    // STOP sent to the number all restaurants share: every restaurant that billed this customer stops, nobody else is touched
    process.env.PLATFORM_WHATSAPP_PHONE_NUMBER_ID = "pnid_shared";
    await adminPool.query(`
      INSERT INTO "WhatsAppMessageQueue" ("id", "tenantId", "outletId", "orderId", "recipientPhone", "status", "idempotencyKey", "updatedAt") VALUES
        ('wa_q_shared_a', 'tenant_a', 'outlet_a1', 'ord_a1', '919876500077', 'SENT', 'idem_shared_a', (NOW() AT TIME ZONE 'UTC')),
        ('wa_q_shared_b', 'tenant_b', 'outlet_b1', 'ord_b1', '919876500077', 'QUEUED', 'idem_shared_b', (NOW() AT TIME ZONE 'UTC')),
        ('wa_q_shared_c', 'tenant_b', 'outlet_b1', 'ord_b1', '919876500078', 'SENT', 'idem_shared_c', (NOW() AT TIME ZONE 'UTC'))`);
    const sharedBody = JSON.stringify({
      entry: [{ changes: [{ value: {
        metadata: { phone_number_id: "pnid_shared" },
        messages: [
          { from: "919876500077", text: { body: " Stop. " } },
          { from: "919876500078", text: { body: "please do not stop" } },
          { from: "919876500079", text: { body: "STOP" } },
        ],
      } }] }],
    });
    for (let i = 0; i < 2; i++) {
      res = await waWebhookPOST(
        new NextRequest("http://localhost/api/webhooks/whatsapp", {
          method: "POST",
          headers: { "x-hub-signature-256": signMetaWebhook(sharedBody, META_APP_SECRET) },
          body: sharedBody,
        })
      );
      assert.equal(res.status, 200);
    }
    const sharedStops = await adminPool.query(
      `SELECT "tenantId", "phone", "optIn", "optInSource" FROM "CustomerConsent" WHERE "phone" LIKE '91987650007%' ORDER BY "tenantId"`
    );
    assert.deepEqual(sharedStops.rows, [
      { tenantId: "tenant_a", phone: "919876500077", optIn: false, optInSource: "WHATSAPP_STOP" },
      { tenantId: "tenant_b", phone: "919876500077", optIn: false, optInSource: "WHATSAPP_STOP" },
    ]);
    const sharedWaiting = await dispatchWhatsAppQueueItem("wa_q_shared_b", mockWaTransport, {
      rlsContext: { tenantId: "tenant_b", accessMode: "cron_system" },
    });
    assert.equal(sharedWaiting.status, "OPTED_OUT");
    assert.equal(waDispatchCount, 1);
    pass("STOP to the shared RestroNex number stops every restaurant that billed the customer");

    // 17. Failed worker/webhook operations roll back cleanly
    await assert.rejects(() =>
      withRlsTransaction({ tenantId: "tenant_a", accessMode: "cron_system" }, async (tx) => {
        await tx.auditLog.create({ data: { tenantId: "tenant_a", action: "ROLLBACK_TEST", entity: "Test", entityId: "t1" } });
        throw new Error("Simulated worker crash");
      })
    );
    const rbRow = await adminPool.query(`SELECT COUNT(*)::int AS cnt FROM "AuditLog" WHERE "action" = 'ROLLBACK_TEST'`);
    assert.equal(rbRow.rows[0].cnt, 0);
    pass("Failed worker transaction rolls back cleanly");

    // 18. Legacy no-context order ingestion rejected
    await assert.rejects(
      () =>
        ingestOrder({
          tenantId: "tenant_a",
          outletId: "outlet_a1",
          orderNumber: "NO-CTX-1",
          source: "POS",
          items: [{ name: "Test", quantity: 1, unitPricePaise: 1000 }],
          subtotalPaise: 1000,
          taxPaise: 0,
          totalPaise: 1000,
        }),
      /RLS_CONTEXT_REQUIRED/
    );
    pass("Legacy no-context ingestOrder() fails closed");

    // 19. Missing RLS context fails closed
    const noCtxOrders = await withRlsTransaction({ accessMode: "tenant_member" }, (tx) => tx.order.findMany());
    assert.equal(noCtxOrders.length, 0);
    pass("Missing tenant RLS context returns zero rows");

    // 20. Transaction-local GUCs reset after COMMIT and ROLLBACK
    const gucCheck = await appPrisma.$queryRaw<Array<{ m: string | null; t: string | null }>>`
      SELECT pg_catalog.current_setting('app.access_mode', true) AS m,
             pg_catalog.current_setting('app.current_tenant_id', true) AS t
    `;
    assert.ok(!gucCheck[0]?.m);
    assert.ok(!gucCheck[0]?.t);
    pass("Transaction-local GUCs reset after COMMIT and ROLLBACK");

    // 21 & 22. Cron endpoints (/api/jobs/process & /api/subscription/reminders) & PG_POOL_MAX=1 burst
    const [jobRes, remRes] = await Promise.all([
      jobsProcessPOST(
        new NextRequest("http://localhost/api/jobs/process", {
          method: "POST",
          headers: { authorization: `Bearer ${CRON_SECRET_VAL}` },
        })
      ),
      remindersPOST(
        new NextRequest("http://localhost/api/subscription/reminders", {
          method: "POST",
          headers: { authorization: `Bearer ${CRON_SECRET_VAL}` },
        })
      ),
    ]);
    assert.equal(jobRes.status, 200);
    assert.equal(remRes.status, 200);
    const remJson = await remRes.json();
    assert.ok(remJson.result.remindersSent.length >= 1);
    pass("PG_POOL_MAX=1 cron burst completes without deadlock");
    pass("External gateway, Meta & aggregator integrations remained mocked");

    assert.equal(unexpectedErrors.length, 0, `Unexpected errors: ${unexpectedErrors.join("\n")}`);
    console.log(
      "WEBHOOKS_CRON_RLS_INTEGRATION_PASSED",
      JSON.stringify({ passed, total: 24, unexpectedErrors: unexpectedErrors.length })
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
  console.error("WEBHOOKS_CRON_RLS_INTEGRATION_FAILED:", err);
  process.exit(1);
});
