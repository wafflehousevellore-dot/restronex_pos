import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import pg from "pg";

const ROOT = process.cwd();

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

async function main() {
  const port = await getFreePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rx-p61e-pg17-"));
  const logFile = path.join(os.tmpdir(), `rx-p61e-pg17-${port}.log`);

  try {
    execFileSync(findPgBin("initdb"), ["-D", dataDir, "-U", "postgres", "-A", "trust"], { stdio: "pipe" });
    execFileSync(
      findPgBin("pg_ctl"),
      ["-D", dataDir, "-l", logFile, "-o", `-p ${port} -k ${dataDir} -F`, "start"],
      { stdio: "pipe" }
    );

    const adminUrl = `postgresql://postgres@127.0.0.1:${port}/postgres`;
    const adminPool = new pg.Pool({ connectionString: adminUrl, max: 2 });

    try {
      // Simulate Supabase roles + default ACL bootstrap behavior + minimal storage schema
      await adminPool.query(`
        CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
        CREATE EXTENSION IF NOT EXISTS "pgcrypto";
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
        END $$;
        ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
        ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
        ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;

        CREATE SCHEMA IF NOT EXISTS storage;
        CREATE TABLE IF NOT EXISTS storage.buckets (id text PRIMARY KEY, name text NOT NULL, public boolean NOT NULL DEFAULT false);
        CREATE TABLE IF NOT EXISTS storage.objects (id text PRIMARY KEY, bucket_id text, name text);
        CREATE OR REPLACE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(name, '/'); $$;
        GRANT USAGE ON SCHEMA storage TO anon, authenticated;
        GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO anon, authenticated;
        ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
      `);

      // Apply full Prisma schema DDL
      const ddl = execFileSync(
        path.join(ROOT, "node_modules/.bin/prisma"),
        ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
        {
          cwd: ROOT,
          env: { ...process.env, DATABASE_URL: adminUrl, DIRECT_URL: adminUrl },
          encoding: "utf8",
        }
      );
      await adminPool.query(ddl);

      // Apply migrations in exact Staging order
      const migrations = [
        "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql",
        "supabase/migrations/20261202000002_rls_supporting_indexes_concurrently.sql",
        "supabase/migrations/20261202000003_restronex_app_login_role.sql",
        "supabase/migrations/20261205000001_platform_coupons_rls.sql",
        "supabase/migrations/20261209000000_phase56_security_hardening.sql",
        "supabase/migrations/20261215000001_phase61e_security_advisory_remediation.sql",
      ];
      const psql = findPgBin("psql");
      for (const rel of migrations) {
        execFileSync(psql, [adminUrl, "-v", "ON_ERROR_STOP=1", "-f", path.join(ROOT, rel)], { stdio: "pipe" });
      }
      await adminPool.query(`GRANT USAGE ON SCHEMA storage TO restronex_app; GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO restronex_app;`);

      // Verify pre-condition facts & remediation effects
      const privRes = await adminPool.query(`
        SELECT
          count(*) FILTER (WHERE p.prosecdef)::int AS total_secdef,
          count(*) FILTER (WHERE p.prosecdef AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('public', p.oid, 'EXECUTE')))::int AS bad_secdef_exec,
          count(*) FILTER (WHERE p.prosecdef AND has_function_privilege('restronex_app', p.oid, 'EXECUTE'))::int AS app_secdef_exec,
          count(*) FILTER (WHERE p.prosecdef AND has_function_privilege('service_role', p.oid, 'EXECUTE'))::int AS srv_secdef_exec,
          count(*) FILTER (WHERE has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))::int AS any_public_fn_anon_auth_exec
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prokind = 'f';
      `);
      const p = privRes.rows[0];
      assert.equal(p.total_secdef, 29, "Expected 29 SECURITY DEFINER functions in public");
      assert.equal(p.bad_secdef_exec, 0, "Zero SECURITY DEFINER functions may be executable by PUBLIC/anon/authenticated");
      assert.equal(p.app_secdef_exec, 29, "restronex_app must execute all 29 SECURITY DEFINER helpers");
      assert.equal(p.srv_secdef_exec, 29, "service_role must retain execute on all 29 helpers");
      assert.equal(p.any_public_fn_anon_auth_exec, 0, "Zero public RLS helpers may be executable by anon/authenticated");

      // Check multiple permissive policies on PlatformCoupon (zero overlap)
      const overlapRes = await adminPool.query(`
        SELECT cmd, count(*)::int AS cnt
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'PlatformCoupon' AND permissive = 'PERMISSIVE'
        GROUP BY cmd
      `);
      for (const row of overlapRes.rows) {
        assert.equal(row.cnt, 1, `PlatformCoupon must have exactly 1 permissive policy for ${row.cmd}`);
      }

      // Seed synthetic test tenant + user + coupon + public storage asset to test live runtime behavior
      await adminPool.query(`
        INSERT INTO "Tenant" ("id", "name", "slug", "businessType", "email", "phone", "status", "updatedAt")
        VALUES ('ten_p61e', 'Phase 61E Cafe', 'p61e-cafe', 'CAFE', 'p61e@example.test', '9999999999', 'ACTIVE', NOW());
        INSERT INTO "TenantPaymentGatewayConfig" ("id", "tenantId", "provider", "isEnabled", "cashEnabled", "cardTerminalEnabled", "upiManualEnabled", "updatedAt")
        VALUES ('pgw_p61e', 'ten_p61e', 'RAZORPAY', true, true, false, false, NOW());
        INSERT INTO "PlatformCoupon" ("id", "code", "discountType", "discountValue", "updatedAt")
        VALUES ('cpn_p61e', 'STAGING10', 'PERCENTAGE', 10, NOW());
        INSERT INTO storage.objects ("id", "bucket_id", "name")
        VALUES ('obj_pub', 'restaurant-assets', 'ten_p61e/menu/logo.png'),
               ('obj_priv', 'restaurant-documents', 'ten_p61e/docs/gst.pdf');
        ALTER ROLE restronex_app_login WITH PASSWORD 'p61e_login_pw';
      `);

      // Negative checks as anon and authenticated: RPC oracles blocked + restaurant-assets still readable + restaurant-documents blocked!
      for (const role of ["anon", "authenticated"]) {
        const client = await adminPool.connect();
        try {
          await client.query("BEGIN");
          await client.query(`SET LOCAL ROLE ${role}`);
          await assert.rejects(
            client.query(`SELECT public.is_active_tenant('ten_p61e')`),
            (err: { code?: string }) => err.code === "42501",
            `${role} must be blocked from is_active_tenant`
          );
          await client.query("ROLLBACK");

          await client.query("BEGIN");
          await client.query(`SET LOCAL ROLE ${role}`);
          await assert.rejects(
            client.query(`SELECT public.can_link_outlet_member('mem_x', 'out_x')`),
            (err: { code?: string }) => err.code === "42501",
            `${role} must be blocked from can_link_outlet_member`
          );
          await client.query("ROLLBACK");

          await client.query("BEGIN");
          await client.query(`SET LOCAL ROLE ${role}`);
          const pubAssets = await client.query(`SELECT id, bucket_id FROM storage.objects ORDER BY id`);
          assert.deepEqual(pubAssets.rows, [{ id: "obj_pub", bucket_id: "restaurant-assets" }], `${role} sees ONLY public restaurant-assets without 42501`);
          await client.query("COMMIT");
        } finally {
          client.release();
        }
      }

      // Positive checks via actual restronex_app_login TCP login (NOBYPASSRLS + inherited restronex_app)
      const loginUrl = `postgresql://restronex_app_login:p61e_login_pw@127.0.0.1:${port}/postgres`;
      const loginPool = new pg.Pool({ connectionString: loginUrl, max: 1 });
      try {
        const lc = await loginPool.connect();
        try {
          await lc.query("BEGIN");
          // Without GUC context: fail-closed -> 0 tenants
          const zeroT = await lc.query(`SELECT count(*)::int AS cnt FROM public."Tenant"`);
          assert.equal(zeroT.rows[0].cnt, 0);

          // Coupon checkout SELECT works (1 policy)
          const coupons = await lc.query(`SELECT code FROM public."PlatformCoupon"`);
          assert.deepEqual(coupons.rows, [{ code: "STAGING10" }]);

          // Coupon INSERT without platform_admin fails with 42501
          await assert.rejects(
            lc.query(`INSERT INTO public."PlatformCoupon" ("id", "code", "discountType", "discountValue", "updatedAt") VALUES ('cpn_bad', 'BAD', 'FIXED', 50, NOW())`),
            (err: { code?: string }) => err.code === "42501"
          );
          await lc.query("ROLLBACK");

          // Coupon checkout UPDATE with tenant GUC works, coupon INSERT with platform_admin works
          await lc.query("BEGIN");
          await lc.query(`SELECT pg_catalog.set_config('app.current_tenant_id', 'ten_p61e', true)`);
          await lc.query(`UPDATE public."PlatformCoupon" SET "redeemedCount" = "redeemedCount" + 1 WHERE "id" = 'cpn_p61e'`);
          await lc.query(`INSERT INTO public."PlatformCouponRedemption" ("id", "couponId", "tenantId", "razorpayOrderId", "discountPaise") VALUES ('red_1', 'cpn_p61e', 'ten_p61e', 'ord_rzp_1', 100)`);
          const redRows = await lc.query(`SELECT id FROM public."PlatformCouponRedemption"`);
          assert.deepEqual(redRows.rows, [{ id: "red_1" }]);
          await lc.query("COMMIT");

          // platform_admin can insert and delete coupons
          await lc.query("BEGIN");
          await lc.query(`SELECT pg_catalog.set_config('app.access_mode', 'platform_admin', true)`);
          await lc.query(`INSERT INTO public."PlatformCoupon" ("id", "code", "discountType", "discountValue", "updatedAt") VALUES ('cpn_admin', 'ADM20', 'PERCENTAGE', 20, NOW())`);
          await lc.query(`DELETE FROM public."PlatformCoupon" WHERE "id" = 'cpn_admin'`);
          await lc.query("COMMIT");

          // get_public_qr_gateway_summary works for restronex_app_login
          await lc.query("BEGIN");
          const gw = await lc.query(`SELECT * FROM public.get_public_qr_gateway_summary('ten_p61e')`);
          assert.equal(gw.rows.length, 0, "Without QR/member context, get_public_qr_gateway_summary returns 0 rows safely");
          await lc.query("COMMIT");
        } finally {
          lc.release();
        }
      } finally {
        await loginPool.end();
      }

      console.log("PHASE61E_REMEDIATION_VERIFIED", {
        secDefLockedDown: "29/29",
        publicFuncsAnonAuthExec: p.any_public_fn_anon_auth_exec,
        platformCouponPoliciesPerCmd: "1/cmd",
        storagePublicAssetReadVerified: true,
        loginRoleTested: "restronex_app_login (NOBYPASSRLS -> restronex_app)",
      });
    } finally {
      await adminPool.end();
    }
  } finally {
    try {
      spawnSync(findPgBin("pg_ctl"), ["-D", dataDir, "stop", "-m", "immediate"], { stdio: "ignore" });
    } catch {}
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
    if (fs.existsSync(logFile)) fs.rmSync(logFile, { force: true });
  }
}

main().catch((err) => {
  console.error("PHASE61E_REMEDIATION_TEST_FAILED:", err);
  process.exit(1);
});
