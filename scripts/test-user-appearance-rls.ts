/**
 * Phase 62: User Appearance Preferences & Cross-Device Persistence RLS Test Suite
 * Spins up an ephemeral local PostgreSQL 17 cluster in /tmp (never touching live Supabase),
 * loads the Prisma schema DDL + Phase 2B RLS migration, and verifies:
 * 1. User A's appearance preferences (LIGHT / DARK / SYSTEM, accent, density, textScale) persist.
 * 2. User A cannot read or modify User B's appearancePreferencesJson under FORCE RLS.
 * 3. User B's preferences remain independent of User A's preferences.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const PORT = 55433;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);

function findPgBin(tool: string): string {
  const p = path.join(PG_BIN, tool);
  if (fs.existsSync(p)) return p;
  return tool;
}

async function applyRlsGucs(
  client: pg.PoolClient,
  opts: { userId: string; clerkUserId: string; accessMode?: string }
) {
  await client.query(
    `SELECT
      pg_catalog.set_config('app.current_user_id',        $1, true),
      pg_catalog.set_config('app.current_clerk_user_id',  $2, true),
      pg_catalog.set_config('app.current_user_email',     '', true),
      pg_catalog.set_config('app.current_tenant_id',      '', true),
      pg_catalog.set_config('app.current_outlet_id',      '', true),
      pg_catalog.set_config('app.rls_access_mode',        $3, true),
      pg_catalog.set_config('app.current_qr_token',       '', true),
      pg_catalog.set_config('app.current_qr_session_token', '', true),
      pg_catalog.set_config('app.current_public_token',   '', true),
      pg_catalog.set_config('app.current_invite_token_hash', '', true),
      pg_catalog.set_config('app.current_registration_id', '', true)`,
    [opts.userId, opts.clerkUserId, opts.accessMode ?? "tenant_discovery"]
  );
}

async function main() {
  const tmpDir = fs.mkdtempSync("/tmp/restronex-p62-rls-");
  const dataDir = path.join(tmpDir, "pgdata");
  const logFile = path.join(tmpDir, "pg.log");
  const superUrl = `postgresql://postgres@127.0.0.1:${PORT}/postgres`;
  const appUrl = `postgresql://restronex_app:local_test_pw@127.0.0.1:${PORT}/postgres`;

  try {
    execFileSync(findPgBin("initdb"), [
      "-D",
      dataDir,
      "-U",
      "postgres",
      "--auth=trust",
      "--encoding=UTF8",
    ], { stdio: "pipe" });

    execFileSync(
      findPgBin("pg_ctl"),
      ["-D", dataDir, "-l", logFile, "-o", `-p ${PORT} -k ${tmpDir}`, "start"],
      { stdio: "pipe" }
    );

    const schemaSql = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, encoding: "utf8", env: { ...process.env, DATABASE_URL: superUrl } }
    );

    const superPool = new pg.Pool({ connectionString: superUrl });
    await superPool.query(schemaSql);
    await superPool.query(fs.readFileSync(MIGRATION_PATH, "utf8"));
    await superPool.query(`ALTER ROLE restronex_app WITH LOGIN PASSWORD 'local_test_pw'`);

    // Seed two isolated users
    await superPool.query(
      `INSERT INTO "User" ("id", "clerkId", "email", "name", "updatedAt")
       VALUES
         ('user_p62_a', 'clerk_p62_a', 'usera@restronex.test', 'User A', NOW()),
         ('user_p62_b', 'clerk_p62_b', 'userb@restronex.test', 'User B', NOW())`
    );

    const appPool = new pg.Pool({ connectionString: appUrl });
    const adapter = new PrismaPg(appPool);
    const prisma = new PrismaClient({ adapter });

    // 1. User A sets DARK + TEAL + COMPACT + LARGE
    const clientA = await appPool.connect();
    try {
      await clientA.query("BEGIN");
      await applyRlsGucs(clientA, { userId: "user_p62_a", clerkUserId: "clerk_p62_a" });

      const prefA = JSON.stringify({
        mode: "DARK",
        accent: "TEAL",
        density: "COMPACT",
        textScale: "LARGE",
        updatedAt: "2026-12-07T10:00:00.000Z",
      });

      const updatedA = await clientA.query(
        `UPDATE "User" SET "appearancePreferencesJson" = $1, "updatedAt" = NOW()
         WHERE "id" = 'user_p62_a' RETURNING "id", "appearancePreferencesJson"`,
        [prefA]
      );
      assert.equal(updatedA.rowCount, 1);
      assert.equal(JSON.parse(updatedA.rows[0].appearancePreferencesJson).mode, "DARK");
      assert.equal(JSON.parse(updatedA.rows[0].appearancePreferencesJson).accent, "TEAL");

      // User A tries to read User B -> 0 rows due to FORCE RLS
      const readB = await clientA.query(
        `SELECT "id", "appearancePreferencesJson" FROM "User" WHERE "id" = 'user_p62_b'`
      );
      assert.equal(readB.rowCount, 0, "User A must not read User B under FORCE RLS");

      // User A tries to overwrite User B -> 0 rows affected
      const updateB = await clientA.query(
        `UPDATE "User" SET "appearancePreferencesJson" = '{"mode":"DARK"}' WHERE "id" = 'user_p62_b'`
      );
      assert.equal(updateB.rowCount, 0, "User A must not update User B under FORCE RLS");

      await clientA.query("COMMIT");
    } finally {
      clientA.release();
    }

    // 2. User B sets SYSTEM + AMBER independently and reads back
    const clientB = await appPool.connect();
    try {
      await clientB.query("BEGIN");
      await applyRlsGucs(clientB, { userId: "user_p62_b", clerkUserId: "clerk_p62_b" });

      const prefB = JSON.stringify({
        mode: "SYSTEM",
        accent: "AMBER",
        density: "COMFORTABLE",
        textScale: "DEFAULT",
        updatedAt: "2026-12-07T10:05:00.000Z",
      });
      await clientB.query(
        `UPDATE "User" SET "appearancePreferencesJson" = $1, "updatedAt" = NOW() WHERE "id" = 'user_p62_b'`,
        [prefB]
      );

      const readB = await clientB.query(
        `SELECT "appearancePreferencesJson" FROM "User" WHERE "id" = 'user_p62_b'`
      );
      assert.equal(readB.rowCount, 1);
      assert.equal(JSON.parse(readB.rows[0].appearancePreferencesJson).mode, "SYSTEM");
      assert.equal(JSON.parse(readB.rows[0].appearancePreferencesJson).accent, "AMBER");

      await clientB.query("COMMIT");
    } finally {
      clientB.release();
    }

    // 3. Re-read User A in a fresh transaction (simulating second device sync)
    const clientA2 = await appPool.connect();
    try {
      await clientA2.query("BEGIN");
      await applyRlsGucs(clientA2, { userId: "user_p62_a", clerkUserId: "clerk_p62_a" });
      const resA2 = await clientA2.query(
        `SELECT "appearancePreferencesJson" FROM "User" WHERE "id" = 'user_p62_a'`
      );
      assert.equal(resA2.rowCount, 1);
      const parsed = JSON.parse(resA2.rows[0].appearancePreferencesJson);
      assert.equal(parsed.mode, "DARK");
      assert.equal(parsed.accent, "TEAL");
      assert.equal(parsed.density, "COMPACT");
      assert.equal(parsed.textScale, "LARGE");
      await clientA2.query("COMMIT");
    } finally {
      clientA2.release();
    }

    await prisma.$disconnect();
    await appPool.end();
    await superPool.end();
    console.log("PASS: Phase 62 user appearance persistence & RLS isolation verified (3/3 checks).");
  } finally {
    spawnSync(findPgBin("pg_ctl"), ["-D", dataDir, "-m", "immediate", "stop"], {
      stdio: "ignore",
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
