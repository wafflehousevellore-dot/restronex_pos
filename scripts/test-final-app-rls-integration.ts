/**
 * Isolated Final Application RLS PG17 Integration Suite (Phase 2C-4B3B)
 * Exercises REAL Next.js handlers & services:
 *   - /api/demo-requests
 *   - /api/feedback
 *   - /api/health
 *   - /api/invoices/[invoiceNumber]/pdf
 *   - src/lib/customer-journey.ts
 *   - src/lib/messaging/invoice-token-service.ts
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

const PORT = 55442;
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

const userMap: Record<string, { id: string; email: string; name: string; twoFactorEnabled?: boolean }> = {
  clk_plat_owner: {
    id: "u_plat_owner",
    email: "wafflehousevellore@gmail.com",
    name: "Platform Owner",
    twoFactorEnabled: true,
  },
  clk_owner_a: { id: "u_owner_a", email: "ownera@alpha.test", name: "Owner A" },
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
        factorVerificationAge: [1, 1],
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
  if (request === "@/lib/invoice-pdf") {
    return {
      generateInvoicePDF: async () => Buffer.from("%PDF-1.4\n%MockInvoicePDF\n%%EOF"),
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
  const tmpDir = fs.mkdtempSync("/tmp/restronex_pg17_p2c4b3b_");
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
      {
        cwd: ROOT_DIR,
        env: { ...process.env, DATABASE_URL: adminUrl, DIRECT_URL: adminUrl },
        maxBuffer: 10 * 1024 * 1024,
      }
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

    await adminPool.query(`
      INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
        ('u_plat_owner', 'clk_plat_owner', 'wafflehousevellore@gmail.com', 'Platform Owner', 'PLATFORM_OWNER', true, NOW()),
        ('u_owner_a', 'clk_owner_a', 'ownera@alpha.test', 'Owner A', 'OWNER', false, NOW()),
        ('u_owner_b', 'clk_owner_b', 'ownerb@beta.test', 'Owner B', 'OWNER', false, NOW());

      INSERT INTO "Tenant" ("id", "name", "slug", "businessType", "email", "phone", "status", "onboardingComplete", "timeZone", "updatedAt") VALUES
        ('t_a', 'Alpha Kitchen', 'alpha-kitchen', 'Restaurant', 'ownera@alpha.test', '9999900001', 'ACTIVE', true, 'Asia/Kolkata', NOW()),
        ('t_b', 'Beta Bistro', 'beta-bistro', 'Restaurant', 'ownerb@beta.test', '9999900002', 'ACTIVE', true, 'Asia/Kolkata', NOW());

      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "city", "address", "phone", "status", "updatedAt") VALUES
        ('o_a1', 't_a', 'Alpha Main', 'alpha-main', 'Chennai', '12 Main Rd', '9999900001', 'ACTIVE', NOW()),
        ('o_b1', 't_b', 'Beta Main', 'beta-main', 'Bengaluru', '34 Beta Rd', '9999900002', 'ACTIVE', NOW());

      INSERT INTO "Membership" ("id", "userId", "tenantId", "outletId", "role", "status", "permissionsJson", "updatedAt") VALUES
        ('m_owner_a', 'u_owner_a', 't_a', NULL, 'OWNER', 'ACTIVE', '[]', NOW()),
        ('m_owner_b', 'u_owner_b', 't_b', NULL, 'OWNER', 'ACTIVE', '[]', NOW());

      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "isActive", "sortOrder") VALUES
        ('plan_growth', 'Growth', 'growth', 199900, 1999000, 5, 25, '[]', true, 1);

      INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "billingCycle", "currentPeriodStart", "currentPeriodEnd", "updatedAt") VALUES
        ('sub_a', 't_a', 'plan_growth', 'ACTIVE', 'MONTHLY', NOW() - INTERVAL '5 days', NOW() + INTERVAL '25 days', NOW());

      INSERT INTO "Table" ("id", "tenantId", "outletId", "number", "capacity", "qrToken") VALUES
        ('tbl_a1', 't_a', 'o_a1', 'T1', 4, 'qr_alpha_1');

      INSERT INTO "Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "subtotalPaise", "taxPaise", "discountPaise", "serviceChargePaise", "totalPaise", "isPaid", "createdAt", "updatedAt") VALUES
        ('ord_a1', 't_a', 'o_a1', 'A-101', 'DINE_IN', 'DINE_IN', 'COMPLETED', 10000, 500, 0, 0, 10500, true, NOW(), NOW()),
        ('ord_b1', 't_b', 'o_b1', 'B-101', 'DINE_IN', 'DINE_IN', 'COMPLETED', 20000, 1000, 0, 0, 21000, true, NOW(), NOW());

      INSERT INTO "InvoiceRecord" ("id", "tenantId", "outletId", "orderId", "invoiceNumber", "publicToken", "tokenExpiresAt", "tokenRevoked", "subtotalPaise", "taxPaise", "discountPaise", "totalPaise") VALUES
        ('inv_a1', 't_a', 'o_a1', 'ord_a1', 'INV-A-101', 'tok_alpha_valid_123', NOW() + INTERVAL '30 days', false, 10000, 500, 0, 10500),
        ('inv_b1_exp', 't_b', 'o_b1', 'ord_b1', 'INV-B-101', 'tok_beta_expired_123', NOW() - INTERVAL '1 day', false, 20000, 1000, 0, 21000);

      INSERT INTO "Feedback" ("id", "tenantId", "outletId", "orderId", "rating", "comment") VALUES
        ('fb_b1', 't_b', 'o_b1', 'ord_b1', 2, 'Beta secret feedback');
    `);

    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = adminUrl;
    process.env.PG_POOL_MAX = "1";
    process.env.JWT_SECRET = "isolated_phase2c4b3b_jwt_secret_key_12345";
    process.env.INVOICE_SIGNING_SECRET = "test-invoice-signing-isolated-32chars!!";
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;

    appPool = new pg.Pool({ connectionString: appUrl, max: 1 });
    appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });

    const dbMod = await import("../src/lib/db");
    (dbMod as any).prisma = appPrisma;

    const rlsCtxMod = await import("../src/lib/rls-context");
    const demoRoute = await import("../src/app/api/demo-requests/route");
    const feedbackRoute = await import("../src/app/api/feedback/route");
    const healthRoute = await import("../src/app/api/health/route");
    const invoicePdfRoute = await import("../src/app/api/invoices/[invoiceNumber]/pdf/route");
    const invoiceStorage = await import("../src/lib/invoice-storage");
    const tokenService = await import("../src/lib/messaging/invoice-token-service");
    const journeyMod = await import("../src/lib/customer-journey");

    let passed = 0;
    const total = 9;

    // 1. Public demo submission & restricted administration
    setActor(null, null);
    const r1Post = await demoRoute.POST(
      makeReq("/api/demo-requests", "POST", {
        name: "Demo Lead",
        email: "lead@demo.test",
        phone: "9876543210",
        restaurantName: "Demo Cafe",
        city: "Chennai",
        message: "Interested",
      })
    );
    assert.equal(r1Post.status, 200);
    const r1GetUnauth = await demoRoute.GET();
    assert.equal(r1GetUnauth.status, 401);
    setActor("clk_owner_a", "t_a");
    const r1GetOwner = await demoRoute.GET();
    assert.equal(r1GetOwner.status, 403);
    setActor("clk_plat_owner");
    const r1GetPlat = await demoRoute.GET();
    assert.equal(r1GetPlat.status, 200);
    const d1Plat = await r1GetPlat.json();
    assert.ok(d1Plat.some((d: any) => d.email === "lead@demo.test"));
    passed++;

    // 2. Health check preserves minimal safe response
    setActor(null, null);
    const r2 = await healthRoute.GET();
    assert.equal(r2.status, 200);
    const d2 = await r2.json();
    assert.equal(d2.status, "ok");
    assert.equal(d2.database?.status, "healthy");
    passed++;

    // 3. Cross-tenant feedback isolation & no arbitrary fallback
    setActor(null, null);
    const r3NoCtx = await feedbackRoute.POST(
      makeReq("/api/feedback", "POST", { tenantId: "default", rating: 5, comment: "Spoof" })
    );
    assert.equal(r3NoCtx.status, 401);
    const r3Qr = await feedbackRoute.POST(
      makeReq("/api/feedback", "POST", { qrToken: "qr_alpha_1", rating: 5, comment: "Great!" })
    );
    assert.equal(r3Qr.status, 200);
    // A guest rates their own bill with its link: once, and only while the link is valid
    const rate = (body: any) => feedbackRoute.POST(makeReq("/api/feedback", "POST", body));
    assert.equal((await rate({ publicToken: "tok_alpha_valid_123" })).status, 400, "a rating must be chosen");
    assert.equal((await rate({ publicToken: "tok_alpha_valid_123", rating: 9 })).status, 400);
    assert.equal((await rate({ publicToken: "demo-table", rating: 5 })).status, 403);
    assert.equal((await rate({ publicToken: "tok_beta_expired_123", rating: 5 })).status, 403);
    assert.equal((await rate({ publicToken: "tok_alpha_valid_123", orderId: "ord_b1", rating: 5 })).status, 403);
    assert.equal((await rate({ publicToken: "tok_alpha_valid_123", rating: 4, comment: "Lovely dosa" })).status, 200);
    assert.equal((await rate({ publicToken: "tok_alpha_valid_123", rating: 1 })).status, 409, "one rating per bill");
    setActor("clk_owner_a", "t_a");
    const r3Cross = await feedbackRoute.GET(makeReq("/api/feedback?tenantId=t_b"));
    assert.equal(r3Cross.status, 403);
    const r3Own = await feedbackRoute.GET(makeReq("/api/feedback"));
    assert.equal(r3Own.status, 200);
    const d3Own = await r3Own.json();
    assert.ok(d3Own.every((f: any) => f.tenantId === "t_a"));
    assert.ok(!d3Own.some((f: any) => f.comment === "Beta secret feedback"));
    assert.deepEqual(
      d3Own.filter((f: any) => f.orderId === "ord_a1").map((f: any) => [f.rating, f.comment, f.outletId]),
      [[4, "Lovely dosa", "o_a1"]]
    );
    passed++;

    // 4. Invalid and expired invoice tokens
    const vInvalid = await tokenService.verifyInvoicePublicToken("bad_token");
    assert.equal(vInvalid.ok, false);
    const vExpired = await tokenService.verifyInvoicePublicToken("tok_beta_expired_123");
    assert.equal(vExpired.ok, false);
    const vValid = await tokenService.verifyInvoicePublicToken("tok_alpha_valid_123", "https://test.local");
    assert.equal(vValid.ok, true);
    assert.equal(vValid.invoice?.invoiceNumber, "INV-A-101");
    passed++;

    // 5. Invoice PDF authorization (unauth 401, cross-tenant 403, bad HMAC 403, valid token/HMAC/owner 200)
    setActor(null, null);
    const r5Unauth = await invoicePdfRoute.GET(
      makeReq("/api/invoices/INV-A-101/pdf"),
      { params: Promise.resolve({ invoiceNumber: "INV-A-101" }) }
    );
    assert.equal(r5Unauth.status, 401);

    const r5BadHmac = await invoicePdfRoute.GET(
      makeReq("/api/invoices/INV-A-101/pdf?tid=t_a&exp=9999999999&sig=bad"),
      { params: Promise.resolve({ invoiceNumber: "INV-A-101" }) }
    );
    assert.equal(r5BadHmac.status, 403);

    const signedUrl = invoiceStorage.buildSignedInvoicePdfUrl("t_a", "INV-A-101", "http://localhost:3000");
    const r5Signed = await invoicePdfRoute.GET(
      makeReq(signedUrl.replace("http://localhost:3000", "")),
      { params: Promise.resolve({ invoiceNumber: "INV-A-101" }) }
    );
    assert.equal(r5Signed.status, 200);
    assert.equal(r5Signed.headers.get("content-type"), "application/pdf");

    setActor("clk_owner_b", "t_b");
    const r5Cross = await invoicePdfRoute.GET(
      makeReq("/api/invoices/INV-A-101/pdf"),
      { params: Promise.resolve({ invoiceNumber: "INV-A-101" }) }
    );
    assert.equal(r5Cross.status, 404);
    passed++;

    // 6. Token revocation and regeneration
    const ownerARls = {
      userId: "u_owner_a",
      clerkUserId: "clk_owner_a",
      tenantId: "t_a",
      outletId: "o_a1",
      accessMode: "tenant_member" as const,
    };
    const regenerated = await tokenService.regenerateInvoicePublicToken(
      {
        invoiceId: "inv_a1",
        tenantId: "t_a",
      },
      { rlsContext: ownerARls }
    );
    assert.ok(regenerated?.publicToken.startsWith("tok_"));
    const vOld = await tokenService.verifyInvoicePublicToken("tok_alpha_valid_123");
    assert.equal(vOld.ok, false);
    const vNew = await tokenService.verifyInvoicePublicToken(regenerated!.publicToken);
    assert.equal(vNew.ok, true);
    const revoked = await tokenService.revokeInvoicePublicToken(
      {
        invoiceId: "inv_a1",
        tenantId: "t_a",
      },
      { rlsContext: ownerARls }
    );
    assert.equal(revoked, true);
    const vAfterRevoke = await tokenService.verifyInvoicePublicToken(regenerated!.publicToken);
    assert.equal(vAfterRevoke.ok, false);
    passed++;

    // 7. Customer journey under RLS
    const journey = await journeyMod.resolveUserCustomerJourney("u_owner_a");
    assert.equal(journey.status, "ACTIVE_PAID_ONBOARDED");
    assert.equal(journey.tenantId, "t_a");
    passed++;

    // 8. Missing-context fail-closed behavior
    const noCtxDemos = await appPrisma.demoRequest.findMany();
    const noCtxFeedback = await appPrisma.feedback.findMany();
    const noCtxInv = await appPrisma.invoiceRecord.findMany();
    assert.equal(noCtxDemos.length, 0);
    assert.equal(noCtxFeedback.length, 0);
    assert.equal(noCtxInv.length, 0);
    passed++;

    // 9. PG_POOL_MAX=1 concurrent requests & GUC reset after COMMIT/ROLLBACK
    setActor("clk_owner_a", "t_a");
    const burst = await Promise.all([
      healthRoute.GET(),
      feedbackRoute.GET(makeReq("/api/feedback")),
      invoicePdfRoute.GET(
        makeReq("/api/invoices/INV-A-101/pdf"),
        { params: Promise.resolve({ invoiceNumber: "INV-A-101" }) }
      ),
    ]);
    for (const res of burst) {
      assert.equal(res.status, 200);
    }
    const gucRows = await appPool.query<{ mode: string | null; tid: string | null }>(
      `SELECT NULLIF(pg_catalog.current_setting('app.access_mode', true), '') AS mode,
              NULLIF(pg_catalog.current_setting('app.current_tenant_id', true), '') AS tid`
    );
    assert.equal(gucRows.rows[0]?.mode ?? null, null);
    assert.equal(gucRows.rows[0]?.tid ?? null, null);
    passed++;

    assert.equal(unexpectedErrors.length, 0, `Unexpected errors: ${unexpectedErrors.join("; ")}`);
    console.log("FINAL_APP_RLS_INTEGRATION_PASSED", JSON.stringify({ passed, total, unexpectedErrors: 0 }));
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
  console.error("FINAL_APP_RLS_INTEGRATION_FAILED:", err);
  process.exit(1);
});
