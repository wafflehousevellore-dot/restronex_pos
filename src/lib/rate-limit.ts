/**
 * Distributed rate limiting for authentication and other abuse-sensitive routes.
 *
 * Primary store: PostgreSQL table `security.rate_limit_bucket` (atomic upsert),
 * which is shared by every server instance / serverless invocation. Bucket keys
 * are SHA-256 hashes so raw emails or IP addresses are never stored.
 *
 * Degraded mode: if the table is missing (migration not applied yet) or the DB
 * is unreachable, a bounded in-memory limiter is used so the endpoint keeps
 * working. This fallback is per-instance and must not be relied on in
 * production; see the Phase 56 remediation report for the required migration.
 */

import crypto from "crypto";

export interface RateLimitConfig {
  /** Maximum number of events allowed in the window. */
  limit: number;
  /** Window size in seconds. */
  windowSeconds: number;
  /**
   * Optional override for endpoints (such as signed provider webhooks) that
   * should degrade to bounded in-memory limiting instead of returning 503 if
   * the PostgreSQL bucket table is temporarily unreachable.
   */
  allowMemoryFallbackInProduction?: boolean;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: Date;
  /** True when the shared DB store could not be used. */
  degraded?: boolean;
  /** True when production failed closed because persistent storage was unavailable. */
  serviceUnavailable?: boolean;
}

type MemoryBucket = { count: number; resetAt: number };

const memoryBuckets = new Map<string, MemoryBucket>();
const MEMORY_MAX_BUCKETS = 10_000;

function checkMemoryBucket(
  bucketKey: string,
  config: RateLimitConfig,
  nowMs: number
): RateLimitResult {
  const windowMs = Math.max(1, config.windowSeconds) * 1000;
  let bucket = memoryBuckets.get(bucketKey);

  if (!bucket || bucket.resetAt <= nowMs) {
    bucket = { count: 0, resetAt: nowMs + windowMs };
    memoryBuckets.set(bucketKey, bucket);
  }
  bucket.count += 1;

  if (memoryBuckets.size > MEMORY_MAX_BUCKETS) {
    for (const [key, value] of memoryBuckets) {
      if (value.resetAt <= nowMs) memoryBuckets.delete(key);
    }
    while (memoryBuckets.size > MEMORY_MAX_BUCKETS) {
      const oldest = memoryBuckets.keys().next().value;
      if (!oldest) break;
      memoryBuckets.delete(oldest);
    }
  }

  return {
    allowed: bucket.count <= config.limit,
    limit: config.limit,
    remaining: Math.max(0, config.limit - bucket.count),
    resetAt: new Date(bucket.resetAt),
    degraded: true,
  };
}

/** Deterministic, non-reversible bucket key. */
export function hashRateLimitKey(key: string): string {
  return crypto
    .createHash("sha256")
    .update(`restronex-rate-limit-v1:${key}`)
    .digest("hex");
}

/**
 * Client IP extraction that prefers platform-managed proxy headers (`x-vercel-forwarded-for`,
 * `cf-connecting-ip`) and only reads generic `x-forwarded-for` / `x-real-ip` when
 * running behind an explicitly trusted proxy (`TRUST_PROXY_HEADERS=true` or `VERCEL=1`)
 * or in non-production local environments.
 */
export function getClientIp(req: {
  headers: { get(name: string): string | null };
}): string {
  const vercelIp = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelIp) return vercelIp;

  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;

  const trustGenericProxy =
    process.env.TRUST_PROXY_HEADERS === "true" ||
    process.env.VERCEL === "1" ||
    process.env.NODE_ENV !== "production";

  if (trustGenericProxy) {
    const forwarded = req.headers.get("x-forwarded-for") || "";
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
    const realIp = req.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
  }

  return "unknown";
}

function normalizeIdentity(value: string | null | undefined): string {
  return (value || "").trim().toLowerCase().slice(0, 320);
}

export function authRateLimitKeys(opts: {
  ip: string;
  email?: string | null;
  scope: "signin" | "signup";
}): { ipKey: string; identityKey: string } {
  return {
    ipKey: `${opts.scope}:ip:${opts.ip}`,
    identityKey: `${opts.scope}:id:${normalizeIdentity(opts.email)}`,
  };
}

/**
 * Atomic fixed-window counter.
 *
 * Returns `allowed: false` once the count exceeds the limit. The very first
 * request in a window also starts the window, so bursts are bounded.
 */
export async function checkRateLimit(
  key: string,
  config: RateLimitConfig
): Promise<RateLimitResult> {
  const limit = Math.max(1, Math.trunc(config.limit));
  const windowSeconds = Math.max(1, Math.trunc(config.windowSeconds));
  const bucketKey = hashRateLimitKey(key);
  const nowMs = Date.now();

  try {
    const { prisma } = await import("@/lib/db");
    const rows = await prisma.$queryRaw<Array<{ count: number; resetAt: Date }>>`
      INSERT INTO security.rate_limit_bucket ("bucketKey", "count", "resetAt", "updatedAt")
      VALUES (${bucketKey}, 1, now() + (${windowSeconds} * interval '1 second'), now())
      ON CONFLICT ("bucketKey") DO UPDATE SET
        "count" = CASE
          WHEN security.rate_limit_bucket."resetAt" <= now() THEN 1
          ELSE security.rate_limit_bucket."count" + 1
        END,
        "resetAt" = CASE
          WHEN security.rate_limit_bucket."resetAt" <= now()
            THEN now() + (${windowSeconds} * interval '1 second')
          ELSE security.rate_limit_bucket."resetAt"
        END,
        "updatedAt" = now()
      RETURNING "count", "resetAt"
    `;

    const row = rows[0];
    const count = Number(row?.count ?? 1);
    const resetAt =
      row?.resetAt instanceof Date ? row.resetAt : new Date(nowMs + windowSeconds * 1000);

    return {
      allowed: count <= limit,
      limit,
      remaining: Math.max(0, limit - count),
      resetAt,
    };
  } catch {
    const isProd = process.env.NODE_ENV === "production";
    const allowMemory =
      !isProd ||
      config.allowMemoryFallbackInProduction === true ||
      process.env.RATE_LIMIT_ALLOW_MEMORY_FALLBACK === "true";

    if (!allowMemory) {
      console.error(
        "[security] Persistent rate-limit store unavailable in production; failing closed."
      );
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetAt: new Date(nowMs + 30_000),
        degraded: true,
        serviceUnavailable: true,
      };
    }

    return checkMemoryBucket(bucketKey, { limit, windowSeconds }, nowMs);
  }
}

/** Standard Retry-After seconds until the window resets. */
export function retryAfterSeconds(result: RateLimitResult, nowMs: number = Date.now()): number {
  return Math.max(1, Math.ceil((result.resetAt.getTime() - nowMs) / 1000));
}

/** Builds a standardized 429 or 503 response with Retry-After header. */
export function buildRateLimitErrorResponse(
  result: RateLimitResult,
  message: string
): { status: number; body: { error: string; retryAfter: number }; headers: Record<string, string> } {
  const retry = retryAfterSeconds(result);
  if (result.serviceUnavailable) {
    return {
      status: 503,
      body: { error: "Service temporarily unavailable. Please try again shortly.", retryAfter: retry },
      headers: { "Retry-After": String(retry) },
    };
  }
  return {
    status: 429,
    body: { error: message, retryAfter: retry },
    headers: { "Retry-After": String(retry) },
  };
}

/**
 * Deletes expired rate-limit buckets in bounded batches without touching active windows.
 * Safe for concurrent cron executions via `FOR UPDATE SKIP LOCKED`.
 */
export async function cleanupExpiredRateLimitBuckets(opts?: {
  batchSize?: number;
  graceSeconds?: number;
  throwOnError?: boolean;
}): Promise<{ deleted: number }> {
  const batchSize = Math.min(2_000, Math.max(1, Math.trunc(opts?.batchSize ?? 500)));
  const graceSeconds = Math.max(0, Math.trunc(opts?.graceSeconds ?? 60));

  try {
    const { prisma } = await import("@/lib/db");
    const deleted = await prisma.$executeRaw`
      DELETE FROM security.rate_limit_bucket
      WHERE "bucketKey" IN (
        SELECT "bucketKey"
        FROM security.rate_limit_bucket
        WHERE "resetAt" < now() - (${graceSeconds} * interval '1 second')
        ORDER BY "resetAt" ASC
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      )
    `;
    return { deleted: Number(deleted) || 0 };
  } catch (err) {
    if (opts?.throwOnError) {
      throw err;
    }
    return { deleted: 0 };
  }
}
