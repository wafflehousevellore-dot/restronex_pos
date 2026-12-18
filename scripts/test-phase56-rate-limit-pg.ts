/**
 * Phase 56 (C6) — verifies the distributed rate limiter against a real
 * PostgreSQL 17 instance and the Phase 56 migration.
 *
 * Asserts:
 *   - fixed-window limits are enforced (2 allowed, 3rd denied)
 *   - the stored bucket key is a SHA-256 hash (no raw IP/PII)
 *   - a missing bucket table degrades to the in-memory fallback instead of
 *     crashing the auth endpoint
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const PORT = 55441;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261209000000_phase56_security_hardening.sql"
);

function findPgBin(tool: string): string {
  const p = path.join(PG_BIN, tool);
  return fs.existsSync(p) ? p : tool;
}

async function main() {
  const dataDir = `/tmp/restronex_phase56_pg_${process.pid}`;
  const logFile = `${dataDir}.log`;
  if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });

  let adminPool: pg.Pool | null = null;
  try {
    delete process.env.DATABASE_URL;
    delete process.env.DIRECT_URL;

    execFileSync(findPgBin("initdb"), [
      "-D", dataDir, "-U", "postgres", "--auth=trust", "--encoding=UTF8", "--locale=C",
    ]);
    execFileSync(findPgBin("pg_ctl"), [
      "-D", dataDir, "-l", logFile, "-o", `-p ${PORT} -h 127.0.0.1 -k ${dataDir}`, "start",
    ]);
    execFileSync(findPgBin("createdb"), [
      "-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "phase56_test",
    ]);

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/phase56_test`;
    const appUrl = `postgresql://restronex_app:phase56_pw@127.0.0.1:${PORT}/phase56_test`;
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 2 });

    const schemaDdl = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      {
        cwd: ROOT_DIR,
        env: { ...process.env, DATABASE_URL: adminUrl, DIRECT_URL: adminUrl },
        maxBuffer: 10 * 1024 * 1024,
      }
    ).toString("utf8");

    await adminPool.query(`CREATE ROLE restronex_app LOGIN PASSWORD 'phase56_pw' NOSUPERUSER NOBYPASSRLS;`);
    await adminPool.query(schemaDdl);
    await adminPool.query(fs.readFileSync(MIGRATION_PATH, "utf8"));

    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = adminUrl;

    const { checkRateLimit } = await import("../src/lib/rate-limit");

    const key = "signin:ip:198.51.100.7";
    const cfg = { limit: 2, windowSeconds: 60 };
    const first = await checkRateLimit(key, cfg);
    const second = await checkRateLimit(key, cfg);
    const third = await checkRateLimit(key, cfg);

    assert.equal(first.allowed, true, "1st request should be allowed");
    assert.equal(second.allowed, true, "2nd request should be allowed");
    assert.equal(third.allowed, false, "3rd request should be denied");
    assert.equal(third.remaining, 0);
    assert.equal(third.degraded, undefined, "DB store must be used, not memory fallback");
    assert.ok(third.resetAt.getTime() > Date.now() - 1000);

    // Keys must be hashed, not raw IPs.
    const stored = await adminPool.query(`SELECT "bucketKey" FROM security.rate_limit_bucket`);
    assert.equal(stored.rows.length, 1, "one bucket expected");
    assert.match(stored.rows[0].bucketKey, /^[a-f0-9]{64}$/);
    assert.ok(!stored.rows[0].bucketKey.includes("198.51.100.7"));

    // A separate window/identity is independent.
    const other = await checkRateLimit("signin:ip:198.51.100.8", cfg);
    assert.equal(other.allowed, true, "distinct bucket should be independent");

    // Missing table -> degraded memory fallback, never throws.
    await adminPool.query(`DROP TABLE security.rate_limit_bucket`);
    const degraded = await checkRateLimit("signin:ip:198.51.100.9", cfg);
    assert.equal(degraded.degraded, true, "missing table should degrade to memory");
    assert.equal(degraded.allowed, true);

    console.log(
      "PHASE56_RATE_LIMIT_PG_PASSED",
      JSON.stringify({ limit: cfg.limit, thirdDenied: !third.allowed, degradedFallback: true })
    );
  } finally {
    if (adminPool) await adminPool.end().catch(() => {});
    process.env.DATABASE_URL = "";
    try {
      execFileSync(findPgBin("pg_ctl"), ["-D", dataDir, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    } catch {}
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(logFile, { force: true });
  }
}

main().catch((err) => {
  console.error("PHASE56_RATE_LIMIT_PG_FAILED:", err);
  process.exit(1);
});
