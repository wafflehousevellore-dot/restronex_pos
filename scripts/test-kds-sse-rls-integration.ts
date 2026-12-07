import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import jwt from "jsonwebtoken";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { NextRequest } from "next/server";

const PORT = 55443;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const DATA_DIR = `/tmp/restronex_kds_sse_rls_${process.pid}`;
const LOG_FILE = `${DATA_DIR}/postgres.log`;
const MIGRATION_SQL = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);

const USERS_BY_CLERK: Record<string, { id: string; email: string; name: string }> = {
  clk_staff_a1: { id: "u_staff_a1", email: "staffa1@alpha.test", name: "Staff A1" },
  clk_staff_a2: { id: "u_staff_a2", email: "staffa2@alpha.test", name: "Staff A2" },
  clk_owner_b: { id: "u_owner_b", email: "ownerb@beta.test", name: "Owner B" },
};

let activeClerkUserId: string | null = "clk_staff_a1";

const originalLoad = (Module as any)._load;
(Module as any)._load = function patchedLoad(request: string, parent: any, isMain: boolean) {
  if (request === "@clerk/nextjs/server") {
    return {
      auth: async () => ({
        userId: activeClerkUserId,
        orgId: null,
        sessionId: activeClerkUserId ? "sess_isolated" : null,
        sessionClaims: activeClerkUserId ? { sub: activeClerkUserId } : null,
      }),
      currentUser: async () => {
        if (!activeClerkUserId) return null;
        const u = USERS_BY_CLERK[activeClerkUserId];
        return {
          id: activeClerkUserId,
          primaryEmailAddressId: `em_${activeClerkUserId}`,
          emailAddresses: u
            ? [{ id: `em_${activeClerkUserId}`, emailAddress: u.email, verification: { status: "verified" } }]
            : [],
          firstName: u?.name ?? "User",
          lastName: "",
          fullName: u?.name ?? "User",
        };
      },
      clerkClient: async () => ({
        users: {
          getUser: async (id: string) => {
            const u = USERS_BY_CLERK[id];
            return {
              id,
              emailAddresses: u ? [{ emailAddress: u.email }] : [],
              firstName: u?.name ?? "User",
              lastName: "",
            };
          },
        },
      }),
    };
  }
  if (request === "next/headers") {
    return {
      cookies: async () => ({
        get: (name: string) => {
          if (name === "restronex_session" && activeClerkUserId && USERS_BY_CLERK[activeClerkUserId]) {
            const u = USERS_BY_CLERK[activeClerkUserId];
            const token = jwt.sign(
              { sub: u.id, email: u.email, name: u.name, isPlatformAdmin: false },
              process.env.JWT_SECRET!,
              { expiresIn: "1h" }
            );
            return { name, value: token };
          }
          return undefined;
        },
        getAll: () => [],
      }),
      headers: async () => new Headers({ "x-forwarded-proto": "https", host: "test.restronex.local" }),
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

function runPgBin(bin: string, args: string[], env?: Record<string, string>) {
  return execFileSync(path.join(PG_BIN, bin), args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...env },
  });
}

async function waitForPostgres(url: string) {
  for (let i = 0; i < 40; i++) {
    const client = new pg.Client({ connectionString: url });
    try {
      await client.connect();
      await client.query("SELECT 1");
      await client.end();
      return;
    } catch {
      await client.end().catch(() => {});
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  throw new Error("Timed out waiting for PostgreSQL 17");
}

async function readSseChunksUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (accumulated: string) => boolean,
  timeoutMs = 1500
): Promise<{ text: string; done: boolean }> {
  const decoder = new TextDecoder();
  let text = "";
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const remaining = Math.max(10, deadline - Date.now());
    const readPromise = reader.read();
    const timeoutPromise = new Promise<{ value?: Uint8Array; done: boolean; timedOut: true }>((resolve) =>
      setTimeout(() => resolve({ done: false, timedOut: true }), remaining)
    );
    const res: any = await Promise.race([readPromise, timeoutPromise]);
    if (res.timedOut) {
      return { text, done: false };
    }
    if (res.value) {
      text += decoder.decode(res.value, { stream: true });
    }
    if (res.done) {
      return { text, done: true };
    }
    if (predicate(text)) {
      return { text, done: false };
    }
  }
  return { text, done: false };
}

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let pgProcess: ChildProcess | null = null;
  let adminPool: pg.Pool | null = null;
  let appPool: pg.Pool | null = null;
  let prisma: PrismaClient | null = null;

  try {
    runPgBin("initdb", ["-D", DATA_DIR, "-U", "postgres", "--auth=trust", "--encoding=UTF8", "--locale=C"]);
    runPgBin("pg_ctl", [
      "-D",
      DATA_DIR,
      "-l",
      LOG_FILE,
      "-o",
      `-p ${PORT} -h 127.0.0.1 -k ${DATA_DIR}`,
      "start",
    ]);

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/postgres`;
    const appUrl = `postgresql://restronex_app:restronex_app_pw@127.0.0.1:${PORT}/postgres`;
    await waitForPostgres(adminUrl);

    const schemaSql = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 }
    );

    adminPool = new pg.Pool({ connectionString: adminUrl, max: 4 });
    await adminPool.query(schemaSql);
    await adminPool.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'restronex_app') THEN
          CREATE ROLE restronex_app LOGIN PASSWORD 'restronex_app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
        END IF;
      END
      $$;
    `);
    await adminPool.query(fs.readFileSync(MIGRATION_SQL, "utf8"));

    await adminPool.query(`
      INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
        ('u_staff_a1', 'clk_staff_a1', 'staffa1@alpha.test', 'Staff A1', 'KITCHEN_STAFF', false, NOW()),
        ('u_staff_a2', 'clk_staff_a2', 'staffa2@alpha.test', 'Staff A2', 'KITCHEN_STAFF', false, NOW()),
        ('u_owner_b', 'clk_owner_b', 'ownerb@beta.test', 'Owner B', 'OWNER', false, NOW());

      INSERT INTO "Tenant" ("id", "name", "slug", "businessType", "email", "phone", "status", "onboardingComplete", "timeZone", "updatedAt") VALUES
        ('t_a', 'Alpha Kitchen', 'alpha-kitchen', 'Restaurant', 'ownera@alpha.test', '9999900001', 'ACTIVE', true, 'Asia/Kolkata', NOW()),
        ('t_b', 'Beta Bistro', 'beta-bistro', 'Restaurant', 'ownerb@beta.test', '9999900002', 'ACTIVE', true, 'Asia/Kolkata', NOW());

      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "city", "address", "phone", "status", "updatedAt") VALUES
        ('o_a1', 't_a', 'Alpha Main', 'alpha-main', 'Chennai', '12 Main Rd', '9999900001', 'ACTIVE', NOW()),
        ('o_a2', 't_a', 'Alpha Annex', 'alpha-annex', 'Chennai', '14 Main Rd', '9999900003', 'ACTIVE', NOW()),
        ('o_b1', 't_b', 'Beta Main', 'beta-main', 'Bengaluru', '34 Beta Rd', '9999900002', 'ACTIVE', NOW());

      INSERT INTO "Membership" ("id", "userId", "tenantId", "outletId", "role", "status", "permissionsJson", "updatedAt") VALUES
        ('m_staff_a1', 'u_staff_a1', 't_a', 'o_a1', 'KITCHEN_STAFF', 'ACTIVE', '["kitchen.view"]', NOW()),
        ('m_staff_a2', 'u_staff_a2', 't_a', NULL, 'KITCHEN_STAFF', 'ACTIVE', '["kitchen.view"]', NOW()),
        ('m_owner_b', 'u_owner_b', 't_b', NULL, 'OWNER', 'ACTIVE', '[]', NOW());

      INSERT INTO "OutletMember" ("id", "membershipId", "outletId", "status") VALUES
        ('om_a2', 'm_staff_a2', 'o_a2', 'ACTIVE');

      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "isActive", "sortOrder") VALUES
        ('plan_growth', 'Growth', 'growth', 199900, 1999000, 5, 25, '[]', true, 1);

      INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "billingCycle", "currentPeriodStart", "currentPeriodEnd", "updatedAt") VALUES
        ('sub_a', 't_a', 'plan_growth', 'ACTIVE', 'MONTHLY', NOW() - INTERVAL '5 days', NOW() + INTERVAL '25 days', NOW()),
        ('sub_b', 't_b', 'plan_growth', 'ACTIVE', 'MONTHLY', NOW() - INTERVAL '5 days', NOW() + INTERVAL '25 days', NOW());
    `);

    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = appUrl;
    process.env.PG_POOL_MAX = "1";
    process.env.JWT_SECRET = "test-jwt-secret-isolated-kds-sse-32chars!!";

    appPool = new pg.Pool({ connectionString: appUrl, max: 1 });
    const adapter = new PrismaPg(appPool);
    prisma = new PrismaClient({ adapter });
    (globalThis as any).prisma = prisma;
    (globalThis as any).prismaGlobal = prisma;
    (globalThis as any).pgPoolGlobal = appPool;

    const { GET: kdsStreamGet } = require("../src/app/api/kds/stream/route");
    const { createKdsSseResponse, revalidateKdsAuthorization } = require("../src/lib/kds-stream");
    const { broadcastKdsEvent, kdsEmitter } = require("../src/lib/kds-events");
    const { withRlsTransaction } = require("../src/lib/rls-context");

    let passed = 0;

    // 1. Authorized connection succeeds & strips customer PII
    activeClerkUserId = "clk_staff_a1";
    const ac1 = new AbortController();
    const req1 = new NextRequest("http://localhost:3000/api/kds/stream", { signal: ac1.signal });
    const res1 = await kdsStreamGet(req1);
    if (res1.status !== 200) {
      console.error("RES1_ERR:", res1.status, await res1.clone().text());
    }
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get("Content-Type"), "text/event-stream");
    const reader1 = res1.body!.getReader();
    const init1 = await readSseChunksUntil(reader1, (t) => t.includes("event: connected"));
    assert.ok(init1.text.includes('"tenantId":"t_a"'));
    assert.ok(init1.text.includes('"outletIds":["o_a1"]'));

    broadcastKdsEvent({
      type: "NEW_ORDER",
      tenantId: "t_a",
      outletId: "o_a1",
      orderId: "ord_1",
      orderNumber: "ORD-101",
      customerName: "Sensitive Customer Name",
      itemsSummary: "2x Dosa",
      payload: { customerPhone: "9876543210" },
    });
    const ev1 = await readSseChunksUntil(reader1, (t) => t.includes("ORD-101"));
    assert.ok(ev1.text.includes("ORD-101"));
    assert.ok(!ev1.text.includes("Sensitive Customer Name"), "Customer name PII must be stripped");
    assert.ok(!ev1.text.includes("9876543210"), "Nested payload PII must be stripped");

    // 2. Unauthorized outlet receives no events & direct unauthorized outlet request returns 403
    const unauthOutletReq = new NextRequest("http://localhost:3000/api/kds/stream?outletId=o_a2");
    const unauthOutletRes = await kdsStreamGet(unauthOutletReq);
    assert.equal(unauthOutletRes.status, 403);

    broadcastKdsEvent({
      type: "NEW_ORDER",
      tenantId: "t_a",
      outletId: "o_a2",
      orderNumber: "ORD-ANNEX-SECRET",
    });
    broadcastKdsEvent({
      type: "NEW_ORDER",
      tenantId: "t_b",
      outletId: "o_b1",
      orderNumber: "ORD-BETA-SECRET",
    });
    const leakCheck = await readSseChunksUntil(reader1, (t) => t.includes("SECRET"), 200);
    assert.ok(!leakCheck.text.includes("ORD-ANNEX-SECRET"));
    assert.ok(!leakCheck.text.includes("ORD-BETA-SECRET"));
    passed += 2;

    // 3. No DB transaction remains open during idle streaming (PG_POOL_MAX=1 proof)
    const idleInTx = await adminPool.query(
      `SELECT count(*)::int AS cnt FROM pg_stat_activity WHERE usename = 'restronex_app' AND state = 'idle in transaction'`
    );
    assert.equal(idleInTx.rows[0].cnt, 0);
    const poolCheck = await withRlsTransaction(
      { userId: "u_staff_a1", clerkUserId: "clk_staff_a1", tenantId: "t_a", accessMode: "tenant_member" },
      async (tx) => tx.outlet.findMany({ select: { id: true } })
    );
    assert.equal(poolCheck.length, 1);
    passed++;

    ac1.abort();
    await reader1.cancel().catch(() => {});
    assert.equal(kdsEmitter.listenerCount("kds:t_a:*"), 0, "Listeners must be cleaned up on abort");

    // 4. Tenant switching cannot leak events
    const crossTenantReq = new NextRequest("http://localhost:3000/api/kds/stream?tenantId=t_b");
    const crossTenantRes = await kdsStreamGet(crossTenantReq);
    assert.equal(crossTenantRes.status, 403);
    passed++;

    // 5. Suspended membership closes the stream immediately on revalidation
    const acSusp = new AbortController();
    const reqSusp = new NextRequest("http://localhost:3000/api/kds/stream?outletId=o_a1", {
      signal: acSusp.signal,
    });
    const resSusp = await createKdsSseResponse(reqSusp, {
      revalidationIntervalMs: 60,
      heartbeatIntervalMs: 5000,
    });
    assert.equal(resSusp.status, 200);
    const readerSusp = resSusp.body!.getReader();
    await readSseChunksUntil(readerSusp, (t) => t.includes("event: connected"));

    await adminPool.query(`UPDATE "Membership" SET "status" = 'SUSPENDED' WHERE "id" = 'm_staff_a1'`);
    const suspClose = await readSseChunksUntil(readerSusp, () => false, 800);
    assert.equal(suspClose.done, true, "Stream must close when membership is suspended");
    assert.ok(suspClose.text.includes("event: unauthorized"));
    assert.equal(kdsEmitter.listenerCount("kds:t_a:o_a1"), 0);
    passed++;

    // 6. Revoked outlet access closes the stream immediately on revalidation
    activeClerkUserId = "clk_staff_a2";
    const acRev = new AbortController();
    const reqRev = new NextRequest("http://localhost:3000/api/kds/stream?outletId=o_a2", {
      signal: acRev.signal,
    });
    const resRev = await createKdsSseResponse(reqRev, {
      revalidationIntervalMs: 60,
      heartbeatIntervalMs: 5000,
    });
    assert.equal(resRev.status, 200);
    const readerRev = resRev.body!.getReader();
    await readSseChunksUntil(readerRev, (t) => t.includes("event: connected"));

    await adminPool.query(`UPDATE "OutletMember" SET "status" = 'SUSPENDED' WHERE "id" = 'om_a2'`);
    const revClose = await readSseChunksUntil(readerRev, () => false, 800);
    assert.equal(revClose.done, true, "Stream must close when outlet access is revoked");
    assert.ok(revClose.text.includes("event: unauthorized"));
    assert.equal(kdsEmitter.listenerCount("kds:t_a:o_a2"), 0);
    passed++;

    // 7. Missing context fails closed
    activeClerkUserId = null;
    const unauthReq = new NextRequest("http://localhost:3000/api/kds/stream");
    const unauthRes = await kdsStreamGet(unauthReq);
    assert.equal(unauthRes.status, 401);

    const missingCtxReval = await revalidateKdsAuthorization({
      userId: "",
      tenantId: "",
    });
    assert.equal(missingCtxReval.authorized, false);
    assert.equal(missingCtxReval.reason, "missing_context");

    const noCtxRows = await prisma.membership.findMany();
    assert.equal(noCtxRows.length, 0, "Direct query without RLS context must return 0 rows");
    passed++;

    // 8. No overlapping revalidation or resource leak under rapid interval
    activeClerkUserId = "clk_owner_b";
    const acOverlap = new AbortController();
    const reqOverlap = new NextRequest("http://localhost:3000/api/kds/stream", {
      signal: acOverlap.signal,
    });
    const resOverlap = await createKdsSseResponse(reqOverlap, {
      revalidationIntervalMs: 15,
      heartbeatIntervalMs: 5000,
    });
    assert.equal(resOverlap.status, 200);
    const readerOverlap = resOverlap.body!.getReader();
    await readSseChunksUntil(readerOverlap, (t) => t.includes("event: connected"));
    await new Promise((r) => setTimeout(r, 120));
    await readerOverlap.cancel();
    acOverlap.abort();
    assert.equal(kdsEmitter.listenerCount("kds:t_b:*"), 0, "All listeners must be removed on cancel");
    passed++;

    console.log("KDS_SSE_RLS_INTEGRATION_PASSED", JSON.stringify({ passed, total: 8, unexpectedErrors: 0 }));
  } finally {
    await prisma?.$disconnect().catch(() => {});
    await appPool?.end().catch(() => {});
    await adminPool?.end().catch(() => {});
    try {
      runPgBin("pg_ctl", ["-D", DATA_DIR, "stop", "-m", "immediate"]);
    } catch {
      // already stopped
    }
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("KDS_SSE_RLS_INTEGRATION_FAILED:", err);
  process.exit(1);
});
