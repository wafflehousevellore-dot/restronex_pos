import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";

const EXPECTED_STAGING_REF = "qzfqkhceqzebbzigsxbw";
const FORBIDDEN_PROD_REF = "lyazkknncizzhqzamqmd";

function assertSafeStagingEnv() {
  const ref = (process.env.SUPABASE_STAGING_PROJECT_REF || "").trim();
  const apiUrl = (process.env.STAGING_SUPABASE_URL || "").trim();
  const directUrl = (process.env.STAGING_DIRECT_URL || "").trim();
  const appUrl = (process.env.STAGING_DATABASE_URL || "").trim();

  if (ref !== EXPECTED_STAGING_REF) {
    throw new Error(`FAIL_CLOSED: SUPABASE_STAGING_PROJECT_REF must equal "${EXPECTED_STAGING_REF}".`);
  }
  if ([ref, apiUrl, directUrl, appUrl].some((v) => v.includes(FORBIDDEN_PROD_REF))) {
    throw new Error(`FAIL_CLOSED: Forbidden Production ref "${FORBIDDEN_PROD_REF}" detected in Staging environment.`);
  }
  if (!apiUrl.startsWith(`https://${EXPECTED_STAGING_REF}.supabase.co`)) {
    throw new Error(`FAIL_CLOSED: STAGING_SUPABASE_URL must target https://${EXPECTED_STAGING_REF}.supabase.co`);
  }
  const directParsed = new URL(directUrl);
  if (!directParsed.hostname.includes(EXPECTED_STAGING_REF) && !directParsed.username.includes(EXPECTED_STAGING_REF)) {
    throw new Error(`FAIL_CLOSED: STAGING_DIRECT_URL host/user does not reference ${EXPECTED_STAGING_REF}.`);
  }
  if (appUrl) {
    const appParsed = new URL(appUrl);
    if (!appParsed.username.startsWith("restronex_app_login")) {
      throw new Error("FAIL_CLOSED: STAGING_DATABASE_URL must connect as least-privilege role restronex_app_login.");
    }
  }
}

function execPsql(psql, connUrl, args, execOpts = {}) {
  try {
    return execFileSync(psql, [connUrl, ...args], {
      ...execOpts,
      env: { ...(execOpts.env || process.env), PGCONNECT_TIMEOUT: "10" },
    });
  } catch (err) {
    const safeMsg = String(err?.message || "psql failed").replace(
      /postgres(?:ql)?:\/\/[^\s'"]+/gi,
      "postgresql://[REDACTED]"
    );
    throw new Error(safeMsg);
  }
}

export function applyAndVerifyStagingSchema({ dryRun = false } = {}) {
  const directUrl = process.env.STAGING_DIRECT_URL;
  const appUrl = process.env.STAGING_DATABASE_URL;
  const loginPassword = process.env.STAGING_APP_LOGIN_PASSWORD;
  assertSafeStagingEnv();

  const psql = process.env.PSQL_BIN || "psql";
  const repoRoot = process.cwd();

  const identity = execPsql(
    psql,
    directUrl,
    ["-At", "-c", "SELECT current_database(), current_user, inet_server_addr()::text, version();"],
    { encoding: "utf8" }
  ).trim();

  const tableCountBefore = Number(
    execPsql(
      psql,
      directUrl,
      ["-At", "-c", "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r';"],
      { encoding: "utf8" }
    ).trim()
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rx-staging-mig-"));
  try {
    // 1. Extensions
    execPsql(psql, directUrl, ["-v", "ON_ERROR_STOP=1", "-c", 'CREATE EXTENSION IF NOT EXISTS "uuid-ossp"; CREATE EXTENSION IF NOT EXISTS "pgcrypto";'], {
      stdio: "pipe",
    });

    // 2. If completely empty database, apply Prisma DDL baseline (all 79 models)
    if (tableCountBefore === 0) {
      const prismaBin = path.join(repoRoot, "node_modules/.bin/prisma");
      const ddl = execFileSync(
        prismaBin,
        ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
        {
          cwd: repoRoot,
          env: { ...process.env, DATABASE_URL: directUrl, DIRECT_URL: directUrl },
          encoding: "utf8",
        }
      );
      const schemaFile = path.join(tmpDir, "01_prisma_schema.sql");
      fs.writeFileSync(schemaFile, ddl, { mode: 0o600 });
      execPsql(psql, directUrl, ["-v", "ON_ERROR_STOP=1", "-f", schemaFile], { stdio: "pipe" });
    }

    // 3. Authoritative RLS, non-transactional CONCURRENTLY indexes, login role, coupons RLS, Phase 56 hardening, Phase 61E advisory remediation, and Outlet INSERT ... RETURNING RLS fix
    const orderedMigrations = [
      "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql",
      "supabase/migrations/20261202000002_rls_supporting_indexes_concurrently.sql",
      "supabase/migrations/20261202000003_restronex_app_login_role.sql",
      "supabase/migrations/20261205000001_platform_coupons_rls.sql",
      "supabase/migrations/20261209000000_phase56_security_hardening.sql",
      "supabase/migrations/20261215000001_phase61e_security_advisory_remediation.sql",
      "supabase/migrations/20261218000001_outlet_insert_returning_rls_fix.sql",
    ];
    for (const rel of orderedMigrations) {
      execPsql(psql, directUrl, ["-v", "ON_ERROR_STOP=1", "-f", path.join(repoRoot, rel)], { stdio: "pipe" });
    }

    // 4. Optional login password rotation via stdin + psql variable expansion (never passed in args or logs)
    if (loginPassword) {
      execPsql(psql, directUrl, ["-v", "ON_ERROR_STOP=1", "-v", `pw=${loginPassword}`], {
        input: "ALTER ROLE restronex_app_login WITH PASSWORD :'pw';\n",
        stdio: ["pipe", "pipe", "pipe"],
      });
    }

    // 5. Storage buckets & policies when Supabase storage schema exists
    const hasStorage = execPsql(
      psql,
      directUrl,
      ["-At", "-c", "SELECT to_regclass('storage.buckets') IS NOT NULL;"],
      { encoding: "utf8" }
    ).trim();
    if (hasStorage === "t") {
      execPsql(
        psql,
        directUrl,
        ["-v", "ON_ERROR_STOP=1"],
        {
          input: `
            INSERT INTO storage.buckets (id, name, public)
            VALUES ('restaurant-assets', 'restaurant-assets', true),
                   ('restaurant-documents', 'restaurant-documents', false)
            ON CONFLICT (id) DO NOTHING;
            DROP POLICY IF EXISTS "Public Read Access for Restaurant Assets" ON storage.objects;
            CREATE POLICY "Public Read Access for Restaurant Assets" ON storage.objects FOR SELECT TO public USING (bucket_id = 'restaurant-assets');
            DROP POLICY IF EXISTS "Tenant Isolated Asset Uploads" ON storage.objects;
            CREATE POLICY "Tenant Isolated Asset Uploads" ON storage.objects FOR INSERT TO restronex_app WITH CHECK (bucket_id = 'restaurant-assets' AND public.is_tenant_member((storage.foldername(name))[1]));
            DROP POLICY IF EXISTS "Tenant Isolated Document Access" ON storage.objects;
            CREATE POLICY "Tenant Isolated Document Access" ON storage.objects FOR ALL TO restronex_app USING (bucket_id = 'restaurant-documents' AND public.is_tenant_member((storage.foldername(name))[1])) WITH CHECK (bucket_id = 'restaurant-documents' AND public.is_tenant_member((storage.foldername(name))[1]));
          `,
          stdio: ["pipe", "pipe", "pipe"],
        }
      );
    }

    // 6. Read-only security verification
    const stats = execPsql(
      psql,
      directUrl,
      [
        "-At",
        "-c",
        `SELECT json_build_object(
          'publicTables', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'),
          'rlsEnabled', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity),
          'rlsForced', (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relforcerowsecurity),
          'publicPolicies', (SELECT count(*) FROM pg_policies WHERE schemaname='public'),
          'rateLimitBucket', (SELECT to_regclass('security.rate_limit_bucket') IS NOT NULL),
          'restronexAppBypass', (SELECT rolbypassrls OR rolcanlogin OR rolsuper FROM pg_roles WHERE rolname='restronex_app'),
          'restronexLoginUnsafe', (SELECT rolbypassrls OR rolsuper OR NOT rolcanlogin FROM pg_roles WHERE rolname='restronex_app_login'),
          'publicTableAnonSelectGrants', (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema='public' AND grantee IN ('PUBLIC','anon','authenticated')),
          'secDefFuncTotal', (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f' AND p.prosecdef),
          'secDefFuncAnonOrAuthExec', (
            SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
            WHERE n.nspname='public' AND p.prokind='f' AND p.prosecdef
              AND (
                has_function_privilege('public', p.oid, 'EXECUTE')
                OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') AND has_function_privilege('anon', p.oid, 'EXECUTE'))
                OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') AND has_function_privilege('authenticated', p.oid, 'EXECUTE'))
              )
          ),
          'secDefFuncAppExec', (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f' AND p.prosecdef AND has_function_privilege('restronex_app', p.oid, 'EXECUTE')),
          'platformCouponAllPolicyCount', (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename='PlatformCoupon' AND cmd='ALL'),
          'hasCanAccessOutletRow', EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='can_access_outlet_row')
        );`,
      ],
      { encoding: "utf8" }
    ).trim();

    const parsed = JSON.parse(stats);
    assert.equal(parsed.publicTables, 79, `Expected 79 public tables, got ${parsed.publicTables}`);
    assert.equal(parsed.rlsEnabled, parsed.publicTables, "Every public table must enable RLS");
    assert.equal(parsed.rlsForced, parsed.publicTables, "Every public table must force RLS");
    assert.equal(parsed.rateLimitBucket, true, "security.rate_limit_bucket must exist");
    assert.equal(parsed.restronexAppBypass, false, "restronex_app must be NOLOGIN/NOBYPASSRLS/NOSUPERUSER");
    assert.equal(parsed.restronexLoginUnsafe, false, "restronex_app_login must be LOGIN/NOBYPASSRLS/NOSUPERUSER");
    assert.equal(parsed.publicTableAnonSelectGrants, 0, "PUBLIC/anon/authenticated must have 0 table grants in public");
    assert.equal(parsed.secDefFuncAnonOrAuthExec, 0, "PUBLIC/anon/authenticated must have 0 SECURITY DEFINER EXECUTE grants");
    assert.equal(parsed.secDefFuncAppExec, parsed.secDefFuncTotal, "restronex_app must retain EXECUTE on all SECURITY DEFINER helpers");
    assert.equal(parsed.platformCouponAllPolicyCount, 0, "PlatformCoupon must split FOR ALL to avoid overlapping permissive policies");
    assert.equal(parsed.hasCanAccessOutletRow, true, "can_access_outlet_row helper must exist after outlet RLS remediation");

    // 7. Fail-closed unauthenticated probe under restricted login role
    if (appUrl && !dryRun) {
      const zeroRows = Number(
        execPsql(
          psql,
          appUrl,
          ["-At", "-c", 'SELECT count(*) FROM public."Tenant";'],
          { encoding: "utf8" }
        ).trim()
      );
      assert.equal(zeroRows, 0, "Unauthenticated restronex_app_login session without RLS GUCs must see 0 tenants");
    }

    return {
      targetRef: EXPECTED_STAGING_REF,
      tableCountBefore,
      hasStorageSchema: hasStorage === "t",
      postgresVersionLine: identity.split("|").pop()?.trim() || "unknown",
      verification: parsed,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const dryRun = process.argv.includes("--dry-run");
  const res = applyAndVerifyStagingSchema({ dryRun });
  console.log(JSON.stringify({ ok: true, ...res }, null, 2));
}
