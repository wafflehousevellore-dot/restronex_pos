/**
 * Phase 57C — Rate-Limit Cleanup Cron Security & Integration Tests (Isolated PG17).
 *
 * Verifies:
 *   1. Missing Authorization returns 401
 *   2. Incorrect bearer token returns 401
 *   3. Missing / empty CRON_SECRET fails closed with 401 (identical error body, no disclosure)
 *   4. No cleanup occurs for unauthorized requests
 *   5. Correct authorization invokes cleanup and returns batchSize: 500
 *   6. Bounded batchSize 500 deletes at most 500 expired rows per invocation
 *   7. Active rate-limit windows remain protected
 *   8. Concurrent cleanup executions remain safe and idempotent
 *   9. Database failure returns generic HTTP 500 without leaking SQL/credentials/internals
 *  10. vercel.json configures /api/cron/cleanup-rate-limits with schedule "17 3 * * *"
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import pg from "pg";

const PORT = 55471;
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

function makeCronGetRequest(authHeader?: string): NextRequest {
  const headers: Record<string, string> = {};
  if (authHeader !== undefined) {
    headers["authorization"] = authHeader;
  }
  return new NextRequest("http://localhost:3000/api/cron/cleanup-rate-limits", {
    method: "GET",
    headers,
  });
}

async function seedBuckets(
  pool: pg.Pool,
  opts: { prefix: string; expiredCount: number; activeCount: number }
) {
  if (opts.expiredCount > 0) {
    await pool.query(
      `INSERT INTO security.rate_limit_bucket ("bucketKey", "count", "resetAt", "updatedAt")
       SELECT $1 || '_exp_' || g, 3, now() - interval '10 minutes', now() - interval '10 minutes'
       FROM generate_series(1, $2) AS g`,
      [opts.prefix, opts.expiredCount]
    );
  }
  if (opts.activeCount > 0) {
    await pool.query(
      `INSERT INTO security.rate_limit_bucket ("bucketKey", "count", "resetAt", "updatedAt")
       SELECT $1 || '_act_' || g, 2, now() + interval '10 minutes', now()
       FROM generate_series(1, $2) AS g`,
      [opts.prefix, opts.activeCount]
    );
  }
}

async function main() {
  const dataDir = `/tmp/restronex_phase57c_pg_${process.pid}`;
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
      "-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "phase57c_test",
    ]);

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/phase57c_test`;
    const appUrl = `postgresql://restronex_app:phase57c_pw@127.0.0.1:${PORT}/phase57c_test`;
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 4 });

    const schemaDdl = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, env: { ...process.env, DATABASE_URL: adminUrl }, maxBuffer: 10 * 1024 * 1024 }
    ).toString("utf8");

    await adminPool.query(
      `CREATE ROLE restronex_app LOGIN PASSWORD 'phase57c_pw' NOSUPERUSER NOBYPASSRLS;`
    );
    await adminPool.query(schemaDdl);
    await adminPool.query(
      fs.readFileSync(
        path.join(ROOT_DIR, "supabase/migrations/20261209000000_phase56_security_hardening.sql"),
        "utf8"
      )
    );

    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = adminUrl;
    const TEST_SECRET = "phase57c-isolated-cron-secret-32chars!!";

    const { GET } = await import("../src/app/api/cron/cleanup-rate-limits/route");

    console.log("==================================================");
    console.log("  Phase 57C Cron Rate-Limit Cleanup Tests");
    console.log("==================================================");

    await seedBuckets(adminPool, { prefix: "unauth", expiredCount: 4, activeCount: 2 });

    await check("1. Missing Authorization returns 401 and performs no cleanup", async () => {
      process.env.CRON_SECRET = TEST_SECRET;
      const res = await GET(makeCronGetRequest());
      assert.equal(res.status, 401);
      const body = await res.json();
      assert.equal(body.error, "Unauthorized");
      const cnt = await adminPool!.query(
        `SELECT count(*)::int AS c FROM security.rate_limit_bucket`
      );
      assert.equal(cnt.rows[0].c, 6);
    });

    await check("2. Incorrect bearer token returns 401 without disclosing secret state", async () => {
      process.env.CRON_SECRET = TEST_SECRET;
      const resWrong = await GET(makeCronGetRequest("Bearer wrong-token-value-with-diff-length"));
      const resSameLen = await GET(
        makeCronGetRequest(`Bearer ${"x".repeat(TEST_SECRET.length)}`)
      );
      assert.equal(resWrong.status, 401);
      assert.equal(resSameLen.status, 401);
      assert.deepEqual(await resWrong.json(), { error: "Unauthorized" });
      assert.deepEqual(await resSameLen.json(), { error: "Unauthorized" });
    });

    await check("3. Missing or empty CRON_SECRET fails closed with identical 401", async () => {
      delete process.env.CRON_SECRET;
      const resMissing = await GET(makeCronGetRequest(`Bearer ${TEST_SECRET}`));
      assert.equal(resMissing.status, 401);
      assert.deepEqual(await resMissing.json(), { error: "Unauthorized" });

      process.env.CRON_SECRET = "   ";
      const resEmpty = await GET(makeCronGetRequest("Bearer    "));
      assert.equal(resEmpty.status, 401);
      assert.deepEqual(await resEmpty.json(), { error: "Unauthorized" });

      const cnt = await adminPool!.query(
        `SELECT count(*)::int AS c FROM security.rate_limit_bucket`
      );
      assert.equal(cnt.rows[0].c, 6);
    });

    await check("4-6. Authorized GET invokes cleanup with batchSize 500 and preserves active windows", async () => {
      process.env.CRON_SECRET = TEST_SECRET;
      await adminPool!.query(`DELETE FROM security.rate_limit_bucket`);
      await seedBuckets(adminPool!, { prefix: "batch", expiredCount: 505, activeCount: 3 });

      const res1 = await GET(makeCronGetRequest(`Bearer ${TEST_SECRET}`));
      assert.equal(res1.status, 200);
      const body1 = await res1.json();
      assert.equal(body1.ok, true);
      assert.equal(body1.batchSize, 500);
      assert.equal(body1.deleted, 500);

      const res2 = await GET(makeCronGetRequest(`Bearer ${TEST_SECRET}`));
      assert.equal(res2.status, 200);
      const body2 = await res2.json();
      assert.equal(body2.ok, true);
      assert.equal(body2.batchSize, 500);
      assert.equal(body2.deleted, 5);

      const remaining = await adminPool!.query(
        `SELECT "bucketKey" FROM security.rate_limit_bucket ORDER BY "bucketKey"`
      );
      assert.equal(remaining.rowCount, 3);
      assert.ok(remaining.rows.every((r) => r.bucketKey.startsWith("batch_act_")));
    });

    await check("7. Concurrent cleanup executions remain safe and protect active windows", async () => {
      process.env.CRON_SECRET = TEST_SECRET;
      await adminPool!.query(`DELETE FROM security.rate_limit_bucket`);
      await seedBuckets(adminPool!, { prefix: "conc", expiredCount: 600, activeCount: 4 });

      const [r1, r2] = await Promise.all([
        GET(makeCronGetRequest(`Bearer ${TEST_SECRET}`)),
        GET(makeCronGetRequest(`Bearer ${TEST_SECRET}`)),
      ]);
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      const b1 = await r1.json();
      const b2 = await r2.json();
      assert.equal(b1.deleted + b2.deleted, 600);

      const remaining = await adminPool!.query(
        `SELECT "bucketKey" FROM security.rate_limit_bucket ORDER BY "bucketKey"`
      );
      assert.equal(remaining.rowCount, 4);
      assert.ok(remaining.rows.every((r) => r.bucketKey.startsWith("conc_act_")));
    });

    await check("8-9. Database failure returns generic 500 without leaking SQL/credentials/internals", async () => {
      process.env.CRON_SECRET = TEST_SECRET;
      await adminPool!.query(`REVOKE DELETE ON security.rate_limit_bucket FROM restronex_app`);
      const res = await GET(makeCronGetRequest(`Bearer ${TEST_SECRET}`));
      assert.equal(res.status, 500);
      const text = await res.text();
      assert.equal(text, JSON.stringify({ error: "Internal server error" }));
      assert.ok(!text.includes("rate_limit_bucket"));
      assert.ok(!text.includes("security"));
      assert.ok(!text.includes("DELETE"));
      assert.ok(!text.includes("permission"));
      assert.ok(!text.includes("postgres"));
      await adminPool!.query(`GRANT DELETE ON security.rate_limit_bucket TO restronex_app`);
    });

    await check("10. vercel.json schedules /api/cron/cleanup-rate-limits at 17 3 * * *", async () => {
      const vercelPath = path.join(ROOT_DIR, "vercel.json");
      assert.ok(fs.existsSync(vercelPath), "vercel.json must exist");
      const parsed = JSON.parse(fs.readFileSync(vercelPath, "utf8"));
      assert.ok(Array.isArray(parsed.crons));
      const matches = parsed.crons.filter(
        (c: any) => c.path === "/api/cron/cleanup-rate-limits"
      );
      assert.equal(matches.length, 1);
      assert.equal(matches[0].schedule, "17 3 * * *");
    });

    console.log("==================================================");
    console.log(`Results: ${passed} passed, ${failed} failed`);
    console.log("==================================================");
    if (failed > 0) process.exitCode = 1;
  } finally {
    try {
      const { prisma } = await import("../src/lib/db");
      await prisma.$disconnect().catch(() => {});
    } catch {}
    if (adminPool) await adminPool.end().catch(() => {});
    try {
      execFileSync(findPgBin("pg_ctl"), ["-D", dataDir, "stop", "-m", "immediate"], {
        stdio: "ignore",
      });
    } catch {}
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
    if (fs.existsSync(logFile)) fs.rmSync(logFile, { force: true });
  }
}

main().catch((err) => {
  console.error("PHASE57C_FAILED:", err);
  process.exit(1);
});
