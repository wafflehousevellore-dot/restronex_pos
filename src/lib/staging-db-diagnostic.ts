import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import pg from "pg";
import { prisma } from "@/lib/db";
import { withRlsTransaction } from "@/lib/rls-context";
import type { PrismaClient } from "@/generated/prisma/client";

/**
 * TEMPORARY STAGING-ONLY DATABASE AUTHENTICATION DIAGNOSTIC (PHASE 6E)
 *
 * Security invariants:
 *   1. Strictly Staging-only (`NEXT_PUBLIC_APP_ENV === "staging"`, never Preview, never Production).
 *   2. Fail-closed target ref checks: aborts immediately if the forbidden Production Supabase ref appears.
 *   3. Returns ONLY safe booleans, role/privilege flags, and sanitized SQLSTATE/errno codes.
 *      Never logs or returns raw URLs, hostnames, passwords, usernames, or business data.
 *   4. Executes ONLY read-only transactions (`SET TRANSACTION READ ONLY` / `BEGIN READ ONLY`).
 *
 * Remove before promoting candidate to Production (`www.restronexpos.com`).
 */

const FORBIDDEN_PROD_SUPABASE_REF = "lyazkknncizzhqzamqmd";
const EXPECTED_STAGING_SUPABASE_REF = "qzfqkhceqzebbzigsxbw";
const EXPECTED_STAGING_ORIGIN = "https://restronex-staging.vercel.app";
const FORBIDDEN_PROD_HOSTS = new Set(["restronexpos.com", "www.restronexpos.com"]);
const MIN_BEARER_SECRET_LENGTH = 16;
const CONNECT_TIMEOUT_MS = 8000;

export type DiagnosticAuthMethod =
  | "bearer_diagnostic_token"
  | "bearer_cron_secret"
  | "platform_owner";

export interface ConnectionMetadataReport {
  configured: boolean;
  validPostgresUrl: boolean;
  port: number | null;
  expectedPortMatch: boolean;
  hasPgBouncerTrue?: boolean;
  sslMode: string;
  hasUselibpqcompat: boolean;
  hostIsSupabasePooler: boolean;
  usernameIsAppLogin: boolean;
  stagingRefMatch: boolean;
  prodRefDetected: boolean;
}

export interface SqlAuthVerificationResult {
  ok: boolean;
  readOnlyVerified: boolean;
  database: string | null;
  currentUser: string | null;
  isRestronexAppLogin: boolean;
  rolCanLogin: boolean;
  rolBypassRls: boolean;
  rolSuper: boolean;
  isSuperuserSetting: boolean | null;
  memberOfRestronexApp: boolean;
  rlsFailClosedTenantZero: boolean;
  withRlsSignupFlowOk?: boolean;
  errorCode: string | null;
}

export interface StagingDbDiagnosticReport {
  ok: boolean;
  temporary: true;
  environment: "staging";
  verifiedAt: string;
  authMethod: DiagnosticAuthMethod;
  pooler: {
    metadata: ConnectionMetadataReport;
    verification: SqlAuthVerificationResult;
  };
  direct: {
    metadata: ConnectionMetadataReport;
    verification: SqlAuthVerificationResult;
  };
}

function normalizeHost(raw: string | null | undefined): string {
  const trimmed = (raw || "").trim().toLowerCase();
  if (!trimmed) return "";
  if (trimmed.includes("://")) {
    try {
      return new URL(trimmed).hostname.toLowerCase();
    } catch {
      return "";
    }
  }
  return trimmed.split("/")[0]?.split(":")[0] || "";
}

function isProductionHost(host: string): boolean {
  return Boolean(host) && (FORBIDDEN_PROD_HOSTS.has(host) || host.endsWith(".restronexpos.com"));
}

/**
 * Enforces strict Staging-only runtime lock before authentication or DB access.
 */
export function isStagingDbDiagnosticAllowed(req?: Pick<NextRequest, "headers" | "nextUrl">): boolean {
  if ((process.env.NEXT_PUBLIC_APP_ENV || "").trim().toLowerCase() !== "staging") {
    return false;
  }

  const vercelEnv = (process.env.VERCEL_ENV || "").trim().toLowerCase();
  if (vercelEnv === "preview") {
    return false;
  }

  const prodUrlHost = normalizeHost(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "").trim();
  const appUrlHost = normalizeHost(appUrl);
  const reqHost = normalizeHost(
    req?.headers.get("x-forwarded-host") ||
      req?.headers.get("host") ||
      req?.nextUrl?.hostname
  );

  if (isProductionHost(prodUrlHost) || isProductionHost(appUrlHost) || isProductionHost(reqHost)) {
    return false;
  }

  if (process.env.VERCEL === "1") {
    if (appUrl.replace(/\/$/, "").toLowerCase() !== EXPECTED_STAGING_ORIGIN) {
      return false;
    }
    if (prodUrlHost && prodUrlHost !== "restronex-staging.vercel.app") {
      return false;
    }
  }

  return true;
}

/**
 * Constant-time SHA-256 digest comparison for bearer automation secrets.
 */
export function matchesBearerSecret(
  authHeader: string | null,
  expectedSecret: string | undefined
): boolean {
  if (!expectedSecret || !authHeader) return false;
  const trimmedExpected = expectedSecret.trim();
  if (trimmedExpected.length < MIN_BEARER_SECRET_LENGTH) return false;

  const prefix = "Bearer ";
  if (!authHeader.startsWith(prefix)) return false;
  const providedToken = authHeader.slice(prefix.length).trim();
  if (!providedToken) return false;

  const expectedDigest = crypto.createHash("sha256").update(trimmedExpected, "utf8").digest();
  const providedDigest = crypto.createHash("sha256").update(providedToken, "utf8").digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

/**
 * Parses URL structure in-memory into safe booleans without leaking credentials or host strings.
 */
export function inspectConnectionMetadata(
  rawUrl: string | undefined,
  expectedPort: 6543 | 5432
): ConnectionMetadataReport {
  const value = (rawUrl || "").trim();
  if (!value) {
    return {
      configured: false,
      validPostgresUrl: false,
      port: null,
      expectedPortMatch: false,
      ...(expectedPort === 6543 ? { hasPgBouncerTrue: false } : {}),
      sslMode: "unset",
      hasUselibpqcompat: false,
      hostIsSupabasePooler: false,
      usernameIsAppLogin: false,
      stagingRefMatch: false,
      prodRefDetected: false,
    };
  }

  const prodRefDetected = value.includes(FORBIDDEN_PROD_SUPABASE_REF);
  const stagingRefMatch = value.includes(EXPECTED_STAGING_SUPABASE_REF);

  try {
    const parsed = new URL(value);
    const validPostgresUrl =
      parsed.protocol === "postgres:" || parsed.protocol === "postgresql:";
    const portNum = parsed.port ? Number(parsed.port) : 5432;
    const port = Number.isInteger(portNum) ? portNum : null;
    const sslMode = parsed.searchParams.get("sslmode") || "unset";

    return {
      configured: true,
      validPostgresUrl,
      port,
      expectedPortMatch: port === expectedPort,
      ...(expectedPort === 6543
        ? { hasPgBouncerTrue: parsed.searchParams.get("pgbouncer") === "true" }
        : {}),
      sslMode,
      hasUselibpqcompat: parsed.searchParams.get("uselibpqcompat") === "true",
      hostIsSupabasePooler: parsed.hostname.toLowerCase().endsWith(".pooler.supabase.com"),
      usernameIsAppLogin: parsed.username.startsWith("restronex_app_login"),
      stagingRefMatch,
      prodRefDetected,
    };
  } catch {
    return {
      configured: true,
      validPostgresUrl: false,
      port: null,
      expectedPortMatch: false,
      ...(expectedPort === 6543 ? { hasPgBouncerTrue: false } : {}),
      sslMode: "unset",
      hasUselibpqcompat: false,
      hostIsSupabasePooler: false,
      usernameIsAppLogin: false,
      stagingRefMatch,
      prodRefDetected,
    };
  }
}

function sanitizePgErrorCode(err: unknown): string {
  if (!err || typeof err !== "object") return "UNKNOWN_ERROR";
  const record = err as { code?: unknown; cause?: { code?: unknown }; name?: unknown };
  if (typeof record.code === "string" && /^[A-Z0-9_]{2,40}$/i.test(record.code)) {
    return record.code;
  }
  if (record.cause && typeof record.cause.code === "string" && /^[A-Z0-9_]{2,40}$/i.test(record.cause.code)) {
    return record.cause.code;
  }
  const msg = String((err as { message?: unknown }).message || "");
  if (msg.includes("self-signed certificate") || msg.includes("SELF_SIGNED_CERT_IN_CHAIN")) {
    return "SELF_SIGNED_CERT_IN_CHAIN";
  }
  if (/password authentication failed/i.test(msg)) return "28P01";
  if (/timeout/i.test(msg)) return "CONNECT_TIMEOUT";
  if (/ENOTFOUND/i.test(msg)) return "ENOTFOUND";
  if (/ECONNREFUSED/i.test(msg)) return "ECONNREFUSED";
  return typeof record.name === "string" && record.name ? record.name : "DB_CONNECTION_ERROR";
}

function emptyFailureResult(errorCode: string): SqlAuthVerificationResult {
  return {
    ok: false,
    readOnlyVerified: false,
    database: null,
    currentUser: null,
    isRestronexAppLogin: false,
    rolCanLogin: false,
    rolBypassRls: false,
    rolSuper: false,
    isSuperuserSetting: null,
    memberOfRestronexApp: false,
    rlsFailClosedTenantZero: false,
    errorCode,
  };
}

const ROLE_IDENTITY_SQL = `
  SELECT
    current_database()::text AS db_name,
    current_user::text AS db_user,
    pg_catalog.current_setting('is_superuser', true)::text AS is_superuser_setting,
    pg_catalog.current_setting('transaction_read_only', true)::text AS tx_read_only,
    r.rolcanlogin AS rol_can_login,
    r.rolbypassrls AS rol_bypass_rls,
    r.rolsuper AS rol_super,
    pg_has_role(current_user, 'restronex_app', 'USAGE') AS member_of_restronex_app
  FROM pg_catalog.pg_roles r
  WHERE r.rolname = current_user
`;

type RoleIdentityRow = {
  db_name: string;
  db_user: string;
  is_superuser_setting: string;
  tx_read_only: string;
  rol_can_login: boolean;
  rol_bypass_rls: boolean;
  rol_super: boolean;
  member_of_restronex_app: boolean;
};

function evaluateRoleIdentityRow(
  row: RoleIdentityRow | undefined,
  visibleTenants: number,
  withRlsSignupFlowOk?: boolean
): SqlAuthVerificationResult {
  if (!row) {
    return emptyFailureResult("EMPTY_ROLE_IDENTITY");
  }
  const readOnlyVerified = row.tx_read_only === "on";
  const isSuperuserSetting = row.is_superuser_setting === "on";
  const isRestronexAppLogin = row.db_user === "restronex_app_login";
  const rlsFailClosedTenantZero = visibleTenants === 0;
  const ok =
    row.db_name === "postgres" &&
    isRestronexAppLogin &&
    readOnlyVerified &&
    row.rol_can_login === true &&
    row.rol_bypass_rls === false &&
    row.rol_super === false &&
    !isSuperuserSetting &&
    row.member_of_restronex_app === true &&
    rlsFailClosedTenantZero &&
    withRlsSignupFlowOk !== false;

  return {
    ok,
    readOnlyVerified,
    database: row.db_name,
    currentUser: row.db_user,
    isRestronexAppLogin,
    rolCanLogin: Boolean(row.rol_can_login),
    rolBypassRls: Boolean(row.rol_bypass_rls),
    rolSuper: Boolean(row.rol_super),
    isSuperuserSetting,
    memberOfRestronexApp: Boolean(row.member_of_restronex_app),
    rlsFailClosedTenantZero,
    ...(withRlsSignupFlowOk !== undefined ? { withRlsSignupFlowOk } : {}),
    errorCode: ok ? null : "ROLE_OR_RLS_ASSERTION_FAILED",
  };
}

async function verifyPoolerViaAppPrisma(
  meta: ConnectionMetadataReport,
  prismaClient: PrismaClient
): Promise<SqlAuthVerificationResult> {
  if (meta.prodRefDetected) {
    return emptyFailureResult("FORBIDDEN_PRODUCTION_REF");
  }
  if (!meta.configured || !meta.validPostgresUrl) {
    return emptyFailureResult("MISSING_OR_INVALID_DATABASE_URL");
  }

  try {
    const txRes = await prismaClient.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      const rows = await tx.$queryRawUnsafe<RoleIdentityRow[]>(ROLE_IDENTITY_SQL);
      const countRows = await tx.$queryRawUnsafe<Array<{ cnt: number }>>(
        `SELECT count(*)::int AS cnt FROM public."Tenant"`
      );
      return {
        identity: rows[0],
        visibleTenants: Number(countRows[0]?.cnt ?? -1),
      };
    });

    // Also exercise the application's withRlsTransaction(signup_flow) path (no writes)
    let signupFlowOk = false;
    try {
      await withRlsTransaction(
        { accessMode: "signup_flow" },
        async (tx) => {
          await tx.$queryRaw`SELECT 1`;
        },
        { client: prismaClient }
      );
      signupFlowOk = true;
    } catch {
      signupFlowOk = false;
    }

    return evaluateRoleIdentityRow(txRes.identity, txRes.visibleTenants, signupFlowOk);
  } catch (err) {
    return emptyFailureResult(sanitizePgErrorCode(err));
  }
}

async function verifyDirectViaSingleClient(
  rawDirectUrl: string | undefined,
  meta: ConnectionMetadataReport
): Promise<SqlAuthVerificationResult> {
  if (meta.prodRefDetected) {
    return emptyFailureResult("FORBIDDEN_PRODUCTION_REF");
  }
  if (!meta.configured || !meta.validPostgresUrl || !rawDirectUrl) {
    return emptyFailureResult("MISSING_OR_INVALID_DIRECT_URL");
  }

  const client = new pg.Client({
    connectionString: rawDirectUrl.trim(),
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });

  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    const roleRes = await client.query<RoleIdentityRow>(ROLE_IDENTITY_SQL);
    const tenantRes = await client.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public."Tenant"`
    );
    await client.query("ROLLBACK");
    return evaluateRoleIdentityRow(
      roleRes.rows[0],
      Number(tenantRes.rows[0]?.cnt ?? -1)
    );
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback errors on aborted/closed connections
    }
    return emptyFailureResult(sanitizePgErrorCode(err));
  } finally {
    await client.end().catch(() => {});
  }
}

export async function runStagingDbDiagnostic(opts: {
  authMethod: DiagnosticAuthMethod;
  prismaClient?: PrismaClient;
}): Promise<StagingDbDiagnosticReport> {
  const databaseUrl = process.env.DATABASE_URL;
  const directUrl = process.env.DIRECT_URL;

  const poolerMeta = inspectConnectionMetadata(databaseUrl, 6543);
  const directMeta = inspectConnectionMetadata(directUrl, 5432);

  const poolerVerification = await verifyPoolerViaAppPrisma(
    poolerMeta,
    opts.prismaClient ?? prisma
  );
  const directVerification = await verifyDirectViaSingleClient(directUrl, directMeta);

  const ok =
    !poolerMeta.prodRefDetected &&
    !directMeta.prodRefDetected &&
    poolerVerification.ok &&
    directVerification.ok;

  return {
    ok,
    temporary: true,
    environment: "staging",
    verifiedAt: new Date().toISOString(),
    authMethod: opts.authMethod,
    pooler: {
      metadata: poolerMeta,
      verification: poolerVerification,
    },
    direct: {
      metadata: directMeta,
      verification: directVerification,
    },
  };
}
