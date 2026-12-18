import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  LEGACY_PRODUCTION_SENTRY_DSN,
  resolveSentryRuntimeConfig,
} from "../../src/lib/sentry-config";

function withEnv(vars: Record<string, string | undefined>, fn: () => void) {
  const backup: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    backup[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(backup)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const CLEAN_ENV = {
  NODE_ENV: undefined,
  VERCEL_ENV: undefined,
  NEXT_PUBLIC_VERCEL_ENV: undefined,
  VERCEL_URL: undefined,
  NEXT_PUBLIC_VERCEL_URL: undefined,
  VERCEL_PROJECT_PRODUCTION_URL: undefined,
  NEXT_PUBLIC_APP_URL: undefined,
  NEXT_PUBLIC_APP_ENV: undefined,
  RESTRONEX_STAGING: undefined,
  NEXT_PUBLIC_SENTRY_DSN: undefined,
  SENTRY_DSN: undefined,
  NEXT_PUBLIC_SENTRY_ENABLED: undefined,
};

function runTests() {
  // 1. Staging deployed with --prod (VERCEL_ENV=production on restronex-staging.vercel.app) must NOT inherit Production Sentry DSN
  withEnv(
    {
      ...CLEAN_ENV,
      NODE_ENV: "production",
      VERCEL_ENV: "production",
      NEXT_PUBLIC_APP_URL: "https://restronex-staging.vercel.app/",
      VERCEL_PROJECT_PRODUCTION_URL: "restronex-staging.vercel.app",
    },
    () => {
      const serverCfg = resolveSentryRuntimeConfig();
      assert.equal(serverCfg.environment, "staging");
      assert.equal(serverCfg.enabled, false);
      assert.equal(serverCfg.dsn, undefined);

      const clientCfg = resolveSentryRuntimeConfig({
        clientSide: true,
        runtimeHost: "restronex-staging.vercel.app",
      });
      assert.equal(clientCfg.environment, "staging");
      assert.equal(clientCfg.enabled, false);
      assert.equal(clientCfg.dsn, undefined);
    }
  );

  // 2. Explicit Staging DSN is honored and tagged environment="staging"
  withEnv(
    {
      ...CLEAN_ENV,
      NODE_ENV: "production",
      VERCEL_ENV: "production",
      NEXT_PUBLIC_APP_URL: "https://restronex-staging.vercel.app",
      NEXT_PUBLIC_SENTRY_DSN: "https://stagingkey@o111.ingest.sentry.io/222",
    },
    () => {
      const cfg = resolveSentryRuntimeConfig({
        clientSide: true,
        runtimeHost: "restronex-staging.vercel.app",
      });
      assert.equal(cfg.environment, "staging");
      assert.equal(cfg.enabled, true);
      assert.equal(cfg.dsn, "https://stagingkey@o111.ingest.sentry.io/222");
    }
  );

  // 3. Preview and local dev fail isolated with no Production DSN fallback
  withEnv(
    {
      ...CLEAN_ENV,
      NODE_ENV: "production",
      VERCEL_ENV: "preview",
      NEXT_PUBLIC_APP_URL: "https://www.restronexpos.com",
    },
    () => {
      const previewCfg = resolveSentryRuntimeConfig();
      assert.equal(previewCfg.environment, "preview");
      assert.equal(previewCfg.enabled, false);
      assert.equal(previewCfg.dsn, undefined);
    }
  );

  withEnv(
    {
      ...CLEAN_ENV,
      NODE_ENV: "development",
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
    },
    () => {
      const devCfg = resolveSentryRuntimeConfig({ clientSide: true, runtimeHost: "localhost" });
      assert.equal(devCfg.environment, "development");
      assert.equal(devCfg.enabled, false);
      assert.equal(devCfg.dsn, undefined);
    }
  );

  // 4. Verified Production preserves legacy fallback DSN cleanly
  withEnv(
    {
      ...CLEAN_ENV,
      NODE_ENV: "production",
      VERCEL_ENV: "production",
      NEXT_PUBLIC_APP_URL: "https://www.restronexpos.com",
      VERCEL_PROJECT_PRODUCTION_URL: "www.restronexpos.com",
    },
    () => {
      const prodCfg = resolveSentryRuntimeConfig({
        clientSide: true,
        runtimeHost: "www.restronexpos.com",
      });
      assert.equal(prodCfg.environment, "production");
      assert.equal(prodCfg.enabled, true);
      assert.equal(prodCfg.dsn, LEGACY_PRODUCTION_SENTRY_DSN);
    }
  );

  // 5. Explicit NEXT_PUBLIC_SENTRY_DSN=disabled overrides even in production
  withEnv(
    {
      ...CLEAN_ENV,
      NODE_ENV: "production",
      VERCEL_ENV: "production",
      NEXT_PUBLIC_APP_URL: "https://www.restronexpos.com",
      NEXT_PUBLIC_SENTRY_DSN: "disabled",
    },
    () => {
      const disabledCfg = resolveSentryRuntimeConfig();
      assert.equal(disabledCfg.enabled, false);
      assert.equal(disabledCfg.dsn, undefined);
    }
  );

  // 6. Verify CI workflow uses Node 26 & supabase/config.toml disables broken clerk block without domain
  const root = process.cwd();
  const wf = fs.readFileSync(path.join(root, ".github/workflows/staging-infrastructure.yml"), "utf8");
  assert.ok(wf.includes('node-version: "26"'), "Workflow must align with package.json Node 26");
  assert.ok(!wf.includes('node-version: "22"'), "Workflow must not reference outdated Node 22");

  const supaCfg = fs.readFileSync(path.join(root, "supabase/config.toml"), "utf8");
  assert.ok(/\[auth\.third_party\.clerk\][\s\S]*?enabled\s*=\s*false/.test(supaCfg));

  console.log("STAGING_CONFIG_COMPATIBILITY_TESTS_PASSED", { passed: 6, total: 6 });
}

runTests();
