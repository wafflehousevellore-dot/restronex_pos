import "dotenv/config";
import { PrismaClient } from "../generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export function isPostgresDatabaseUrl(url: string | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  return trimmed.startsWith("postgres://") || trimmed.startsWith("postgresql://");
}

/**
 * Lazily initializes and caches the PostgreSQL-backed PrismaClient.
 * Fails explicitly if DATABASE_URL is missing or non-PostgreSQL instead of
 * falling back to an incompatible SQLite adapter.
 */
export function getPrisma(): PrismaClient {
  if (globalForPrisma.prisma) return globalForPrisma.prisma;

  const rawDbUrl = process.env.DATABASE_URL?.trim();
  if (!isPostgresDatabaseUrl(rawDbUrl)) {
    throw new Error(
      "DATABASE_URL must be set to a postgres:// or postgresql:// connection string."
    );
  }

  const isServerless = !!(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  const usesPgBouncer =
    rawDbUrl.includes("pgbouncer=true") || /:6543(\/|\?|$)/.test(rawDbUrl);

  // Respect Supavisor transaction pooler on port 6543 (?pgbouncer=true) for concurrent serverless requests,
  // avoiding single-socket P2028 starvation across overlapping webhook/checkout calls;
  // port 5432 stays capped at 1 client per isolate due to Supavisor's 15-client session limit (EMAXCONNSESSION).
  const defaultServerlessMax = usesPgBouncer ? 5 : 1;
  const parsedPoolMax = Number(process.env.PG_POOL_MAX || defaultServerlessMax);
  const poolMax = Number.isFinite(parsedPoolMax) && parsedPoolMax > 0 ? parsedPoolMax : defaultServerlessMax;

  const pool = new pg.Pool({
    connectionString: rawDbUrl,
    max: poolMax,
    // Keep TCP/TLS socket warm across Clerk/Razorpay HTTPS hops (~1-3s) so cross-region SSL+SCRAM doesn't churn every 1s.
    idleTimeoutMillis: isServerless ? 15000 : 30000,
    connectionTimeoutMillis: 15000,
  });

  pool.on("error", (err) => {
    console.error("Unexpected error on idle pg client:", err);
  });

  const adapter = new PrismaPg(pool);
  const prismaClient = new PrismaClient({
    adapter,
    transactionOptions: {
      maxWait: 10_000,
      timeout: 20_000,
    },
  });
  globalForPrisma.prisma = prismaClient;
  return prismaClient;
}

/**
 * Lazy proxy so Next.js build-time module evaluation does not require a live
 * DATABASE_URL while runtime property access enforces PostgreSQL configuration.
 */
export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  new Proxy({} as PrismaClient, {
    get(_target, prop) {
      const client = getPrisma();
      const value = Reflect.get(client, prop, client);
      return typeof value === "function" ? value.bind(client) : value;
    },
  });

export default prisma;
