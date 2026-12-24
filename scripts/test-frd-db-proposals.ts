/**
 * Verifies the two PROPOSED (unapplied) database changes on a disposable PostgreSQL:
 *   FRD-QR-03  unique Table.qrToken          reports/db-proposals/20261222000001_...unique.sql.proposed
 *   FRD-SUB-02 guest-QR ordering entitlement reports/db-proposals/20261222000002_...entitlement.sql.proposed
 *   npx tsx scripts/test-frd-db-proposals.ts
 * Never touches Staging or Production: it starts its own PostgreSQL in /tmp on a private port, applies the
 * schema + the real RLS migration + the proposals, and removes everything afterwards.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { getEntitlements } from "../src/lib/entitlements";

const PORT = 55611;
const ROOT = path.resolve(__dirname, "..");
const PG_BIN = "/opt/homebrew/bin";
const RLS_MIGRATION = path.join(ROOT, "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql");
const UNIQUE_SQL = path.join(ROOT, "reports/db-proposals/20261222000001_proposed_table_qrtoken_unique.sql.proposed");
const GATE_SQL = path.join(ROOT, "reports/db-proposals/20261222000002_proposed_qr_ordering_entitlement.sql.proposed");

const findPgBin = (tool: string) => (fs.existsSync(path.join(PG_BIN, tool)) ? path.join(PG_BIN, tool) : tool);

let passed = 0;
const pass = (m: string) => {
  passed += 1;
  console.log(`  [PASS ${passed}] ${m}`);
};

async function main() {
  const dataDir = `/tmp/restronex_frd_proposals_pg_${process.pid}`;
  if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
  let admin: pg.Pool | null = null;
  let adminPrisma: PrismaClient | null = null;

  try {
    execFileSync(findPgBin("initdb"), ["-D", dataDir, "-U", "postgres", "-A", "trust", "--encoding=UTF8"], { stdio: "pipe" });
    execFileSync(
      findPgBin("pg_ctl"),
      ["-D", dataDir, "-l", `${dataDir}/pg.log`, "-o", `-p ${PORT} -h 127.0.0.1 -k ${dataDir}`, "-w", "start"],
      { stdio: "pipe" }
    );
    execFileSync(findPgBin("createdb"), ["-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "testdb"], { stdio: "pipe" });
    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/testdb`;
    const appUrl = `postgresql://restronex_app:prop_pw@127.0.0.1:${PORT}/testdb`;
    admin = new pg.Pool({ connectionString: adminUrl, max: 4 });

    // Schema exactly as Production has it today (current prisma/schema.prisma: non-unique qrToken index).
    const schemaSql = execFileSync(
      path.join(ROOT, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT, env: { ...process.env, DATABASE_URL: adminUrl }, maxBuffer: 10 * 1024 * 1024 }
    ).toString("utf8");
    await admin.query(`CREATE ROLE restronex_app LOGIN PASSWORD 'prop_pw' NOSUPERUSER NOBYPASSRLS;`);
    await admin.query(`CREATE ROLE service_role NOLOGIN; CREATE ROLE nobody_role NOLOGIN;`);
    await admin.query(schemaSql);
    await admin.query(fs.readFileSync(RLS_MIGRATION, "utf8"));
    const idx0 = await admin.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'Table' AND indexname LIKE '%qrToken%'`);
    assert.deepEqual(idx0.rows.map((r) => r.indexname), ["Table_qrToken_idx"], "starting point = Production (plain index only)");

    // ---------------------------------------------------------------- fixtures
    await admin.query(`INSERT INTO "SubscriptionPlan" ("id","name","slug","priceMonthlyPaise","priceAnnualPaise","featuresJson","maxOutlets","maxUsers")
                       VALUES ('plan_g','Growth','growth',199900,1999000,'["pos"]',5,50)`);
    type Sub = { status: string; end: number; grace?: number | null; start?: number; cancelled?: number };
    const cases: Array<[string, Sub[], boolean]> = [
      ["paid and active", [{ status: "ACTIVE", end: 10 }], true],
      ["active, period ended the day before yesterday", [{ status: "ACTIVE", end: -2 }], false],
      ["sold with 7 extra days, ended 6 days ago", [{ status: "ACTIVE", end: -6, grace: 1 }], true],
      ["active, period ended 8 days ago (long over)", [{ status: "ACTIVE", end: -8 }], false],
      ["past due, 3 days after period end, extra days still running", [{ status: "PAST_DUE", end: -3, grace: 4 }], true],
      ["past due, 9 days after period end", [{ status: "PAST_DUE", end: -9 }], false],
      ["past due but still inside the paid period", [{ status: "PAST_DUE", end: 5 }], false],
      ["pending (never paid)", [{ status: "PENDING", end: 10 }], false],
      ["cancelled inside the period", [{ status: "CANCELLED", end: 10 }], false],
      ["cancelled, inside what would be grace", [{ status: "CANCELLED", end: -2 }], false],
      ["explicit longer grace", [{ status: "ACTIVE", end: -30, grace: 5 }], true],
      ["explicit shorter grace (already over)", [{ status: "ACTIVE", end: -2, grace: -1 }], false],
      ["latest by period end decides (cancelled newest)", [{ status: "CANCELLED", end: 30 }, { status: "ACTIVE", end: 10 }], false],
      ["latest by period end decides (active newest)", [{ status: "ACTIVE", end: 30 }, { status: "CANCELLED", end: 10 }], true],
      ["an unpaid checkout with a later end does not hide a paid plan", [{ status: "PENDING", end: 30 }, { status: "ACTIVE", end: 10 }], true],
      ["longest plan cancelled today, older plan still running", [{ status: "CANCELLED", end: 30, cancelled: 0 }, { status: "ACTIVE", end: 10 }], false],
      ["paid again after the cancellation", [{ status: "CANCELLED", end: 300, cancelled: -5 }, { status: "ACTIVE", end: 28, start: -2 }], true],
      ["longest plan cancelled, older plan in grace", [{ status: "CANCELLED", end: 30, cancelled: 0 }, { status: "ACTIVE", end: -2 }], false],
      ["no subscription at all", [], false],
    ];
    const tenants: Array<{ id: string; token: string; label: string; expect: boolean }> = [];
    for (const [i, [label, subs, expect]] of cases.entries()) {
      const id = `ten_${i}`;
      const token = `tbl_${String(i).padStart(32, "0")}`;
      tenants.push({ id, token, label, expect });
      await admin.query(
        `INSERT INTO "Tenant" ("id","clerkOrgId","name","slug","businessType","email","phone","status","updatedAt")
         VALUES ($1,$2,$3,$4,'Cafe',$5,'900000000','ACTIVE',now())`,
        [id, `org_${i}`, `T${i}`, `t${i}`, `t${i}@x.test`]
      );
      await admin.query(
        `INSERT INTO "Outlet" ("id","tenantId","name","slug","address","city","phone","status","updatedAt") VALUES ($1,$2,'O',$3,'a','c','1','ACTIVE',now())`,
        [`out_${i}`, id, `o${i}`]
      );
      await admin.query(`INSERT INTO "Table" ("id","tenantId","outletId","number","qrToken") VALUES ($1,$2,$3,'T1',$4)`, [
        `tbl_${i}`, id, `out_${i}`, token,
      ]);
      for (const [j, s] of subs.entries()) {
        await admin.query(
          `INSERT INTO "Subscription" ("id","tenantId","planId","status","currentPeriodStart","currentPeriodEnd","gracePeriodEndsAt","cancelledAt")
           VALUES ($1,$2,'plan_g',$3, now() + ($6::float * interval '1 day'), now() + ($4::float * interval '1 day'),
                   CASE WHEN $5::float IS NULL THEN NULL ELSE now() + ($5::float * interval '1 day') END,
                   now() + ($7::float * interval '1 day'))`,
          [`sub_${i}_${j}`, id, s.status, s.end, s.grace ?? null, s.start ?? -40, s.cancelled ?? null]
        );
      }
    }

    // ------------------------------------------------ FRD-QR-03: unique token
    const dup0 = await admin.query(`SELECT "qrToken", count(*) FROM public."Table" WHERE "qrToken" IS NOT NULL GROUP BY 1 HAVING count(*) > 1`);
    assert.equal(dup0.rowCount, 0, "pre-flight finds no duplicates");
    await admin.query(`INSERT INTO "Table" ("id","tenantId","outletId","number","qrToken") VALUES ('tbl_n1','ten_0','out_0','N1',NULL),('tbl_n2','ten_0','out_0','N2',NULL)`);
    const uniqueSql = fs.readFileSync(UNIQUE_SQL, "utf8");
    await admin.query(uniqueSql); // single statement, autocommit: CONCURRENTLY is allowed
    const idx1 = await admin.query(
      `SELECT i.indisvalid, i.indisunique FROM pg_index i WHERE i.indexrelid = 'public."Table_qrToken_key"'::regclass`
    );
    assert.deepEqual(idx1.rows[0], { indisvalid: true, indisunique: true });
    pass("unique index builds on today's data shape (existing rows, several NULL tokens); it is valid and unique");

    await admin.query(uniqueSql);
    pass("re-running the file is a no-op (idempotent)");

    await assert.rejects(
      admin.query(`INSERT INTO "Table" ("id","tenantId","outletId","number","qrToken") VALUES ('tbl_dup','ten_1','out_1','D1',$1)`, [tenants[0].token]),
      (e: any) => e.code === "23505"
    );
    await assert.rejects(admin.query(`UPDATE "Table" SET "qrToken" = $1 WHERE id = 'tbl_1'`, [tenants[0].token]), (e: any) => e.code === "23505");
    pass("a duplicate token is rejected on insert and on update (23505); several NULL tokens remain allowed");

    await admin.query(`UPDATE "Table" SET "qrToken" = 'tbl_rotated_00000000000000000001' WHERE id = 'tbl_n1'`);
    pass("rotating a token to a fresh value still works");

    // RLS lookup path unchanged for the guest (public_qr) role and context
    const guest = new pg.Client({ connectionString: appUrl });
    await guest.connect();
    try {
      await guest.query("BEGIN");
      await guest.query(`SELECT set_config('app.access_mode','public_qr',true), set_config('app.current_qr_token',$1,true)`, [tenants[0].token]);
      const seen = await guest.query(`SELECT id FROM "Table" WHERE "qrToken" = $1`, [tenants[0].token]);
      assert.equal(seen.rowCount, 1);
      const other = await guest.query(`SELECT id FROM "Table" WHERE "qrToken" = 'tbl_rotated_00000000000000000001'`);
      assert.equal(other.rowCount, 0, "a guest still cannot see another table");
      await guest.query("COMMIT");
    } finally {
      await guest.end();
    }
    pass("guest QR lookup and isolation under restronex_app (RLS) are unchanged by the unique index");

    // Failure mode + documented recovery: duplicates present when the index is built
    await admin.query(`DROP INDEX CONCURRENTLY "Table_qrToken_key"`);
    await admin.query(`INSERT INTO "Table" ("id","tenantId","outletId","number","qrToken") VALUES ('tbl_dupfix','ten_1','out_1','D2',$1)`, [tenants[0].token]);
    await assert.rejects(admin.query(uniqueSql), (e: any) => e.code === "23505");
    const bad = await admin.query(`SELECT i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = 'Table_qrToken_key'`);
    assert.equal(bad.rows[0]?.indisvalid, false, "a failed concurrent build leaves an INVALID index (as the file documents)");
    await admin.query(`UPDATE "Table" SET "qrToken" = 'tbl_fixed_000000000000000000000001' WHERE id = 'tbl_dupfix'`);
    await admin.query(`DROP INDEX CONCURRENTLY IF EXISTS public."Table_qrToken_key"`);
    await admin.query(uniqueSql);
    const good = await admin.query(`SELECT indisvalid FROM pg_index WHERE indexrelid = 'public."Table_qrToken_key"'::regclass`);
    assert.equal(good.rows[0].indisvalid, true);
    pass("failure mode: duplicates make the build fail and leave an INVALID index; drop, fix data, rerun gives a valid index");

    await admin.query(`DROP INDEX CONCURRENTLY IF EXISTS public."Table_qrToken_key"`);
    const rolled = await admin.query(`SELECT 1 FROM pg_indexes WHERE indexname = 'Table_qrToken_key'`);
    assert.equal(rolled.rowCount, 0);
    pass("rollback (DROP INDEX CONCURRENTLY) removes only the new index; the old plain index is untouched");
    assert.equal((await admin.query(`SELECT 1 FROM pg_indexes WHERE indexname = 'Table_qrToken_idx'`)).rowCount, 1);

    // ------------------------------------------- FRD-SUB-02: ordering entitlement
    const gateSql = fs.readFileSync(GATE_SQL, "utf8");
    await admin.query(gateSql);
    await admin.query(gateSql);
    pass("entitlement function installs and re-installs cleanly (additive, idempotent)");

    const fn = await admin.query(`
      SELECT p.prosecdef, p.provolatile, p.proconfig,
             has_function_privilege('restronex_app', p.oid, 'EXECUTE') app_can,
             has_function_privilege('service_role', p.oid, 'EXECUTE') svc_can,
             has_function_privilege('nobody_role', p.oid, 'EXECUTE') nobody_can
      FROM pg_proc p WHERE p.proname = 'get_public_qr_ordering_entitlement'`);
    assert.equal(fn.rows[0].prosecdef, true);
    assert.equal(fn.rows[0].provolatile, "s");
    assert.ok((fn.rows[0].proconfig as string[]).includes("search_path=pg_catalog"));
    assert.deepEqual([fn.rows[0].app_can, fn.rows[0].svc_can, fn.rows[0].nobody_can], [true, true, false]);
    pass("SECURITY DEFINER, STABLE, search_path pinned to pg_catalog; EXECUTE only for the app and service roles (not PUBLIC)");

    const asGuest = async (token: string | null, tenantId: string): Promise<boolean | null> => {
      const c = new pg.Client({ connectionString: appUrl });
      await c.connect();
      try {
        await c.query("BEGIN");
        if (token) await c.query(`SELECT set_config('app.access_mode','public_qr',true), set_config('app.current_qr_token',$1,true)`, [token]);
        const r = await c.query(`SELECT public.get_public_qr_ordering_entitlement($1) AS allowed`, [tenantId]);
        await c.query("COMMIT");
        return r.rows[0].allowed;
      } finally {
        await c.end();
      }
    };

    adminPrisma = new PrismaClient({ adapter: new PrismaPg(admin) });
    for (const t of tenants) {
      const sqlAllowed = await asGuest(t.token, t.id);
      assert.equal(sqlAllowed, t.expect, `SQL gate: ${t.label}`);
      // Parity with the application rule (src/lib/entitlements.ts) on the very same rows.
      const ts = await adminPrisma.$transaction((tx) => getEntitlements(t.id, { tx }));
      assert.equal(ts.hasActiveSubscription, t.expect, `TypeScript rule: ${t.label}`);
      assert.equal(sqlAllowed, ts.hasActiveSubscription, `SQL and TypeScript agree: ${t.label}`);
    }
    pass(`gate matrix: ${tenants.length} subscription situations give the expected answer, and SQL equals getEntitlements() for every one`);

    // The guard: only a valid QR context for THAT tenant may ask
    assert.equal(await asGuest(null, tenants[0].id), false, "no QR context -> false");
    assert.equal(await asGuest(tenants[1].token, tenants[0].id), false, "another tenant's QR token cannot be used to probe this tenant");
    assert.equal(await asGuest("tbl_does_not_exist", tenants[0].id), false, "unknown token -> false");
    await admin.query(`UPDATE "Table" SET "qrOrderingEnabled" = false WHERE id = 'tbl_0'`);
    assert.equal(await asGuest(tenants[0].token, tenants[0].id), false, "QR ordering disabled on the table -> false");
    await admin.query(`UPDATE "Table" SET "qrOrderingEnabled" = true WHERE id = 'tbl_0'`);
    await admin.query(`UPDATE "Tenant" SET status = 'SUSPENDED' WHERE id = 'ten_0'`);
    assert.equal(await asGuest(tenants[0].token, "ten_0"), false, "suspended tenant -> false");
    await admin.query(`UPDATE "Tenant" SET status = 'ACTIVE' WHERE id = 'ten_0'`);
    assert.equal(await asGuest(tenants[0].token, tenants[0].id), true, "restored -> true");
    pass("the function cannot be used as a probe: needs a valid, enabled QR token for the same active tenant");

    // The exact call the route patch makes, through the application's own RLS helper
    process.env.DATABASE_URL = appUrl;
    const { withRlsTransaction } = await import("../src/lib/rls-context");
    const viaHelper = await withRlsTransaction(
      { tenantId: "ten_3", outletId: "out_3", qrToken: tenants[3].token, accessMode: "public_qr" },
      async (tx) => {
        const rows = await tx.$queryRaw<Array<{ allowed: boolean | null }>>`SELECT public.get_public_qr_ordering_entitlement(${"ten_3"}) AS allowed`;
        return rows[0]?.allowed === true;
      }
    );
    assert.equal(viaHelper, false, "expired tenant refused through withRlsTransaction + $queryRaw");
    const viaHelperOk = await withRlsTransaction(
      { tenantId: "ten_0", outletId: "out_0", qrToken: tenants[0].token, accessMode: "public_qr" },
      async (tx) => (await tx.$queryRaw<Array<{ allowed: boolean | null }>>`SELECT public.get_public_qr_ordering_entitlement(${"ten_0"}) AS allowed`)[0]?.allowed === true
    );
    assert.equal(viaHelperOk, true);
    pass("the exact query the route patch runs works through withRlsTransaction as restronex_app (refuses expired, allows paid)");

    await admin.query(`DROP FUNCTION IF EXISTS public.get_public_qr_ordering_entitlement(text)`);
    assert.equal((await admin.query(`SELECT 1 FROM pg_proc WHERE proname = 'get_public_qr_ordering_entitlement'`)).rowCount, 0);
    pass("rollback (DROP FUNCTION) leaves nothing behind");

    console.log(`\nFRD_DB_PROPOSALS_PASSED ${JSON.stringify({ passed })}`);
  } finally {
    if (adminPrisma) await adminPrisma.$disconnect().catch(() => {});
    if (admin) await admin.end().catch(() => {});
    try {
      execFileSync(findPgBin("pg_ctl"), ["-D", dataDir, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    } catch {}
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("FRD_DB_PROPOSALS_FAILED:", err);
  process.exit(1);
});
