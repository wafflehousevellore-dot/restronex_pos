/**
 * Isolated Printing, WhatsApp, Messaging, Marketplace, Integrations & Subscription PG17 RLS Suite (Phase 2C-4B3A)
 * Exercises REAL Next.js handlers & services against an ephemeral PostgreSQL 17 cluster
 * connected strictly as `restronex_app` (`NOBYPASSRLS`, `PG_POOL_MAX=1`).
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

const PORT = 55441;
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
} = {
  clerkUserId: null,
  orgId: null,
  cookies: {},
};

const userMap: Record<string, { id: string; email: string; name: string }> = {
  clk_owner_a: { id: "u_owner_a", email: "ownera@alpha.test", name: "Owner A" },
  clk_mgr_a1: { id: "u_mgr_a1", email: "mgra1@alpha.test", name: "Manager A1" },
  clk_susp_a: { id: "u_susp_a", email: "suspa@alpha.test", name: "Suspended A" },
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
          firstName: u.name.split(" ")[0],
          lastName: u.name.split(" ").slice(1).join(" "),
          imageUrl: null,
        };
      },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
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
  const tmpDir = fs.mkdtempSync("/tmp/restronex_pg17_p2c4b3a_");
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
    ["-D", dataDir, "-l", logFile, "-o", `-F -p ${PORT} -k ${tmpDir} -h 127.0.0.1`, "start"],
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
    await adminPool.query(fs.readFileSync(MIGRATION_PATH, "utf8"));
    await adminPool.query(
      `ALTER ROLE restronex_app WITH LOGIN PASSWORD 'restronex_app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;`
    );
    await adminPool.query(
      `GRANT USAGE ON SCHEMA public TO restronex_app;
       GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restronex_app;
       GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restronex_app;`
    );

    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = adminUrl;
    process.env.PG_POOL_MAX = "1";
    process.env.JWT_SECRET = "isolated_phase2c4b3a_jwt_secret_key_12345";
    process.env.PAYMENT_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    const { encryptSecret } = await import("../src/lib/encryption");
    const { AggregatorConnectionService } = await import("../src/lib/integrations/services/connection-service");
    const encSecretB = encryptSecret("rzp_secret_beta_private");
    const encWaToken = encryptSecret("wa_secret_token_alpha");
    const encAggB = AggregatorConnectionService.encryptCredentials({
      apiKey: "swiggy_beta_secret_key_9999",
      webhookSecret: "wh_beta_secret_9999",
    });

    await adminPool.query(
      `INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
        ('u_owner_a', 'clk_owner_a', 'ownera@alpha.test', 'Owner A', 'OWNER', false, NOW()),
        ('u_mgr_a1', 'clk_mgr_a1', 'mgra1@alpha.test', 'Manager A1', 'MANAGER', false, NOW()),
        ('u_susp_a', 'clk_susp_a', 'suspa@alpha.test', 'Suspended A', 'CASHIER', false, NOW()),
        ('u_owner_b', 'clk_owner_b', 'ownerb@beta.test', 'Owner B', 'OWNER', false, NOW());

      INSERT INTO "Tenant" ("id", "name", "slug", "businessType", "email", "phone", "status", "timeZone", "updatedAt") VALUES
        ('t_a', 'Alpha Kitchen', 'alpha-kitchen', 'Restaurant', 'ownera@alpha.test', '9999900001', 'ACTIVE', 'Asia/Kolkata', NOW()),
        ('t_b', 'Beta Bistro', 'beta-bistro', 'Restaurant', 'ownerb@beta.test', '9999900002', 'ACTIVE', 'Asia/Kolkata', NOW());

      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "city", "address", "phone", "status", "updatedAt") VALUES
        ('o_a1', 't_a', 'Alpha Main', 'alpha-main', 'Chennai', '12 Main Rd', '9999900001', 'ACTIVE', NOW()),
        ('o_a2', 't_a', 'Alpha Branch', 'alpha-branch', 'Vellore', '14 Branch Rd', '9999900003', 'ACTIVE', NOW()),
        ('o_b1', 't_b', 'Beta Main', 'beta-main', 'Bengaluru', '34 Beta Rd', '9999900002', 'ACTIVE', NOW());

      INSERT INTO "Membership" ("id", "userId", "tenantId", "outletId", "role", "status", "permissionsJson", "updatedAt") VALUES
        ('m_owner_a', 'u_owner_a', 't_a', NULL, 'OWNER', 'ACTIVE', '[]', NOW()),
        ('m_mgr_a1', 'u_mgr_a1', 't_a', 'o_a1', 'MANAGER', 'ACTIVE', '["pos.view","settings.view","orders.view","orders.update","subscription.view"]', NOW()),
        ('m_susp_a', 'u_susp_a', 't_a', 'o_a1', 'CASHIER', 'SUSPENDED', '[]', NOW()),
        ('m_owner_b', 'u_owner_b', 't_b', NULL, 'OWNER', 'ACTIVE', '[]', NOW());

      INSERT INTO "OutletMember" ("id", "membershipId", "outletId") VALUES
        ('om_mgr_a1', 'm_mgr_a1', 'o_a1');

      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "isActive", "sortOrder") VALUES
        ('plan_starter', 'Starter', 'starter', 99900, 999000, 1, 5, '[]', true, 1),
        ('plan_growth', 'Growth', 'growth', 199900, 1999000, 5, 25, '[]', true, 2),
        ('plan_hidden', 'Internal Hidden', 'hidden', 0, 0, 99, 99, '[]', false, 99);

      INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "billingCycle", "currentPeriodStart", "currentPeriodEnd", "updatedAt") VALUES
        ('sub_a', 't_a', 'plan_growth', 'ACTIVE', 'MONTHLY', NOW() - INTERVAL '5 days', NOW() + INTERVAL '25 days', NOW()),
        ('sub_b', 't_b', 'plan_starter', 'ACTIVE', 'MONTHLY', NOW() - INTERVAL '5 days', NOW() + INTERVAL '25 days', NOW());

      INSERT INTO "PrinterDevice" ("id", "tenantId", "outletId", "name", "type", "paperWidth", "status", "updatedAt") VALUES
        ('prt_a1', 't_a', 'o_a1', 'Alpha Counter', 'BROWSER', '80mm', 'CONNECTED', NOW()),
        ('prt_b1', 't_b', 'o_b1', 'Beta Secret Printer', 'BROWSER', '80mm', 'CONNECTED', NOW());

      INSERT INTO "Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "subtotalPaise", "taxPaise", "discountPaise", "serviceChargePaise", "totalPaise", "isPaid", "customerPhone", "whatsappConsent", "createdAt", "updatedAt") VALUES
        ('ord_a1', 't_a', 'o_a1', 'A-101', 'DINE_IN', 'DINE_IN', 'COMPLETED', 10000, 500, 0, 0, 10500, true, '919876543210', true, NOW(), NOW()),
        ('ord_a1_optout', 't_a', 'o_a1', 'A-102', 'DINE_IN', 'DINE_IN', 'COMPLETED', 10000, 500, 0, 0, 10500, true, '919876500000', false, NOW(), NOW()),
        ('ord_b1', 't_b', 'o_b1', 'B-101', 'DINE_IN', 'DINE_IN', 'COMPLETED', 20000, 1000, 0, 0, 21000, true, '919876599999', true, NOW(), NOW());

      INSERT INTO "CustomerConsent" ("id", "tenantId", "phone", "channel", "optIn", "updatedAt") VALUES
        ('cc_optout_a', 't_a', '919876500000', 'WHATSAPP', false, NOW());

      INSERT INTO "PrintJob" ("id", "tenantId", "outletId", "printerId", "orderId", "jobType", "paperWidth", "status", "contentJson", "updatedAt") VALUES
        ('pj_a1_q', 't_a', 'o_a1', 'prt_a1', 'ord_a1', 'BILL', '80mm', 'QUEUED', '{"textLines":["Alpha Receipt"]}', NOW()),
        ('pj_a1_done', 't_a', 'o_a1', 'prt_a1', 'ord_a1', 'BILL', '80mm', 'PRINTED', '{"textLines":["Alpha Done"]}', NOW()),
        ('pj_a2_q', 't_a', 'o_a2', NULL, NULL, 'BILL', '80mm', 'QUEUED', '{"textLines":["Alpha A2"]}', NOW()),
        ('pj_b1_q', 't_b', 'o_b1', 'prt_b1', 'ord_b1', 'BILL', '80mm', 'QUEUED', '{"textLines":["Beta Secret"]}', NOW());

      INSERT INTO "WhatsAppMessageQueue" ("id", "tenantId", "outletId", "orderId", "idempotencyKey", "recipientPhone", "status", "updatedAt") VALUES
        ('wa_q_a1', 't_a', 'o_a1', 'ord_a1', 'idem_wa_a1', '919876543210', 'FAILED', NOW()),
        ('wa_q_a1_sent', 't_a', 'o_a1', 'ord_a1', 'idem_wa_a1_sent', '919876543210', 'SENT', NOW()),
        ('wa_q_b1', 't_b', 'o_b1', 'ord_b1', 'idem_wa_b1', '919876599999', 'FAILED', NOW());

      INSERT INTO "AggregatorSyncJob" ("id", "tenantId", "outletId", "provider", "jobType", "status", "payloadJson", "updatedAt") VALUES
        ('asj_b1', 't_b', 'o_b1', 'SWIGGY', 'STATUS_SYNC', 'PENDING', '{"providerStoreId":"s_b1","providerOrderId":"o_b1","targetStatus":"ACCEPTED"}', NOW());

      INSERT INTO "MarketplaceService" ("id", "name", "category", "description", "iconName", "implementationStatus", "requiredPlanTier", "isCoreDefault", "sortOrder", "updatedAt") VALUES
        ('svc_pos', 'Core POS', 'POS', 'Core billing', 'Monitor', 'READY', 'STARTER', true, 1, NOW());`
    );

    await adminPool.query(
      `INSERT INTO "RestaurantSetting" ("id", "tenantId", "autoSendWhatsAppInvoice", "whatsappPhoneNumberId", "whatsappAccessToken", "whatsappConnectionStatus")
       VALUES ('rs_a', 't_a', true, 'PLATFORM_MANAGED', $1, 'CONNECTED')`,
      [encWaToken]
    );
    await adminPool.query(
      `INSERT INTO "TenantPaymentGatewayConfig" ("id", "tenantId", "provider", "isEnabled", "keyId", "keySecretEncrypted", "updatedAt")
       VALUES ('pg_b', 't_b', 'RAZORPAY', true, 'rzp_test_beta', $1, NOW())`,
      [encSecretB]
    );
    await adminPool.query(
      `INSERT INTO "AggregatorConnection" ("id", "tenantId", "provider", "status", "credentialsEncrypted", "updatedAt")
       VALUES ('ac_b', 't_b', 'SWIGGY', 'CONNECTED', $1, NOW())`,
      [encAggB]
    );

    appPool = new pg.Pool({ connectionString: appUrl, max: 1 });
    appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });

    const dbMod = await import("../src/lib/db");
    (dbMod as any).prisma = appPrisma;

    const rlsCtxMod = await import("../src/lib/rls-context");
    const printersRoute = await import("../src/app/api/printers/route");
    const printJobsRoute = await import("../src/app/api/print-jobs/route");
    const printPollRoute = await import("../src/app/api/print-jobs/poll/route");
    const printAckRoute = await import("../src/app/api/print-jobs/[id]/ack/route");
    const printRetryRoute = await import("../src/app/api/print-jobs/retry/route");

    const waConfigRoute = await import("../src/app/api/whatsapp/config/route");
    const waSendRoute = await import("../src/app/api/whatsapp/send/route");
    const waRetryRoute = await import("../src/app/api/whatsapp/retry/route");
    const msgLogsRoute = await import("../src/app/api/messages/logs/route");
    const msgSmsRoute = await import("../src/app/api/messages/sms-config/route");

    const integrationsRoute = await import("../src/app/api/integrations/route");
    const aggregatorRoute = await import("../src/app/api/integrations/aggregator/route");
    const marketplaceRoute = await import("../src/app/api/marketplace/route");
    const { AggregatorOutletMappingService } = await import("../src/lib/integrations/services/outlet-mapping-service");
    const { AggregatorStatusSyncService } = await import("../src/lib/integrations/services/status-sync-service");

    const subPlansRoute = await import("../src/app/api/subscription-plans/route");
    const subStatusRoute = await import("../src/app/api/subscription/status/route");
    const subCancelRoute = await import("../src/app/api/subscription/cancel/route");
    const subChangeRoute = await import("../src/app/api/subscription/change-plan/route");
    const subRenewRoute = await import("../src/app/api/subscription/manual-renew/route");

    let passed = 0;
    const total = 21;

    // 1. Tenant A cannot view Tenant B printers
    setActor("clk_owner_a", "t_a");
    const r1Cross = await printersRoute.GET(makeReq("/api/printers?tenantId=t_b"));
    assert.equal(r1Cross.status, 403);
    const r1Own = await printersRoute.GET(makeReq("/api/printers"));
    assert.equal(r1Own.status, 200);
    const d1Own = await r1Own.json();
    assert.equal(d1Own.length, 1);
    assert.equal(d1Own[0].id, "prt_a1");
    passed++;

    // 2. Outlet A1 cannot poll Outlet A2 print jobs without authorization
    setActor("clk_mgr_a1", "t_a");
    const r2 = await printPollRoute.GET(makeReq("/api/print-jobs/poll?outletId=o_a2"));
    assert.equal(r2.status, 403);
    passed++;

    // 3. Cross-tenant acknowledgement is rejected
    setActor("clk_owner_a", "t_a");
    const r3 = await printAckRoute.POST(
      makeReq("/api/print-jobs/pj_b1_q/ack", "POST", { status: "PRINTED" }),
      { params: Promise.resolve({ id: "pj_b1_q" }) }
    );
    assert.equal(r3.status, 404);
    passed++;

    // 4. Concurrent print-job claims create only one successful claim
    setActor("clk_mgr_a1", "t_a");
    const [pollRes1, pollRes2] = await Promise.all([
      printPollRoute.GET(makeReq("/api/print-jobs/poll?outletId=o_a1")),
      printPollRoute.GET(makeReq("/api/print-jobs/poll?outletId=o_a1")),
    ]);
    assert.equal(pollRes1.status, 200);
    assert.equal(pollRes2.status, 200);
    const pollData1 = await pollRes1.json();
    const pollData2 = await pollRes2.json();
    assert.equal(pollData1.jobs.length + pollData2.jobs.length, 1);
    passed++;

    // 4b. A bridge gets only slips that are still wanted
    const printed = async (rows: string) => {
      await adminPool.query(`DELETE FROM "PrintJob" WHERE "id" LIKE 'pq_%'`);
      await adminPool.query(
        `INSERT INTO "PrintJob" ("id","tenantId","outletId","orderId","idempotencyKey","jobType","paperWidth","status","attempts","dispatchedAt","contentJson","createdAt","updatedAt") VALUES ${rows}`
      );
      const res = await printPollRoute.GET(makeReq("/api/print-jobs/poll?outletId=o_a1"));
      assert.equal(res.status, 200);
      return (await res.json()).jobs.map((j: { id: string }) => j.id).sort();
    };
    const utc = `(NOW() AT TIME ZONE 'UTC')`;
    const ago = (minutes: number) => `${utc} - INTERVAL '${minutes} minutes'`;
    const slip = (id: string, type: string, status: string, dispatched: string, touched: number, created = touched, key = "NULL") =>
      `('${id}','t_a','o_a1','ord_a1',${key},'${type}','80mm','${status}',${status === "QUEUED" ? 0 : 1},${dispatched},'{}',${ago(created)},${ago(touched)})`;
    const slips = [
      slip("pq_new", "KOT", "QUEUED", "NULL", 1),
      slip("pq_hour", "KOT", "QUEUED", "NULL", 60),
      slip("pq_old", "KOT", "QUEUED", "NULL", 180),
      slip("pq_retried", "BILL", "QUEUED", "NULL", 1, 5000),
      slip("pq_bridge_stuck", "BILL", "PRINT_REQUESTED", "NULL", 10),
      slip("pq_bridge_stuck_old", "BILL", "PRINT_REQUESTED", "NULL", 180),
      slip("pq_browser", "BILL", "PRINT_REQUESTED", ago(10), 10),
      slip("pq_copy", "BILL", "QUEUED", "NULL", 1, 1, "'bill_reprint_pq'"),
    ].join(",");
    assert.deepEqual(await printed(slips), ["pq_bridge_stuck", "pq_copy", "pq_hour", "pq_new", "pq_retried"]);

    const { rows: [before] } = await adminPool.query(`SELECT "status" FROM "Order" WHERE "id" = 'ord_a1'`);
    await adminPool.query(`UPDATE "Order" SET "status" = 'CANCELLED' WHERE "id" = 'ord_a1'`);
    assert.deepEqual(await printed(slips), ["pq_copy"], "a cancelled order prints only a copy staff asked for");
    await adminPool.query(`UPDATE "Order" SET "status" = $1 WHERE "id" = 'ord_a1'`, [before.status]);
    await adminPool.query(`DELETE FROM "PrintJob" WHERE "id" LIKE 'pq_%'`);
    passed++;

    // 5. Duplicate retries do not create duplicate print executions
    setActor("clk_owner_a", "t_a");
    const r5 = await printRetryRoute.POST(
      makeReq("/api/print-jobs/retry", "POST", { jobId: "pj_a1_done" })
    );
    assert.equal(r5.status, 200);
    const d5 = await r5.json();
    assert.equal(d5.replayed, true);
    assert.equal(d5.status, "PRINTED");
    passed++;

    // 6. Unauthenticated messaging configuration requests are rejected
    setActor(null, null);
    const r6a = await waConfigRoute.GET(makeReq("/api/whatsapp/config"));
    const r6b = await msgSmsRoute.GET(makeReq("/api/messages/sms-config"));
    const r6c = await msgLogsRoute.GET(makeReq("/api/messages/logs"));
    assert.equal(r6a.status, 401);
    assert.equal(r6b.status, 401);
    assert.equal(r6c.status, 401);
    passed++;

    // 7. Cross-tenant WhatsApp configuration access is rejected
    setActor("clk_owner_a", "t_a");
    const r7 = await waConfigRoute.GET(makeReq("/api/whatsapp/config?tenantId=t_b"));
    assert.equal(r7.status, 403);
    passed++;

    // 8. Opted-out customers cannot receive outbound messages
    const r8 = await waSendRoute.POST(
      makeReq("/api/whatsapp/send", "POST", { orderId: "ord_a1_optout" })
    );
    assert.equal(r8.status, 200);
    const d8 = await r8.json();
    assert.equal(d8.ok, false);
    assert.equal(d8.status, "OPTED_OUT");
    const queued8 = await adminPool.query(`SELECT 1 FROM "WhatsAppMessageQueue" WHERE "orderId" = 'ord_a1_optout'`);
    assert.equal(queued8.rowCount, 0);
    passed++;

    // 9. Concurrent queue claims prevent duplicate dispatch
    const [waR1, waR2] = await Promise.all([
      waRetryRoute.POST(makeReq("/api/whatsapp/retry", "POST", { queueId: "wa_q_a1_sent" })),
      waRetryRoute.POST(makeReq("/api/whatsapp/retry", "POST", { queueId: "wa_q_a1_sent" })),
    ]);
    assert.equal(waR1.status, 200);
    assert.equal(waR2.status, 200);
    const waD1 = await waR1.json();
    const waD2 = await waR2.json();
    assert.equal(waD1.replayed, true);
    assert.equal(waD2.replayed, true);
    passed++;

    // 10. Tenant A cannot read Tenant B integration credentials
    const r10Cross = await integrationsRoute.GET(makeReq("/api/integrations?tenantId=t_b"));
    assert.equal(r10Cross.status, 403);
    const r10Own = await integrationsRoute.GET(makeReq("/api/integrations"));
    assert.equal(r10Own.status, 200);
    const r10Text = await r10Own.text();
    assert.ok(!r10Text.includes("rzp_secret_beta_private"));
    assert.ok(!r10Text.includes("swiggy_beta_secret_key_9999"));
    passed++;

    // 11. Foreign outlet mapping is rejected
    await assert.rejects(async () => {
      await AggregatorOutletMappingService.mapOutlet({
        tenantId: "t_a",
        outletId: "o_b1",
        provider: "SWIGGY",
        providerStoreId: "store_evil",
        rlsContext: { userId: "u_owner_a", clerkUserId: "clk_owner_a", tenantId: "t_a", accessMode: "tenant_member" },
      });
    });
    passed++;

    // 12. Cross-tenant menu sync updates are rejected
    const r12 = await aggregatorRoute.POST(
      makeReq("/api/integrations/aggregator", "POST", {
        action: "toggle_item_availability",
        tenantId: "t_b",
        providerItemId: "item_1",
        isAvailable: false,
      })
    );
    assert.equal(r12.status, 403);
    passed++;

    // 13. Integration retry jobs stay in the correct tenant
    await assert.rejects(async () => {
      await AggregatorStatusSyncService.retryJob("asj_b1", "t_a", {
        rlsContext: { userId: "u_owner_a", clerkUserId: "clk_owner_a", tenantId: "t_a", accessMode: "tenant_member" },
      });
    });
    passed++;

    // 14. Subscription details cannot be read by another tenant
    const r14 = await subStatusRoute.GET(makeReq("/api/subscription/status?tenantId=t_b"));
    assert.equal(r14.status, 403);
    passed++;

    // 15. Non-owner users cannot perform restricted subscription mutations
    setActor("clk_mgr_a1", "t_a");
    const r15Cancel = await subCancelRoute.POST(makeReq("/api/subscription/cancel", "POST", {}));
    const r15Change = await subChangeRoute.POST(
      makeReq("/api/subscription/change-plan", "POST", { newPlanSlug: "starter" })
    );
    const r15Renew = await subRenewRoute.POST(makeReq("/api/subscription/manual-renew", "POST", {}));
    assert.equal(r15Cancel.status, 403);
    assert.equal(r15Change.status, 403);
    assert.equal(r15Renew.status, 403);
    passed++;

    // 16. Public subscription-plan reads expose only intended catalog fields (only isActive: true)
    setActor(null, null);
    const r16 = await subPlansRoute.GET();
    assert.equal(r16.status, 200);
    const d16 = await r16.json();
    assert.ok(d16.every((p: any) => p.isActive === true));
    assert.ok(!d16.some((p: any) => p.slug === "hidden"));
    passed++;

    // 17. Missing tenant context fails closed
    const noTenantPrinters = await appPrisma.printerDevice.findMany();
    const noTenantAgg = await appPrisma.aggregatorConnection.findMany();
    const noTenantWa = await appPrisma.whatsAppMessageQueue.findMany();
    assert.equal(noTenantPrinters.length, 0);
    assert.equal(noTenantAgg.length, 0);
    assert.equal(noTenantWa.length, 0);
    passed++;

    // 18. Suspended membership is rejected
    setActor("clk_susp_a", "t_a");
    const r18a = await printersRoute.GET(makeReq("/api/printers"));
    const r18b = await waConfigRoute.GET(makeReq("/api/whatsapp/config"));
    const r18c = await integrationsRoute.GET(makeReq("/api/integrations"));
    assert.equal(r18a.status, 403);
    assert.equal(r18b.status, 403);
    assert.equal(r18c.status, 403);
    passed++;

    // 19. Transaction rollbacks leave queues and integration state consistent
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
          await tx.printJob.create({
            data: {
              id: "pj_rollback_test",
              tenantId: "t_a",
              outletId: "o_a1",
              jobType: "TEST",
              paperWidth: "80mm",
              status: "QUEUED",
              contentJson: "{}",
            },
          });
          throw new Error("Simulated rollback");
        },
        { client: appPrisma! }
      );
    });
    const rbJob = await adminPool.query(`SELECT id FROM "PrintJob" WHERE id = 'pj_rollback_test'`);
    assert.equal(rbJob.rows.length, 0);
    passed++;

    // 20. PG_POOL_MAX=1 concurrent workloads do not deadlock
    setActor("clk_owner_a", "t_a");
    const burst = await Promise.all([
      printersRoute.GET(makeReq("/api/printers")),
      printJobsRoute.GET(makeReq("/api/print-jobs")),
      waConfigRoute.GET(makeReq("/api/whatsapp/config")),
      msgLogsRoute.GET(makeReq("/api/messages/logs")),
      integrationsRoute.GET(makeReq("/api/integrations")),
      marketplaceRoute.GET(makeReq("/api/marketplace")),
      subStatusRoute.GET(makeReq("/api/subscription/status")),
    ]);
    for (const res of burst) {
      assert.equal(res.status, 200);
    }
    passed++;

    assert.equal(unexpectedErrors.length, 0, `Unexpected errors: ${unexpectedErrors.join("; ")}`);
    console.log(
      "PRINTING_MESSAGING_INTEGRATIONS_RLS_PASSED",
      JSON.stringify({ passed, total, unexpectedErrors: 0 })
    );
  } finally {
    if (appPrisma) await appPrisma.$disconnect().catch(() => {});
    if (appPool) await appPool.end().catch(() => {});
    if (adminPool) await adminPool.end().catch(() => {});
    try {
      execFileSync(findPgBin("pg_ctl"), ["-D", dataDir, "stop", "-m", "immediate"], {
        env,
        stdio: "pipe",
      });
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("PRINTING_MESSAGING_INTEGRATIONS_RLS_FAILED:", err);
  process.exit(1);
});
