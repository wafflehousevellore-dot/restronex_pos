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

  // Respect Supavisor transaction pooler on port 6543 (?pgbouncer=true) for high-concurrency scaling.
  // Port 5432 enforces a strict 15-client session mode limit in Supavisor (EMAXCONNSESSION).
  const poolMax = isServerless
    ? Number(process.env.PG_POOL_MAX || 1)
    : Number(process.env.PG_POOL_MAX || 10);

  const pool = new pg.Pool({
    connectionString: rawDbUrl,
    max: poolMax,
    idleTimeoutMillis: isServerless ? 1000 : 30000,
    connectionTimeoutMillis: 10000,
  });

  pool.on("error", (err) => {
    console.error("Unexpected error on idle pg client:", err);
  });

  const adapter = new PrismaPg(pool);
  const prismaClient = new PrismaClient({ adapter });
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
