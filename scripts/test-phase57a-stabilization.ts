/**
 * Phase 57A — Stabilization Remediation Tests (Isolated PG17).
 *
 * Verifies:
 *   1. Day-end validation: OPEN, PREPARING, READY, SERVED, cross-midnight, COMPLETED, CANCELLED, cross-tenant
 *   2. Pagination helper & /api/suppliers bounded pagination + tenant isolation
 *   3. R2 token secret: missing, short, and valid secret behavior (no fallback to JWT_SECRET or hardcoded string)
 *   4. Rate-limit cleanup: bounded batch deletion, active bucket preservation, concurrent safety
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import jwt from "jsonwebtoken";
import { NextRequest } from "next/server";
import pg from "pg";

const PORT = 55469;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");

function findPgBin(tool: string): string {
  const p = path.join(PG_BIN, tool);
  return fs.existsSync(p) ? p : tool;
}

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`  ✗ ${name}: ${err?.stack || err?.message || err}`);
  }
}

async function main() {
  const dataDir = `/tmp/restronex_phase57a_pg_${process.pid}`;
  const logFile = `${dataDir}.log`;
  if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });

  let adminPool: pg.Pool | null = null;
  try {
    execFileSync(findPgBin("initdb"), [
      "-D", dataDir, "-U", "postgres", "--auth=trust", "--encoding=UTF8", "--locale=C",
    ]);
    execFileSync(findPgBin("pg_ctl"), [
      "-D", dataDir, "-l", logFile, "-o", `-p ${PORT} -h 127.0.0.1 -k ${dataDir}`, "start",
    ]);
    execFileSync(findPgBin("createdb"), [
      "-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "phase57a_test",
    ]);

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/phase57a_test`;
    const appUrl = `postgresql://restronex_app:phase57a_pw@127.0.0.1:${PORT}/phase57a_test`;
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 4 });

    const schemaDdl = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, env: { ...process.env, DATABASE_URL: adminUrl }, maxBuffer: 10 * 1024 * 1024 }
    ).toString("utf8");

    await adminPool.query(`CREATE ROLE restronex_app LOGIN PASSWORD 'phase57a_pw' NOSUPERUSER NOBYPASSRLS;`);
    await adminPool.query(schemaDdl);
    await adminPool.query(
      fs.readFileSync(path.join(ROOT_DIR, "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"), "utf8")
    );
    await adminPool.query(
      fs.readFileSync(path.join(ROOT_DIR, "supabase/migrations/20261209000000_phase56_security_hardening.sql"), "utf8")
    );

    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = adminUrl;
    process.env.JWT_SECRET = "phase57a-isolated-jwt-secret-32chars!!";

    // Seed Tenant A, Tenant B, Outlet A1, Owner A, Suppliers
    await adminPool.query(`
      INSERT INTO public."Tenant" ("id", "name", "slug", "businessType", "email", "phone", "timeZone", "updatedAt")
      VALUES ('t_a', 'Tenant A', 'tenant-a', 'Restaurant', 'a@test.local', '9000000001', 'Asia/Kolkata', now()),
             ('t_b', 'Tenant B', 'tenant-b', 'Restaurant', 'b@test.local', '9000000002', 'Asia/Kolkata', now());
      INSERT INTO public."Outlet" ("id", "tenantId", "name", "slug", "address", "city", "phone", "updatedAt")
      VALUES ('o_a1', 't_a', 'Outlet A1', 'o-a1', 'Addr A1', 'BLR', '9000000001', now()),
             ('o_b1', 't_b', 'Outlet B1', 'o-b1', 'Addr B1', 'BLR', '9000000002', now());
      INSERT INTO public."User" ("id", "clerkId", "email", "name", "role", "updatedAt")
      VALUES ('u_a', 'clk_a', 'owner_a@test.local', 'Owner A', 'OWNER', now());
      INSERT INTO public."Membership" ("id", "userId", "tenantId", "role", "status", "updatedAt")
      VALUES ('m_a', 'u_a', 't_a', 'OWNER', 'ACTIVE', now());
      INSERT INTO public."Supplier" ("id", "tenantId", "name")
      VALUES ('s1', 't_a', 'Alpha Supply'),
             ('s2', 't_a', 'Beta Supply'),
             ('s3', 't_a', 'Gamma Supply'),
             ('sb1', 't_b', 'Tenant B Supply');
    `);

    // Mock @clerk/nextjs/server & next/headers for route handler tests
    const sessionJwt = jwt.sign(
      { sub: "u_a", email: "owner_a@test.local", name: "Owner A", isPlatformAdmin: false },
      process.env.JWT_SECRET!,
      { expiresIn: "1h" }
    );
    const Module = require("node:module");
    const origLoad = Module._load;
    Module._load = function (request: string, parent: unknown, isMain: boolean) {
      if (request === "@clerk/nextjs/server") {
        return {
          auth: async () => ({ userId: null, orgId: null }),
          currentUser: async () => null,
        };
      }
      if (request === "next/headers") {
        return {
          cookies: async () => ({
            get: (name: string) =>
              name === "restronex_session"
                ? { name, value: sessionJwt }
                : name === "restronex_org"
                  ? { name, value: "t_a" }
                  : undefined,
            set: () => {},
            getAll: () => [],
          }),
          headers: async () => new Headers(),
        };
      }
      return origLoad.apply(this, [request, parent, isMain]);
    };

    const { closeOutletDayEnd } = await import("../src/lib/day-end-service");
    const { parsePaginationParams } = await import("../src/lib/pagination");
    const { getSignedDownloadUrl } = await import("../src/lib/cloudflare/r2-storage");
    const { cleanupExpiredRateLimitBuckets, checkRateLimit } = await import("../src/lib/rate-limit");
    const { GET: suppliersGET } = await import("../src/app/api/suppliers/route");

    console.log("==================================================");
    console.log("  Phase 57A Stabilization Remediation Tests");
    console.log("==================================================");

    // 1. Day-End Validation
    for (const status of ["OPEN", "PREPARING", "READY", "SERVED"] as const) {
      await check(`F1: Day-End blocks ${status} order with 409`, async () => {
        const oid = `ord_${status}`;
        await adminPool!.query(
          `INSERT INTO public."Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "subtotalPaise", "taxPaise", "discountPaise", "totalPaise", "updatedAt")
           VALUES ($1, 't_a', 'o_a1', $2, 'DINE_IN', 'DINE_IN', $3, 1000, 50, 0, 1050, now())`,
          [oid, `ORD-${status}`, status]
        );
        const res = await closeOutletDayEnd({ tenantId: "t_a", outletId: "o_a1", userId: "u_a" });
        assert.equal("error" in res && res.status, 409);
        await adminPool!.query(`DELETE FROM public."Order" WHERE id = $1`, [oid]);
      });
    }

    await check("F1: Day-End blocks cross-midnight unfinished order", async () => {
      await adminPool!.query(
        `INSERT INTO public."Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "subtotalPaise", "taxPaise", "discountPaise", "totalPaise", "createdAt", "updatedAt")
         VALUES ('ord_ym', 't_a', 'o_a1', 'ORD-YM', 'DINE_IN', 'DINE_IN', 'OPEN', 1000, 50, 0, 1050, now() - interval '2 days', now() - interval '2 days')`
      );
      const res = await closeOutletDayEnd({ tenantId: "t_a", outletId: "o_a1", userId: "u_a" });
      assert.equal("error" in res && res.status, 409);
      await adminPool!.query(`DELETE FROM public."Order" WHERE id = 'ord_ym'`);
    });

    await check("F1: Day-End allows COMPLETED and CANCELLED orders (200)", async () => {
      await adminPool!.query(
        `INSERT INTO public."Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "subtotalPaise", "taxPaise", "discountPaise", "totalPaise", "updatedAt")
         VALUES ('ord_comp', 't_a', 'o_a1', 'ORD-COMP', 'DINE_IN', 'DINE_IN', 'COMPLETED', 1000, 50, 0, 1050, now()),
                ('ord_canc', 't_a', 'o_a1', 'ORD-CANC', 'DINE_IN', 'DINE_IN', 'CANCELLED', 1000, 50, 0, 1050, now())`
      );
      const res = await closeOutletDayEnd({ tenantId: "t_a", outletId: "o_a1", userId: "u_a" });
      assert.ok(!("error" in res), "expected Day-End summary, not error");
    });

    await check("F1: Day-End rejects cross-tenant outlet access (403)", async () => {
      const res = await closeOutletDayEnd({ tenantId: "t_a", outletId: "o_b1", userId: "u_a" });
      assert.equal("error" in res && res.status, 403);
    });

    // 2. API Pagination
    await check("F2: parsePaginationParams handles defaults, clamping, invalid inputs, and boundaries", () => {
      assert.deepEqual(parsePaginationParams(new URLSearchParams()), { page: 1, limit: 50, skip: 0 });
      assert.deepEqual(parsePaginationParams(new URLSearchParams("page=3&limit=999")), { page: 3, limit: 100, skip: 200 });
      assert.deepEqual(parsePaginationParams(new URLSearchParams("page=-2&limit=abc")), { page: 1, limit: 50, skip: 0 });
    });

    await check("F2: GET /api/suppliers paginates deterministically and preserves tenant isolation", async () => {
      const r1 = await suppliersGET(new NextRequest("http://localhost/api/suppliers?page=1&limit=2"));
      assert.equal(r1.status, 200);
      assert.equal(r1.headers.get("x-total-count"), "3");
      assert.equal(r1.headers.get("x-has-more"), "true");
      const d1 = await r1.json();
      assert.equal(d1.length, 2);
      assert.equal(d1[0].name, "Alpha Supply");

      const r2 = await suppliersGET(new NextRequest("http://localhost/api/suppliers?page=2&limit=2"));
      assert.equal(r2.headers.get("x-has-more"), "false");
      const d2 = await r2.json();
      assert.equal(d2.length, 1);
      assert.equal(d2[0].name, "Gamma Supply");
      assert.ok(!d1.concat(d2).some((s: any) => s.tenantId === "t_b"));
    });

    // 3. R2 Secret Hardening
    await check("F3: getSignedR2Url fails closed when CLOUDFLARE_R2_TOKEN_SECRET is missing or short", async () => {
      const prevDomain = process.env.CLOUDFLARE_R2_PUBLIC_DOMAIN;
      const prevSec = process.env.CLOUDFLARE_R2_TOKEN_SECRET;
      try {
        process.env.CLOUDFLARE_R2_PUBLIC_DOMAIN = "cdn.restronex.invalid";
        delete process.env.CLOUDFLARE_R2_TOKEN_SECRET;
        await assert.rejects(() => getSignedDownloadUrl("t_a", "t_a/menu/item.png"), /CLOUDFLARE_R2_TOKEN_SECRET_MISSING/);

        process.env.CLOUDFLARE_R2_TOKEN_SECRET = "too-short";
        await assert.rejects(() => getSignedDownloadUrl("t_a", "t_a/menu/item.png"), /CLOUDFLARE_R2_TOKEN_SECRET_MISSING/);

        process.env.CLOUDFLARE_R2_TOKEN_SECRET = "phase57a-r2-signing-secret-32chars!!";
        const signed = await getSignedDownloadUrl("t_a", "t_a/menu/item.png");
        assert.ok(signed.startsWith("https://cdn.restronex.invalid/t_a/menu/item.png?exp="));
      } finally {
        if (prevDomain !== undefined) process.env.CLOUDFLARE_R2_PUBLIC_DOMAIN = prevDomain;
        else delete process.env.CLOUDFLARE_R2_PUBLIC_DOMAIN;
        if (prevSec !== undefined) process.env.CLOUDFLARE_R2_TOKEN_SECRET = prevSec;
        else delete process.env.CLOUDFLARE_R2_TOKEN_SECRET;
      }
    });

    // 4. Rate-limit cleanup
    await check("F4: cleanupExpiredRateLimitBuckets deletes expired rows in bounded batches and preserves active rows", async () => {
      await checkRateLimit("active:bucket", { limit: 5, windowSeconds: 300 });
      await adminPool!.query(`
        INSERT INTO security.rate_limit_bucket ("bucketKey", "count", "resetAt", "updatedAt")
        VALUES ('exp_1', 3, now() - interval '120 seconds', now()),
               ('exp_2', 4, now() - interval '90 seconds', now())
      `);
      const c1 = await cleanupExpiredRateLimitBuckets({ batchSize: 1, graceSeconds: 60 });
      assert.equal(c1.deleted, 1);
      const [c2, c3] = await Promise.all([
        cleanupExpiredRateLimitBuckets({ batchSize: 5, graceSeconds: 60 }),
        cleanupExpiredRateLimitBuckets({ batchSize: 5, graceSeconds: 60 }),
      ]);
      assert.equal(c2.deleted + c3.deleted, 1);
      const remaining = (await adminPool!.query(`SELECT count(*)::int AS cnt FROM security.rate_limit_bucket`)).rows[0].cnt;
      assert.equal(remaining, 1);
    });

    console.log("==================================================");
    console.log(`Results: ${passed} passed, ${failed} failed`);
    console.log("==================================================");
    if (failed > 0) process.exit(1);
  } finally {
    if (adminPool) await adminPool.end().catch(() => {});
    try {
      execFileSync(findPgBin("pg_ctl"), ["-D", dataDir, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    } catch {}
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(logFile, { force: true });
  }
}

main().catch((err) => {
  console.error("PHASE57A_FAILED:", err);
  process.exit(1);
});
