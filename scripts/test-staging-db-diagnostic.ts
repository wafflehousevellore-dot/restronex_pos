/**
 * Phase 6E — Isolated PostgreSQL 17 Verification of the Temporary Staging-Only DB Diagnostic
 *
 * Spins up an ephemeral local PostgreSQL 17 cluster in /tmp (never touching live Staging or Production),
 * applies the complete schema + RLS migrations + least-privilege `restronex_app_login` (`NOBYPASSRLS`),
 * and verifies:
 *   1. Production / Preview / non-Staging hosts return 404 before auth or DB access.
 *   2. Missing / malformed / invalid Bearer tokens fail closed with 401 before touching PostgreSQL.
 *   3. Valid Bearer token runs read-only SQL checks on BOTH pooler (`DATABASE_URL` via PrismaPg +
 *      `withRlsTransaction`) and direct session (`DIRECT_URL` via single-use `pg.Client`) connections.
 *   4. Both connections authenticate strictly as `restronex_app_login` with `rolBypassRls = false`,
 *      `rolSuper = false`, `isSuperuserSetting = false`, `readOnlyVerified = true`,
 *      `memberOfRestronexApp = true`, and `rlsFailClosedTenantZero = true` even when seeded Tenants exist.
 *   5. Forbidden Production ref (`lyazkknncizzhqzamqmd`) or invalid credentials fail closed (`500`/`503`)
 *      without leaking connection URLs, passwords, or SQL strings in the JSON response.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { NextRequest } from "next/server";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const ROOT_DIR = path.resolve(__dirname, "..");

function findPgBin(binName: string): string {
  for (const dir of [
    "/opt/homebrew/opt/postgresql@17/bin",
    "/opt/homebrew/bin",
    "/usr/local/opt/postgresql@17/bin",
    "/usr/lib/postgresql/17/bin",
  ]) {
    const candidate = path.join(dir, binName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return binName;
}

async function getFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function withEnv(
  vars: Record<string, string | undefined>,
  fn: () => Promise<void>
) {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function main() {
  const port = await getFreePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rx-phase6e-diag-pg17-"));
  const logFile = path.join(os.tmpdir(), `rx-phase6e-diag-pg17-${port}.log`);

  try {
    execFileSync(findPgBin("initdb"), ["-D", dataDir, "-U", "postgres", "-A", "trust"], {
      stdio: "pipe",
    });
    // Enforce SCRAM password authentication for restronex_app_login over TCP while keeping postgres setup trust
    const hbaPath = path.join(dataDir, "pg_hba.conf");
    fs.writeFileSync(
      hbaPath,
      [
        "local   all             postgres                                trust",
        "host    all             postgres             127.0.0.1/32       trust",
        "host    all             restronex_app_login  127.0.0.1/32       scram-sha-256",
        "host    all             all                  127.0.0.1/32       reject",
      ].join("\n") + "\n"
    );
    execFileSync(
      findPgBin("pg_ctl"),
      ["-D", dataDir, "-l", logFile, "-o", `-p ${port} -k ${dataDir} -F`, "start"],
      { stdio: "pipe" }
    );

    const adminUrl = `postgresql://postgres@127.0.0.1:${port}/postgres`;
    const adminPool = new pg.Pool({ connectionString: adminUrl, max: 2 });

    try {
      const ddl = execFileSync(
        path.join(ROOT_DIR, "node_modules/.bin/prisma"),
        ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
        {
          cwd: ROOT_DIR,
          env: { ...process.env, DATABASE_URL: adminUrl, DIRECT_URL: adminUrl },
          encoding: "utf8",
        }
      );
      await adminPool.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"; CREATE EXTENSION IF NOT EXISTS "pgcrypto";`);
      await adminPool.query(ddl);

      const psql = findPgBin("psql");
      for (const rel of [
        "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql",
        "supabase/migrations/20261202000002_rls_supporting_indexes_concurrently.sql",
        "supabase/migrations/20261202000003_restronex_app_login_role.sql",
        "supabase/migrations/20261205000001_platform_coupons_rls.sql",
        "supabase/migrations/20261209000000_phase56_security_hardening.sql",
        "supabase/migrations/20261218000001_outlet_insert_returning_rls_fix.sql",
      ]) {
        execFileSync(psql, [adminUrl, "-v", "ON_ERROR_STOP=1", "-f", path.join(ROOT_DIR, rel)], {
          stdio: "pipe",
        });
      }

      const testPassword = "phase6e_diag_secret_pw";
      await adminPool.query(
        `ALTER ROLE restronex_app_login WITH PASSWORD '${testPassword}';
         INSERT INTO "Tenant" ("id", "name", "slug", "businessType", "email", "phone", "status", "updatedAt")
         VALUES ('ten_secret_canary', 'Canary Secret Restaurant', 'canary-secret', 'CAFE', 'canary@example.test', '9999999999', 'ACTIVE', NOW());`
      );

      // Simulate pooler URL (:6543 query semantics) & direct URL (:5432 semantics) on local PG17
      const appConnUrl = `postgresql://restronex_app_login:${testPassword}@127.0.0.1:${port}/postgres?pgbouncer=true`;
      const directConnUrl = `postgresql://restronex_app_login:${testPassword}@127.0.0.1:${port}/postgres`;
      const cronToken = "phase6e_staging_cron_secret_32bytes_min";
      const diagToken = "phase6e_staging_diag_token_32bytes_min";

      process.env.DATABASE_URL = appConnUrl;
      process.env.DIRECT_URL = directConnUrl;
      process.env.PG_POOL_MAX = "1";

      const { GET } = await import("../src/app/api/internal/staging-db-verify/route");
      const { inspectConnectionMetadata } = await import("../src/lib/staging-db-diagnostic");

      // 1. Metadata parser checks for Staging cloud-shaped pooler & direct URLs (pure in-memory)
      const cloudPoolerMeta = inspectConnectionMetadata(
        "postgresql://restronex_app_login.qzfqkhceqzebbzigsxbw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=require",
        6543
      );
      assert.equal(cloudPoolerMeta.expectedPortMatch, true);
      assert.equal(cloudPoolerMeta.hasPgBouncerTrue, true);
      assert.equal(cloudPoolerMeta.stagingRefMatch, true);
      assert.equal(cloudPoolerMeta.prodRefDetected, false);
      assert.equal(cloudPoolerMeta.hostIsSupabasePooler, true);
      assert.equal(cloudPoolerMeta.usernameIsAppLogin, true);

      const cloudDirectMeta = inspectConnectionMetadata(
        "postgresql://restronex_app_login.qzfqkhceqzebbzigsxbw@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require",
        5432
      );
      assert.equal(cloudDirectMeta.expectedPortMatch, true);
      assert.equal(cloudDirectMeta.stagingRefMatch, true);
      assert.equal(cloudDirectMeta.prodRefDetected, false);

      // 2. Environment guards fail closed (404) outside Staging
      await withEnv(
        {
          NEXT_PUBLIC_APP_ENV: "production",
          VERCEL_ENV: "production",
          VERCEL_PROJECT_PRODUCTION_URL: "www.restronexpos.com",
          NEXT_PUBLIC_APP_URL: "https://www.restronexpos.com",
          CRON_SECRET: cronToken,
        },
        async () => {
          const req = new NextRequest("https://www.restronexpos.com/api/internal/staging-db-verify", {
            headers: { authorization: `Bearer ${cronToken}` },
          });
          const res = await GET(req);
          assert.equal(res.status, 404, "Production must return 404 even with valid bearer token");
        }
      );

      await withEnv(
        {
          NEXT_PUBLIC_APP_ENV: "staging",
          VERCEL_ENV: "preview",
          VERCEL_PROJECT_PRODUCTION_URL: "restronex-staging.vercel.app",
          NEXT_PUBLIC_APP_URL: "https://restronex-staging.vercel.app",
          CRON_SECRET: cronToken,
        },
        async () => {
          const req = new NextRequest("https://restronex-staging-git-foo.vercel.app/api/internal/staging-db-verify", {
            headers: { authorization: `Bearer ${cronToken}` },
          });
          const res = await GET(req);
          assert.equal(res.status, 404, "Vercel Preview must return 404");
        }
      );

      // 3. Unauthenticated & bad Bearer token return 401 in Staging
      await withEnv(
        {
          NEXT_PUBLIC_APP_ENV: "staging",
          VERCEL_ENV: "production",
          VERCEL: "1",
          VERCEL_PROJECT_PRODUCTION_URL: "restronex-staging.vercel.app",
          NEXT_PUBLIC_APP_URL: "https://restronex-staging.vercel.app",
          CRON_SECRET: cronToken,
          STAGING_DB_DIAGNOSTIC_TOKEN: diagToken,
        },
        async () => {
          const badReq = new NextRequest("https://restronex-staging.vercel.app/api/internal/staging-db-verify", {
            headers: { authorization: "Bearer wrong_token_value" },
          });
          const badRes = await GET(badReq);
          assert.equal(badRes.status, 401, "Wrong bearer token must return 401");

          const emptySecretRes = await withEnv({ CRON_SECRET: "short", STAGING_DB_DIAGNOSTIC_TOKEN: "" }, async () => {
            const reqShort = new NextRequest("https://restronex-staging.vercel.app/api/internal/staging-db-verify", {
              headers: { authorization: "Bearer short" },
            });
            const r = await GET(reqShort);
            assert.equal(r.status, 401, "Short bearer secrets must never authenticate");
          });
          void emptySecretRes;
        }
      );

      // 4. Positive end-to-end execution via app PrismaPg + pg.Client against NOBYPASSRLS restronex_app_login
      await withEnv(
        {
          NEXT_PUBLIC_APP_ENV: "staging",
          VERCEL_ENV: "production",
          VERCEL: "1",
          VERCEL_PROJECT_PRODUCTION_URL: "restronex-staging.vercel.app",
          NEXT_PUBLIC_APP_URL: "https://restronex-staging.vercel.app",
          DATABASE_URL: appConnUrl,
          DIRECT_URL: directConnUrl,
          CRON_SECRET: cronToken,
          STAGING_DB_DIAGNOSTIC_TOKEN: diagToken,
        },
        async () => {
          const req = new NextRequest("https://restronex-staging.vercel.app/api/internal/staging-db-verify", {
            headers: {
              host: "restronex-staging.vercel.app",
              authorization: `Bearer ${diagToken}`,
            },
          });
          const res = await GET(req);
          assert.equal(res.status, 200, "Authenticated Staging diagnostic must return 200");
          assert.ok((res.headers.get("cache-control") || "").includes("no-store"));

          const body = await res.json();
          const rawJson = JSON.stringify(body);
          assert.equal(body.ok, true);
          assert.equal(body.environment, "staging");
          assert.equal(body.authMethod, "bearer_diagnostic_token");

          for (const side of [body.pooler.verification, body.direct.verification]) {
            assert.equal(side.ok, true);
            assert.equal(side.readOnlyVerified, true);
            assert.equal(side.database, "postgres");
            assert.equal(side.currentUser, "restronex_app_login");
            assert.equal(side.isRestronexAppLogin, true);
            assert.equal(side.rolCanLogin, true);
            assert.equal(side.rolBypassRls, false);
            assert.equal(side.rolSuper, false);
            assert.equal(side.isSuperuserSetting, false);
            assert.equal(side.memberOfRestronexApp, true);
            assert.equal(side.rlsFailClosedTenantZero, true, "Tenant RLS must hide seeded canary row without tenant context");
          }
          assert.equal(body.pooler.verification.withRlsSignupFlowOk, true);

          // Confirm zero secret/password/connection-string leakage in response JSON
          assert.equal(rawJson.includes(testPassword), false);
          assert.equal(rawJson.includes("postgresql://"), false);
          assert.equal(rawJson.includes(cronToken), false);
          assert.equal(rawJson.includes(diagToken), false);
          assert.equal(rawJson.includes("Canary Secret Restaurant"), false);
        }
      );

      // 5. Forbidden Production Supabase ref & bad password fail closed (500/503) without connecting or leaking secrets
      const forbiddenProdRef = "lyazkknncizzhqzamqmd"; // FORBIDDEN production ref abort-guard test
      await withEnv(
        {
          NEXT_PUBLIC_APP_ENV: "staging",
          VERCEL_ENV: "production",
          VERCEL: "1",
          VERCEL_PROJECT_PRODUCTION_URL: "restronex-staging.vercel.app",
          NEXT_PUBLIC_APP_URL: "https://restronex-staging.vercel.app",
          DATABASE_URL: `postgresql://restronex_app_login.${forbiddenProdRef}:badpw@127.0.0.1:6543/postgres`,
          DIRECT_URL: `postgresql://restronex_app_login:wrong_password_123@127.0.0.1:${port}/postgres`,
          CRON_SECRET: cronToken,
        },
        async () => {
          // Pass an isolated PrismaClient so globalForPrisma cache doesn't mask the env check
          const { runStagingDbDiagnostic } = await import("../src/lib/staging-db-diagnostic");
          const dummyPool = new pg.Pool({ connectionString: appConnUrl, max: 1 });
          const dummyPrisma = new PrismaClient({ adapter: new PrismaPg(dummyPool) });
          try {
            const report = await runStagingDbDiagnostic({
              authMethod: "bearer_cron_secret",
              prismaClient: dummyPrisma,
            });
            assert.equal(report.ok, false);
            assert.equal(report.pooler.metadata.prodRefDetected, true);
            assert.equal(report.pooler.verification.errorCode, "FORBIDDEN_PRODUCTION_REF");
            assert.equal(report.direct.verification.ok, false);
            assert.equal(report.direct.verification.errorCode, "28P01");
            const serialized = JSON.stringify(report);
            assert.equal(serialized.includes("badpw"), false);
            assert.equal(serialized.includes("wrong_password_123"), false);
          } finally {
            await dummyPrisma.$disconnect();
            await dummyPool.end();
          }
        }
      );

      // 6. Explicitly confirm SQL read-only enforcement rejects writes (SQLSTATE 25006)
      for (const [label, connUrl] of [
        ["pooler", appConnUrl],
        ["direct", directConnUrl],
      ] as const) {
        const roClient = new pg.Client({ connectionString: connUrl });
        await roClient.connect();
        try {
          await roClient.query("BEGIN READ ONLY");
          let writeErrCode: string | undefined;
          try {
            await roClient.query(`CREATE TEMP TABLE _ro_probe (id int)`);
          } catch (err) {
            writeErrCode = (err as { code?: string }).code;
          }
          assert.equal(
            writeErrCode,
            "25006",
            `${label} read-only transaction must reject writes with SQLSTATE 25006`
          );
          await roClient.query("ROLLBACK");
        } finally {
          await roClient.end().catch(() => {});
        }
      }

      console.log(
        "STAGING_DB_DIAGNOSTIC_VERIFIED",
        JSON.stringify({
          localPg17Parity: true,
          poolerVerifiedReadOnly: true,
          directVerifiedReadOnly: true,
          readOnlyWriteRejected25006: true,
          roleVerified: "restronex_app_login",
          rolBypassRls: false,
          rolSuper: false,
          rlsFailClosedTenantZero: true,
          prodAndPreview404Blocked: true,
          unauth401Blocked: true,
          secretLeakage: 0,
        })
      );
    } finally {
      try {
        const { prisma } = await import("../src/lib/db");
        await prisma.$disconnect();
      } catch {}
      await adminPool.end();
    }
  } finally {
    try {
      spawnSync(findPgBin("pg_ctl"), ["-D", dataDir, "stop", "-m", "immediate"], {
        stdio: "ignore",
      });
    } catch {}
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
    if (fs.existsSync(logFile)) fs.rmSync(logFile, { force: true });
  }
}

main().catch((err) => {
  console.error("STAGING_DB_DIAGNOSTIC_TEST_FAILED:", err);
  process.exit(1);
});
