/**
 * Environment-aware Sentry runtime configuration helper (Browser, Node.js, Edge safe).
 * Prevents Staging, Preview, and local development builds from reporting
 * telemetry into the Production Sentry project when NEXT_PUBLIC_SENTRY_DSN is unset.
 */

export const LEGACY_PRODUCTION_SENTRY_DSN =
  "https://92b69a86a216f67d469c4195a0e3fd87@o4512477229350912.ingest.us.sentry.io/4512480792018944";

const PRODUCTION_HOSTNAMES = new Set(["restronexpos.com", "www.restronexpos.com"]);

export type SentryEnvironmentName = "production" | "staging" | "preview" | "development";

export interface SentryRuntimeConfig {
  dsn: string | undefined;
  enabled: boolean;
  environment: SentryEnvironmentName;
}

export interface SentryResolveOptions {
  clientSide?: boolean;
  runtimeHost?: string | null;
}

function extractHostname(rawUrlOrHost: string | null | undefined): string {
  const trimmed = (rawUrlOrHost || "").trim().toLowerCase();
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

function isLocalHostname(host: string): boolean {
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".local")
  );
}

function isStagingOrNonProdHostname(host: string): boolean {
  if (!host) return false;
  if (PRODUCTION_HOSTNAMES.has(host)) return false;
  if (isLocalHostname(host)) return false;
  return (
    host.includes("staging") ||
    host.endsWith(".vercel.app") ||
    !PRODUCTION_HOSTNAMES.has(host)
  );
}

export function resolveSentryRuntimeConfig(
  options: SentryResolveOptions = {}
): SentryRuntimeConfig {
  const nodeEnv = (process.env.NODE_ENV || "development").trim().toLowerCase();
  const appEnv = (process.env.NEXT_PUBLIC_APP_ENV || "").trim().toLowerCase();
  const isStagingFlag = process.env.RESTRONEX_STAGING === "true" || appEnv === "staging";
  const vercelEnv = (
    process.env.VERCEL_ENV ||
    process.env.NEXT_PUBLIC_VERCEL_ENV ||
    ""
  )
    .trim()
    .toLowerCase();

  const knownHosts = [
    extractHostname(options.runtimeHost),
    extractHostname(process.env.NEXT_PUBLIC_APP_URL),
    extractHostname(process.env.VERCEL_URL || process.env.NEXT_PUBLIC_VERCEL_URL),
    extractHostname(options.clientSide ? "" : process.env.VERCEL_PROJECT_PRODUCTION_URL),
  ].filter(Boolean);

  let environment: SentryEnvironmentName;
  if (isStagingFlag || knownHosts.some(isStagingOrNonProdHostname)) {
    environment = vercelEnv === "preview" && !isStagingFlag ? "preview" : "staging";
  } else if (vercelEnv === "preview") {
    environment = "preview";
  } else if (nodeEnv !== "production" || knownHosts.some(isLocalHostname)) {
    environment = "development";
  } else {
    environment = "production";
  }

  const rawExplicitDsn = (
    process.env.NEXT_PUBLIC_SENTRY_DSN ||
    (options.clientSide ? "" : process.env.SENTRY_DSN || "")
  ).trim();

  const disabledToken = rawExplicitDsn.toLowerCase();
  if (
    process.env.NEXT_PUBLIC_SENTRY_ENABLED === "false" ||
    disabledToken === "disabled" ||
    disabledToken === "off"
  ) {
    return {
      dsn: undefined,
      enabled: false,
      environment,
    };
  }

  if (
    rawExplicitDsn.startsWith("https://") ||
    rawExplicitDsn.startsWith("http://")
  ) {
    return {
      dsn: rawExplicitDsn,
      enabled: true,
      environment,
    };
  }

  // Only allow the legacy Production DSN fallback on verified Production hosts.
  if (environment === "production" && nodeEnv === "production") {
    return {
      dsn: LEGACY_PRODUCTION_SENTRY_DSN,
      enabled: true,
      environment,
    };
  }

  return {
    dsn: undefined,
    enabled: false,
    environment,
  };
}
