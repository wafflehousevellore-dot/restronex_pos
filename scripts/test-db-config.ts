import assert from "node:assert/strict";

async function main() {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const globalCache = globalThis as unknown as { prisma?: unknown };

  try {
    // 1. Missing DATABASE_URL must not throw at module import time (build safety)
    delete process.env.DATABASE_URL;
    delete globalCache.prisma;
    const dbModule = await import("../src/lib/db");
    assert.ok(dbModule.prisma, "Lazy prisma proxy should be exported without DATABASE_URL");
    assert.equal(dbModule.isPostgresDatabaseUrl(undefined), false);

    // 2. Accessing prisma at runtime without DATABASE_URL must fail loudly (no SQLite fallback)
    assert.throws(
      () => dbModule.getPrisma(),
      /DATABASE_URL must be set to a postgres:\/\/ or postgresql:\/\/ connection string/
    );
    assert.throws(
      () => (dbModule.prisma as unknown as { user: unknown }).user,
      /DATABASE_URL must be set to a postgres:\/\/ or postgresql:\/\/ connection string/
    );

    // 3. Non-PostgreSQL URL (e.g. SQLite file:) must be rejected
    process.env.DATABASE_URL = "file:./dev.db";
    delete globalCache.prisma;
    assert.equal(dbModule.isPostgresDatabaseUrl(process.env.DATABASE_URL), false);
    assert.throws(
      () => dbModule.getPrisma(),
      /DATABASE_URL must be set to a postgres:\/\/ or postgresql:\/\/ connection string/
    );

    // 4. Valid PostgreSQL URL initializes PrismaClient with PrismaPg without error
    process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:5432/testdb";
    delete globalCache.prisma;
    assert.equal(dbModule.isPostgresDatabaseUrl(process.env.DATABASE_URL), true);
    const client = dbModule.getPrisma();
    assert.ok(client, "getPrisma() should return a PrismaClient instance for valid PostgreSQL URL");
    assert.ok((dbModule.prisma as unknown as { user: unknown }).user, "Lazy proxy should expose model delegates");
    await client.$disconnect().catch(() => undefined);
    delete globalCache.prisma;

    console.log("PASS: test-db-config (4/4 assertions)");
  } finally {
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
    delete globalCache.prisma;
  }
}

main().catch((err) => {
  console.error("FAIL: test-db-config", err);
  process.exit(1);
});
