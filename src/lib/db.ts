import "dotenv/config";
import { PrismaClient } from "../generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

const SERIALIZED = Symbol.for("restronex.pg.serializedQueries");

/**
 * Queues promise-style queries on one pg connection so each starts after the previous one
 * finished. pg already runs them one at a time (FIFO), but issuing a query while another is
 * queued is deprecated and will throw in pg@9 — it happens when a transaction runs
 * `Promise.all([tx.a(), tx.b()])` (Production logs: "Calling client.query() when the client is
 * already executing a query is deprecated"). Order and results are unchanged.
 * Callback-style and submittable (stream/cursor) calls pass straight through.
 */
export function serializeClientQueries(client: pg.PoolClient | pg.Client): void {
  const c = client as unknown as Record<PropertyKey, unknown> & { query: (...args: unknown[]) => unknown };
  if (c[SERIALIZED]) return;
  const original = c.query.bind(client) as (...args: unknown[]) => unknown;
  let tail: Promise<unknown> = Promise.resolve();
  c.query = (...args: unknown[]) => {
    const first = args[0] as { submit?: unknown } | undefined;
    if (typeof args[args.length - 1] === "function" || (first && typeof first.submit === "function")) {
      return original(...args);
    }
    const run = tail.then(
      () => original(...args),
      () => original(...args)
    );
    tail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };
  c[SERIALIZED] = true;
}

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
  pool.on("connect", serializeClientQueries);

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
