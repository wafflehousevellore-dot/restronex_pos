/**
 * Phase 6J Regression Suite: Marketplace Route Hardening & Cryptographic Key-Ring Rotation
 *
 * Tests:
 * 1. Zero-downtime key-ring fallback & metadata-guided rotation across:
 *    - src/lib/encryption.ts (PAYMENT_ENCRYPTION_KEY <- RAZORPAY_KEY_SECRET <- legacy)
 *    - src/lib/platform-totp.ts (PLATFORM_MFA_SECRET <- CLERK_SECRET_KEY / JWT_SECRET <- legacy)
 *    - src/lib/integrations/services/connection-service.ts (AGGREGATOR_ENCRYPTION_KEY <- legacy)
 * 2. Real Next.js route handlers for /api/marketplace, /api/marketplace/activate,
 *    and /api/marketplace/deactivate against ephemeral PG17 + `restronex_app` (NOBYPASSRLS):
 *    - Unauthenticated -> 401
 *    - Invalid JSON / array / non-string serviceId -> 400 (never 500)
 *    - CASHIER role -> GET 200 (isOwnerOrManager=false), activate/deactivate 403
 *    - Cross-tenant tenantId / cross-tenant outletId -> 403 (never 500)
 *    - OUTLET_MANAGER sibling outlet restriction -> 403 on unauthorized outlet, 200 on assigned outlet
 *    - Non-activated / already-deactivated service on deactivate -> 404 (prevents Prisma P2025 500)
 *    - Non-existent service -> 404; core service deactivation -> 400
 *    - OWNER activate -> GET (ACTIVE) -> deactivate -> 404 repeat deactivate
 *    - PlatformAdmin without membership -> 200 on valid tenant, 403 on nonexistent tenant / mismatched outlet
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import jwt from "jsonwebtoken";
import pg from "pg";
import { NextRequest } from "next/server";

const PORT = 55451;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);

function findPgBin(tool: string): string {
  const p = path.join(PG_BIN, tool);
  return fs.existsSync(p) ? p : tool;
}

const authState: {
  clerkUserId: string | null;
  orgId: string | null;
  cookies: Record<string, string>;
} = {
  clerkUserId: null,
  orgId: null,
  cookies: {},
};

const userMap: Record<
  string,
  { id: string; email: string; name: string; isPlatformAdmin: boolean }
> = {
  clk_owner_a: { id: "u_owner_a", email: "ownera@alpha.test", name: "Owner A", isPlatformAdmin: false },
  clk_cashier_a1: { id: "u_cashier_a1", email: "cashier@alpha.test", name: "Cashier A1", isPlatformAdmin: false },
  clk_outmgr_a1: { id: "u_outmgr_a1", email: "outmgra1@alpha.test", name: "OutletMgr A1", isPlatformAdmin: false },
  clk_owner_b: { id: "u_owner_b", email: "ownerb@beta.test", name: "Owner B", isPlatformAdmin: false },
  clk_spoof_admin: { id: "u_spoof_admin", email: "spoof@restronex.local", name: "Spoofed Admin", isPlatformAdmin: true },
  clk_plat_admin: { id: "u_plat_admin", email: "wafflehousevellore@gmail.com", name: "Platform Owner", isPlatformAdmin: true },
};

const clerkMock = {
  auth: async () => ({
    userId: authState.clerkUserId,
    orgId: authState.orgId,
    sessionId: authState.clerkUserId ? `sess_${authState.clerkUserId}` : null,
  }),
  currentUser: async () => {
    if (!authState.clerkUserId || !userMap[authState.clerkUserId]) return null;
    const u = userMap[authState.clerkUserId];
    return {
      id: authState.clerkUserId,
      primaryEmailAddressId: `em_${u.id}`,
      emailAddresses: [
        { id: `em_${u.id}`, emailAddress: u.email, verification: { status: "verified" } },
      ],
      firstName: u.name.split(" ")[0],
      lastName: u.name.split(" ").slice(1).join(" "),
      imageUrl: null,
    };
  },
  verifyToken: async () => {
    throw new Error("Mock verifyToken not configured for bearer");
  },
  clerkClient: async () => ({
    organizations: {
      getOrganization: async ({ organizationId }: { organizationId: string }) => ({
        id: organizationId,
        name: organizationId,
        slug: organizationId,
      }),
    },
  }),
};

(globalThis as any).__PHASE6J_CLERK_MOCK__ = clerkMock;
if (typeof (Module as any).registerHooks === "function") {
  (Module as any).registerHooks({
    resolve(specifier: string, context: any, nextResolve: any) {
      if (specifier === "@clerk/nextjs/server") {
        return { url: "clerk-mock://phase6j-server", shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url: string, context: any, nextLoad: any) {
      if (url === "clerk-mock://phase6j-server") {
        return {
          format: "module",
          source: [
            "export const auth = (...a) => globalThis.__PHASE6J_CLERK_MOCK__.auth(...a);",
            "export const currentUser = (...a) => globalThis.__PHASE6J_CLERK_MOCK__.currentUser(...a);",
            "export const verifyToken = (...a) => globalThis.__PHASE6J_CLERK_MOCK__.verifyToken(...a);",
            "export const clerkClient = (...a) => globalThis.__PHASE6J_CLERK_MOCK__.clerkClient(...a);",
          ].join("\n"),
          shortCircuit: true,
        };
      }
      return nextLoad(url, context);
    },
  });
}

const originalLoad = (Module as any)._load;
(Module as any)._load = function patchedLoad(request: string, parent: any, isMain: boolean) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({
        get: (k: string) =>
          authState.cookies[k] ? { name: k, value: authState.cookies[k] } : undefined,
        set: (k: string, v: string) => {
          authState.cookies[k] = v;
        },
        delete: (k: string) => {
          delete authState.cookies[k];
        },
      }),
      headers: async () =>
        new Headers({ "x-forwarded-proto": "https", host: "test.restronex.local" }),
    };
  }
  if (request === "@clerk/nextjs/server") {
    return clerkMock;
  }
  return originalLoad.call(this, request, parent, isMain);
};

function setActor(clerkUserId: string | null, tenantId: string | null = null) {
  authState.clerkUserId = clerkUserId;
  authState.orgId = tenantId;
  authState.cookies = {};
  if (clerkUserId && userMap[clerkUserId]) {
    const u = userMap[clerkUserId];
    authState.cookies["restronex_session"] = jwt.sign(
      { sub: u.id, email: u.email, name: u.name, isPlatformAdmin: u.isPlatformAdmin },
      process.env.JWT_SECRET!,
      { expiresIn: "1h" }
    );
  }
  if (tenantId) {
    authState.cookies["restronex_org"] = tenantId;
  }
}

function makeReq(urlPath: string, method = "GET", body?: string): NextRequest {
  const init: any = {
    method,
    headers: { "content-type": "application/json" },
  };
  if (body !== undefined) {
    init.body = body;
  }
  return new NextRequest(`http://localhost:3000${urlPath}`, init);
}

async function runCryptographicKeyRingTests(assertions: { count: number }) {
  const enc = await import("../src/lib/encryption");
  const totp = await import("../src/lib/platform-totp");
  const { AggregatorConnectionService } = await import(
    "../src/lib/integrations/services/connection-service"
  );

  // Save/restore env vars cleanly
  const prevEnv = {
    PAYMENT_ENCRYPTION_KEY: process.env.PAYMENT_ENCRYPTION_KEY,
    PAYMENT_ENCRYPTION_LEGACY_KEYS: process.env.PAYMENT_ENCRYPTION_LEGACY_KEYS,
    RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
    PLATFORM_MFA_SECRET: process.env.PLATFORM_MFA_SECRET,
    PLATFORM_MFA_LEGACY_SECRETS: process.env.PLATFORM_MFA_LEGACY_SECRETS,
    CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY,
    JWT_SECRET: process.env.JWT_SECRET,
    AGGREGATOR_ENCRYPTION_KEY: process.env.AGGREGATOR_ENCRYPTION_KEY,
    AGGREGATOR_ENCRYPTION_LEGACY_KEYS: process.env.AGGREGATOR_ENCRYPTION_LEGACY_KEYS,
    ALLOW_LEGACY_DEFAULT_KEY_DECRYPT: process.env.ALLOW_LEGACY_DEFAULT_KEY_DECRYPT,
  };

  try {
    // 1. PAYMENT_ENCRYPTION_KEY fallback from RAZORPAY_KEY_SECRET -> rotation
    delete process.env.PAYMENT_ENCRYPTION_KEY;
    delete process.env.PAYMENT_ENCRYPTION_LEGACY_KEYS;
    delete process.env.ALLOW_LEGACY_DEFAULT_KEY_DECRYPT;
    process.env.RAZORPAY_KEY_SECRET = "rzp_live_legacy_secret_alpha";
    process.env.CLERK_SECRET_KEY = "sk_live_clerk_legacy_alpha";
    process.env.JWT_SECRET = "jwt_test_secret_alpha_123456789012";

    const legacyWaCipher = enc.encryptSecret("PLATFORM_MANAGED_TOKEN");
    assert.equal(enc.decryptSecretWithMetadata(legacyWaCipher).usedPrimaryKey, true);
    assertions.count++;

    // Activate dedicated PAYMENT_ENCRYPTION_KEY
    process.env.PAYMENT_ENCRYPTION_KEY = "dedicated_payment_enc_key_64_bytes_hex_material_0123456789abcdef";
    const metaAfterRotate = enc.decryptSecretWithMetadata(legacyWaCipher);
    assert.equal(metaAfterRotate.plaintext, "PLATFORM_MANAGED_TOKEN");
    assert.equal(metaAfterRotate.usedPrimaryKey, false);
    assert.ok(metaAfterRotate.keyIndex > 0);
    assertions.count += 3;

    // Re-encrypt under new primary key & rollback compatibility check
    const rotatedWaCipher = enc.encryptSecret(metaAfterRotate.plaintext!);
    const metaRotated = enc.decryptSecretWithMetadata(rotatedWaCipher);
    assert.equal(metaRotated.plaintext, "PLATFORM_MANAGED_TOKEN");
    assert.equal(metaRotated.usedPrimaryKey, true);
    assertions.count += 2;

    // Rotate RAZORPAY_KEY_SECRET too while keeping old RAZORPAY_KEY_SECRET in LEGACY_KEYS
    process.env.RAZORPAY_KEY_SECRET = "rzp_live_rotated_new";
    process.env.PAYMENT_ENCRYPTION_LEGACY_KEYS = "rzp_live_legacy_secret_alpha";
    assert.equal(enc.decryptSecret(legacyWaCipher), "PLATFORM_MANAGED_TOKEN");
    assert.equal(enc.decryptSecret("bad:payload"), null);
    assertions.count += 2;

    // Hardcoded default key NOT accepted when real env secrets are configured
    delete process.env.PAYMENT_ENCRYPTION_LEGACY_KEYS;
    delete process.env.PAYMENT_ENCRYPTION_KEY;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.CLERK_SECRET_KEY;
    const defaultEncrypted = enc.encryptSecret("default_secret_test");
    process.env.PAYMENT_ENCRYPTION_KEY = "strict_prod_payment_key_32_chars_min";
    assert.equal(enc.decryptSecret(defaultEncrypted), null);
    assertions.count++;

    // 2. PLATFORM_MFA_SECRET fallback from CLERK_SECRET_KEY (TOTP + backup codes + MFA session)
    delete process.env.PLATFORM_MFA_SECRET;
    delete process.env.PLATFORM_MFA_LEGACY_SECRETS;
    process.env.CLERK_SECRET_KEY = "sk_live_clerk_legacy_alpha";
    process.env.JWT_SECRET = "jwt_test_secret_alpha_123456789012";

    const rawTotpSecret = totp.generateBase32Secret();
    const legacyTotpEnc = totp.encryptTotpSecret(rawTotpSecret);
    const plainBackupCodes = totp.generateBackupCodes(4);
    const legacyBackupJson = totp.serializeBackupCodes(plainBackupCodes);
    const legacyCookie = totp.signPlatformMfaSessionToken({
      userId: "u_plat_admin",
      clerkUserId: "clk_plat_admin",
      sessionId: "sess_1",
    });

    // Configure dedicated PLATFORM_MFA_SECRET
    process.env.PLATFORM_MFA_SECRET = "dedicated_platform_mfa_secret_32bytes_hex_0123456789abcdef";

    const totpMeta = totp.decryptTotpSecretWithMetadata(legacyTotpEnc);
    assert.equal(totpMeta.plainBase32, rawTotpSecret);
    assert.equal(totpMeta.usedPrimaryKey, false);

    // Live TOTP code verification still works across secret rotation
    const step = Math.floor(Date.now() / 30_000);
    const tokenNow = totp.computeTotpAtStep(totp.decodeBase32(rawTotpSecret), step);
    const evalTotp = totp.evaluateMfaChallenge({
      secretEnc: legacyTotpEnc,
      backupCodesHashJson: legacyBackupJson,
      lastUsedStep: step - 1,
      rawCode: tokenNow,
    });
    assert.equal(evalTotp.ok, true);

    // Legacy HMAC backup code still verifies + gets marked consumed!
    const evalBackup = totp.evaluateMfaChallenge({
      secretEnc: legacyTotpEnc,
      backupCodesHashJson: legacyBackupJson,
      lastUsedStep: step,
      rawCode: plainBackupCodes[0],
    });
    assert.equal(evalBackup.ok, true);
    if (evalBackup.ok && evalBackup.method === "BACKUP") {
      assert.equal(evalBackup.remainingCount, 3);
      // Replay of consumed backup code rejected
      const replayBackup = totp.evaluateMfaChallenge({
        secretEnc: legacyTotpEnc,
        backupCodesHashJson: evalBackup.updatedBackupJson,
        lastUsedStep: step,
        rawCode: plainBackupCodes[0],
      });
      assert.equal(replayBackup.ok, false);
    }

    // Legacy MFA cookie remains accepted seamlessly & re-encrypted TOTP secret uses primary key
    assert.equal(
      totp.verifyPlatformMfaSessionToken(legacyCookie, {
        userId: "u_plat_admin",
        clerkUserId: "clk_plat_admin",
        sessionId: "sess_1",
      }),
      true
    );
    const rotatedTotpEnc = totp.encryptTotpSecret(totpMeta.plainBase32);
    const rotatedTotpMeta = totp.decryptTotpSecretWithMetadata(rotatedTotpEnc);
    assert.equal(rotatedTotpMeta.plainBase32, rawTotpSecret);
    assert.equal(rotatedTotpMeta.usedPrimaryKey, true);
    assertions.count += 8;

    // 3. AGGREGATOR_ENCRYPTION_KEY rotation + legacy default gating
    delete process.env.AGGREGATOR_ENCRYPTION_KEY;
    delete process.env.AGGREGATOR_ENCRYPTION_LEGACY_KEYS;
    delete process.env.ALLOW_LEGACY_DEFAULT_KEY_DECRYPT;
    const legacyAgg = AggregatorConnectionService.encryptCredentials({
      apiKey: "agg_secret_old",
      webhookSecret: "agg_wh_old",
    });

    process.env.AGGREGATOR_ENCRYPTION_KEY = "dedicated_agg_secret_key_for_prod_64bytes";
    // Without legacy opt-in, default hardcoded key is rejected when primary env key is active
    assert.deepEqual(AggregatorConnectionService.decryptCredentials(legacyAgg), {});

    // With explicit legacy key-ring opt-in, legacy ciphertext decrypts cleanly & rotates
    process.env.AGGREGATOR_ENCRYPTION_LEGACY_KEYS = "restronex_enterprise_secret_key_32_bytes_len!";
    const aggMeta = AggregatorConnectionService.decryptCredentialsWithMetadata(legacyAgg);
    assert.equal(aggMeta.credentials.apiKey, "agg_secret_old");
    assert.equal(aggMeta.usedPrimaryKey, false);

    const rotatedAgg = AggregatorConnectionService.encryptCredentials(aggMeta.credentials);
    const aggRotatedMeta = AggregatorConnectionService.decryptCredentialsWithMetadata(rotatedAgg);
    assert.equal(aggRotatedMeta.credentials.apiKey, "agg_secret_old");
    assert.equal(aggRotatedMeta.usedPrimaryKey, true);
    assertions.count += 5;
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function main() {
  const assertions = { count: 0 };
  await runCryptographicKeyRingTests(assertions);
  console.log(`✅ [PASS] Cryptographic key-ring & rotation tests (${assertions.count} assertions)`);

  const tmpDir = fs.mkdtempSync("/tmp/restronex_pg17_p6j_");
  const dataDir = path.join(tmpDir, "data");
  const logFile = path.join(tmpDir, "postgres.log");
  const env = { ...process.env, LC_ALL: "C", LANG: "C" };

  execFileSync(
    findPgBin("initdb"),
    ["-D", dataDir, "-U", "postgres", "-A", "trust", "--encoding=UTF8"],
    { env, stdio: "pipe" }
  );
  execFileSync(
    findPgBin("pg_ctl"),
    ["-D", dataDir, "-l", logFile, "-o", `-F -p ${PORT} -k ${tmpDir} -h 127.0.0.1`, "start"],
    { env, stdio: "pipe" }
  );

  let adminPool: pg.Pool | null = null;
  try {
    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/postgres`;
    const appUrl = `postgresql://restronex_app:restronex_app_pw@127.0.0.1:${PORT}/postgres`;

    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = adminUrl;
    process.env.PG_POOL_MAX = "1";
    process.env.JWT_SECRET = "isolated_phase6j_jwt_secret_key_12345";
    process.env.PAYMENT_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    const schemaDdl = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      {
        cwd: ROOT_DIR,
        env: { ...process.env, DATABASE_URL: appUrl, DIRECT_URL: adminUrl },
        maxBuffer: 10 * 1024 * 1024,
      }
    ).toString("utf8");

    adminPool = new pg.Pool({ connectionString: adminUrl, max: 2 });
    await adminPool.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
      END $$;
    `);
    await adminPool.query(schemaDdl);
    await adminPool.query(fs.readFileSync(MIGRATION_PATH, "utf8"));
    await adminPool.query(
      `ALTER ROLE restronex_app WITH LOGIN PASSWORD 'restronex_app_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;`
    );
    await adminPool.query(
      `GRANT USAGE ON SCHEMA public TO restronex_app;
       GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restronex_app;
       GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restronex_app;`
    );

    await adminPool.query(`
      INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
        ('u_owner_a', 'clk_owner_a', 'ownera@alpha.test', 'Owner A', 'OWNER', false, NOW()),
        ('u_cashier_a1', 'clk_cashier_a1', 'cashier@alpha.test', 'Cashier A1', 'CASHIER', false, NOW()),
        ('u_outmgr_a1', 'clk_outmgr_a1', 'outmgra1@alpha.test', 'OutletMgr A1', 'OUTLET_MANAGER', false, NOW()),
        ('u_owner_b', 'clk_owner_b', 'ownerb@beta.test', 'Owner B', 'OWNER', false, NOW()),
        ('u_spoof_admin', 'clk_spoof_admin', 'spoof@restronex.local', 'Spoofed Admin', 'PLATFORM_OWNER', true, NOW()),
        ('u_plat_admin', 'clk_plat_admin', 'wafflehousevellore@gmail.com', 'Platform Owner', 'PLATFORM_OWNER', true, NOW());

      INSERT INTO "Tenant" ("id", "name", "slug", "businessType", "email", "phone", "status", "timeZone", "updatedAt") VALUES
        ('t_a', 'Alpha Kitchen', 'alpha-kitchen', 'Restaurant', 'ownera@alpha.test', '9999900001', 'ACTIVE', 'Asia/Kolkata', NOW()),
        ('t_b', 'Beta Bistro', 'beta-bistro', 'Restaurant', 'ownerb@beta.test', '9999900002', 'ACTIVE', 'Asia/Kolkata', NOW());

      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "city", "address", "phone", "status", "updatedAt") VALUES
        ('o_a1', 't_a', 'Alpha Main', 'alpha-main', 'Chennai', '12 Main Rd', '9999900001', 'ACTIVE', NOW()),
        ('o_a2', 't_a', 'Alpha Branch', 'alpha-branch', 'Vellore', '14 Branch Rd', '9999900003', 'ACTIVE', NOW()),
        ('o_b1', 't_b', 'Beta Main', 'beta-main', 'Bengaluru', '34 Beta Rd', '9999900002', 'ACTIVE', NOW());

      INSERT INTO "Membership" ("id", "userId", "tenantId", "outletId", "role", "status", "permissionsJson", "updatedAt") VALUES
        ('m_owner_a', 'u_owner_a', 't_a', NULL, 'OWNER', 'ACTIVE', '[]', NOW()),
        ('m_cashier_a1', 'u_cashier_a1', 't_a', 'o_a1', 'CASHIER', 'ACTIVE', '["pos.view"]', NOW()),
        ('m_outmgr_a1', 'u_outmgr_a1', 't_a', 'o_a1', 'OUTLET_MANAGER', 'ACTIVE', '["pos.view","settings.view"]', NOW()),
        ('m_owner_b', 'u_owner_b', 't_b', NULL, 'OWNER', 'ACTIVE', '[]', NOW());

      INSERT INTO "OutletMember" ("id", "membershipId", "outletId") VALUES
        ('om_cashier_a1', 'm_cashier_a1', 'o_a1'),
        ('om_outmgr_a1', 'm_outmgr_a1', 'o_a1');

      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "isActive", "sortOrder") VALUES
        ('plan_growth', 'Growth', 'growth', 199900, 1999000, 5, 25, '[]', true, 1);

      INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "billingCycle", "currentPeriodStart", "currentPeriodEnd", "updatedAt") VALUES
        ('sub_a', 't_a', 'plan_growth', 'ACTIVE', 'MONTHLY', NOW() - INTERVAL '5 days', NOW() + INTERVAL '25 days', NOW());

      INSERT INTO "MarketplaceService" ("id", "name", "category", "description", "implementationStatus", "requiredPlanTier", "isCoreDefault", "sortOrder", "updatedAt") VALUES
        ('svc_core', 'POS Terminal', 'operations', 'Core POS', 'OPERATIONAL', 'STARTER', true, 1, NOW()),
        ('svc_addon', 'Loyalty & Wallet', 'crm', 'Customer loyalty', 'OPERATIONAL', 'GROWTH', false, 2, NOW()),
        ('svc_planned', 'AI Forecasting', 'analytics', 'Planned roadmap', 'PLANNED', 'SCALE', false, 3, NOW());
    `);

    const marketplaceGet = await import("../src/app/api/marketplace/route");
    const marketplaceActivate = await import("../src/app/api/marketplace/activate/route");
    const marketplaceDeactivate = await import("../src/app/api/marketplace/deactivate/route");

    // 1. Unauthenticated -> 401 across all 3 endpoints (even with empty/invalid JSON body!)
    setActor(null);
    assert.equal((await marketplaceGet.GET(makeReq("/api/marketplace"))).status, 401);
    assert.equal(
      (await marketplaceActivate.POST(makeReq("/api/marketplace/activate", "POST", ""))).status,
      401
    );
    assert.equal(
      (await marketplaceDeactivate.POST(makeReq("/api/marketplace/deactivate", "POST", ""))).status,
      401
    );
    assert.equal(
      (
        await marketplaceActivate.POST(
          makeReq("/api/marketplace/activate", "POST", JSON.stringify({ serviceId: "svc_addon" }))
        )
      ).status,
      401
    );
    assert.equal(
      (
        await marketplaceDeactivate.POST(
          makeReq("/api/marketplace/deactivate", "POST", JSON.stringify({ serviceId: "svc_addon" }))
        )
      ).status,
      401
    );
    assertions.count += 5;

    // 2. CASHIER -> GET 200 (read-only), activate/deactivate -> 403
    setActor("clk_cashier_a1", "t_a");
    const cashierGet = await marketplaceGet.GET(makeReq("/api/marketplace"));
    assert.equal(cashierGet.status, 200);
    const cashierBody = await cashierGet.json();
    assert.equal(cashierBody.isOwnerOrManager, false);
    assert.equal(
      (
        await marketplaceActivate.POST(
          makeReq("/api/marketplace/activate", "POST", JSON.stringify({ serviceId: "svc_addon" }))
        )
      ).status,
      403
    );
    assert.equal(
      (
        await marketplaceDeactivate.POST(
          makeReq("/api/marketplace/deactivate", "POST", JSON.stringify({ serviceId: "svc_addon" }))
        )
      ).status,
      403
    );
    assertions.count += 4;

    // 3. OWNER malformed/non-string input -> 400 (never 500)
    setActor("clk_owner_a", "t_a");
    assert.equal(
      (await marketplaceActivate.POST(makeReq("/api/marketplace/activate", "POST", "{bad-json"))).status,
      400
    );
    assert.equal(
      (await marketplaceActivate.POST(makeReq("/api/marketplace/activate", "POST", "[]"))).status,
      400
    );
    assert.equal(
      (
        await marketplaceActivate.POST(
          makeReq("/api/marketplace/activate", "POST", JSON.stringify({ serviceId: { nested: 1 } }))
        )
      ).status,
      400
    );
    assert.equal(
      (
        await marketplaceDeactivate.POST(
          makeReq("/api/marketplace/deactivate", "POST", JSON.stringify({ serviceId: 123 }))
        )
      ).status,
      400
    );
    assertions.count += 4;

    // 4. OWNER cross-tenant tenantId / cross-tenant outletId -> 403
    assert.equal((await marketplaceGet.GET(makeReq("/api/marketplace?tenantId=t_b"))).status, 403);
    assert.equal(
      (
        await marketplaceActivate.POST(
          makeReq(
            "/api/marketplace/activate",
            "POST",
            JSON.stringify({ serviceId: "svc_addon", tenantId: "t_b" })
          )
        )
      ).status,
      403
    );
    assert.equal(
      (
        await marketplaceActivate.POST(
          makeReq(
            "/api/marketplace/activate",
            "POST",
            JSON.stringify({ serviceId: "svc_addon", outletId: "o_b1" })
          )
        )
      ).status,
      403
    );
    assert.equal(
      (
        await marketplaceDeactivate.POST(
          makeReq(
            "/api/marketplace/deactivate",
            "POST",
            JSON.stringify({ serviceId: "svc_addon", tenantId: "t_b" })
          )
        )
      ).status,
      403
    );
    assertions.count += 4;

    // 5. OWNER deactivate when never activated -> 404 (not P2025 500!)
    const deactUnactivated = await marketplaceDeactivate.POST(
      makeReq("/api/marketplace/deactivate", "POST", JSON.stringify({ serviceId: "svc_addon" }))
    );
    assert.equal(deactUnactivated.status, 404);
    assert.equal(
      (
        await marketplaceDeactivate.POST(
          makeReq("/api/marketplace/deactivate", "POST", JSON.stringify({ serviceId: "svc_missing" }))
        )
      ).status,
      404
    );
    assert.equal(
      (
        await marketplaceDeactivate.POST(
          makeReq("/api/marketplace/deactivate", "POST", JSON.stringify({ serviceId: "svc_core" }))
        )
      ).status,
      400
    );
    assertions.count += 3;

    // 6. OWNER activate -> GET -> deactivate -> repeat deactivate (404)
    const actRes = await marketplaceActivate.POST(
      makeReq(
        "/api/marketplace/activate",
        "POST",
        JSON.stringify({ serviceId: "svc_addon", outletId: "o_a1" })
      )
    );
    assert.equal(actRes.status, 200);
    const getAfterAct = await (await marketplaceGet.GET(makeReq("/api/marketplace"))).json();
    const svcRow = getAfterAct.services.find((s: any) => s.id === "svc_addon");
    assert.equal(svcRow?.lifecycleStatus, "ACTIVE");
    assert.equal(svcRow?.applicableOutletId, "o_a1");

    const deactOk = await marketplaceDeactivate.POST(
      makeReq("/api/marketplace/deactivate", "POST", JSON.stringify({ serviceId: "svc_addon" }))
    );
    assert.equal(deactOk.status, 200);

    const deactRepeat = await marketplaceDeactivate.POST(
      makeReq("/api/marketplace/deactivate", "POST", JSON.stringify({ serviceId: "svc_addon" }))
    );
    assert.equal(deactRepeat.status, 404);
    assertions.count += 5;

    // 7. OUTLET_MANAGER cannot target unauthorized sibling outlet o_a2 -> 403; can target o_a1 -> 200
    setActor("clk_outmgr_a1", "t_a");
    assert.equal(
      (
        await marketplaceActivate.POST(
          makeReq(
            "/api/marketplace/activate",
            "POST",
            JSON.stringify({ serviceId: "svc_addon", outletId: "o_a2" })
          )
        )
      ).status,
      403
    );
    assert.equal(
      (
        await marketplaceActivate.POST(
          makeReq(
            "/api/marketplace/activate",
            "POST",
            JSON.stringify({ serviceId: "svc_addon", outletId: "o_a1" })
          )
        )
      ).status,
      200
    );
    assertions.count += 2;

    // 8. Non-allowlisted admin email cannot escalate even with DB flags -> 403
    setActor("clk_spoof_admin", null);
    assert.equal(
      (await marketplaceGet.GET(makeReq("/api/marketplace?tenantId=t_a"))).status,
      403
    );
    assertions.count += 1;

    // 9. Verified PlatformAdmin without Membership row -> 200 on valid tenant, 403 on nonexistent tenant or foreign outlet
    setActor("clk_plat_admin", null);
    assert.equal(
      (await marketplaceGet.GET(makeReq("/api/marketplace?tenantId=t_a"))).status,
      200
    );
    assert.equal(
      (await marketplaceGet.GET(makeReq("/api/marketplace?tenantId=t_nonexistent"))).status,
      403
    );
    assert.equal(
      (
        await marketplaceActivate.POST(
          makeReq(
            "/api/marketplace/activate",
            "POST",
            JSON.stringify({ serviceId: "svc_addon", tenantId: "t_a", outletId: "o_b1" })
          )
        )
      ).status,
      403
    );
    assert.equal(
      (
        await marketplaceDeactivate.POST(
          makeReq(
            "/api/marketplace/deactivate",
            "POST",
            JSON.stringify({ serviceId: "svc_addon", tenantId: "t_a" })
          )
        )
      ).status,
      200
    );
    assertions.count += 4;

    // The plan sold as Business is the top one: every ready add-on opens, none of them locked
    await adminPool.query(`
      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "isActive", "sortOrder") VALUES
        ('plan_business', 'Business', 'business', 299900, 2999000, 20, 100, '[]', true, 2);
      INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "billingCycle", "currentPeriodStart", "currentPeriodEnd", "createdAt", "updatedAt") VALUES
        ('sub_b', 't_b', 'plan_business', 'ACTIVE', 'MONTHLY', NOW() - INTERVAL '2 days', NOW() + INTERVAL '28 days', NOW(), NOW());
      INSERT INTO "MarketplaceService" ("id", "name", "category", "description", "implementationStatus", "requiredPlanTier", "isCoreDefault", "sortOrder", "updatedAt") VALUES
        ('svc_top', 'Top Add-on', 'operations', 'Top level', 'OPERATIONAL', 'SCALE', false, 4, NOW());
    `);
    setActor("clk_owner_b", "t_b");
    const business = await (await marketplaceGet.GET(makeReq("/api/marketplace"))).json();
    assert.equal(business.planName, "Business");
    assert.equal(business.planTier, "SCALE");
    assert.equal(business.services.some((x: any) => x.isRestricted), false);
    assert.equal(
      (await marketplaceActivate.POST(makeReq("/api/marketplace/activate", "POST", JSON.stringify({ serviceId: "svc_top" })))).status,
      200
    );
    // An older row renewed later is the plan billing shows, so the add-ons must follow it too
    await adminPool.query(`
      INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "billingCycle", "currentPeriodStart", "currentPeriodEnd", "createdAt", "updatedAt") VALUES
        ('sub_b_growth', 't_b', 'plan_growth', 'ACTIVE', 'MONTHLY', NOW() - INTERVAL '1 day', NOW() + INTERVAL '29 days', NOW() - INTERVAL '40 days', NOW());
    `);
    assert.equal((await (await marketplaceGet.GET(makeReq("/api/marketplace"))).json()).planTier, "GROWTH");
    // A plan that has ended opens nothing
    await adminPool.query(`UPDATE "Subscription" SET "currentPeriodStart" = NOW() - INTERVAL '60 days', "currentPeriodEnd" = NOW() - INTERVAL '30 days' WHERE "tenantId" = 't_b'`);
    assert.equal((await (await marketplaceGet.GET(makeReq("/api/marketplace"))).json()).planTier, "STARTER");
    assertions.count += 6;

    console.log(`PHASE6J_MARKETPLACE_AND_KEYS_PASSED totalAssertions=${assertions.count}`);
  } finally {
    if (adminPool) await adminPool.end().catch(() => {});
    try {
      execFileSync(findPgBin("pg_ctl"), ["-D", dataDir, "stop", "-m", "immediate"], {
        env,
        stdio: "pipe",
      });
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("PHASE6J_MARKETPLACE_AND_KEYS_FAILED:", err);
  process.exit(1);
});
