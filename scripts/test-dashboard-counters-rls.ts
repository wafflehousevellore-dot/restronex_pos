/**
 * getDashboardCounters must return exactly what the individual Prisma counts it replaced returned,
 * under RLS as the NOBYPASSRLS app role, with a non-UTC database time zone.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const PORT = 55474;
const ROOT = path.resolve(__dirname, "..");
const bin = (tool: string, args: string[]) => execFileSync(`/opt/homebrew/bin/${tool}`, args, { stdio: "pipe" });

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rnx-dash-"));
  const data = path.join(tmp, "pgdata");
  let admin: pg.Pool | null = null;
  let app: pg.Pool | null = null;
  try {
    bin("initdb", ["-D", data, "-U", "postgres", "-A", "trust", "--encoding=UTF8"]);
    bin("pg_ctl", ["-D", data, "-l", path.join(tmp, "pg.log"), "-o", `-p ${PORT} -k ${tmp} -h 127.0.0.1`, "-w", "start"]);
    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/postgres`;
    process.env.DATABASE_URL = adminUrl;
    process.env.DIRECT_URL = adminUrl;
    admin = new pg.Pool({ connectionString: adminUrl, max: 2 });
    await admin.query(
      execFileSync(path.join(ROOT, "node_modules/.bin/prisma"), ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"], { cwd: ROOT, encoding: "utf8", maxBuffer: 2e7 })
    );
    await admin.query(`CREATE ROLE app_login LOGIN PASSWORD 'testpass' NOBYPASSRLS; ALTER ROLE app_login SET timezone = 'Asia/Kolkata';`);
    await admin.query(fs.readFileSync(path.join(ROOT, "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"), "utf8"));
    await admin.query(`GRANT restronex_app TO app_login;`);
    await admin.query(`
      INSERT INTO "User" (id, email, name, "updatedAt") VALUES ('ua','a@t.test','A',NOW()), ('ub','b@t.test','B',NOW());
      INSERT INTO "Tenant" (id, name, slug, "businessType", email, phone, status, "updatedAt") VALUES
        ('ta','A','a','R','a@t.test','1','ACTIVE',NOW()), ('tb','B','b','R','b@t.test','2','ACTIVE',NOW());
      INSERT INTO "Membership" (id, "userId", "tenantId", role, status) VALUES ('ma','ua','ta','OWNER','ACTIVE'), ('mb','ub','tb','OWNER','ACTIVE');
      INSERT INTO "Outlet" (id, "tenantId", name, slug, address, city, phone, status, "updatedAt") VALUES
        ('a1','ta','A1','a1','x','x','1','ACTIVE',NOW()), ('a2','ta','A2','a2','x','x','1','ACTIVE',NOW()), ('b1','tb','B1','b1','x','x','1','ACTIVE',NOW());
    `);

    await admin.query(`
      INSERT INTO "Table" (id, "tenantId", "outletId", number, status) VALUES
        ('t1','ta','a1','1','OCCUPIED'), ('t2','ta','a1','2','AVAILABLE'), ('t3','ta','a2','1','BILLING'), ('t4','tb','b1','1','OCCUPIED');
    `);

    const adminPrisma = new PrismaClient({ adapter: new PrismaPg(admin) });
    const now = Date.UTC(2026, 11, 22, 9, 0, 0);
    const hour = 3_600_000;
    const statuses = ["OPEN", "PENDING", "PREPARING", "READY", "COMPLETED", "CANCELLED"];
    let n = 0;
    for (const [tenantId, outletId] of [["ta", "a1"], ["ta", "a2"], ["tb", "b1"]]) {
      // One order every 2 h over three days, in every status, plus exact period boundaries.
      for (const hoursAgo of [...Array.from({ length: 36 }, (_, i) => i * 2), 24, 48]) {
        const createdAt = new Date(now - hoursAgo * hour);
        const id = `o${++n}`;
        await adminPrisma.order.create({
          data: { id, tenantId, outletId, orderNumber: id, type: "DINE_IN", status: statuses[n % statuses.length], subtotalPaise: 100 * n, totalPaise: 100 * n + 7, createdAt } as never,
        });
        await adminPrisma.kitchenTicket.create({
          data: { id: `k${n}`, tenantId, outletId, orderId: id, status: ["NEW", "PREPARING", "RECEIVED", "SERVED"][n % 4], createdAt: new Date(now - (n % 40) * 60_000) } as never,
        });
      }
    }

    app = new pg.Pool({ connectionString: `postgresql://app_login:testpass@127.0.0.1:${PORT}/postgres`, max: 1 });
    const client = new PrismaClient({ adapter: new PrismaPg(app) });
    const { withRlsTransaction } = await import("../src/lib/rls-context");
    const { getDashboardCounters } = await import("../src/lib/dashboard-counters");
    const range = {
      periodStart: new Date(now - 24 * hour),
      periodEnd: new Date(now),
      priorStart: new Date(now - 48 * hour),
      priorEnd: new Date(now - 24 * hour),
      urgentCutoff: new Date(now - 15 * 60_000),
    };

    for (const outletId of [null, "a1", "a2"]) {
      await withRlsTransaction({ userId: "ua", tenantId: "ta", accessMode: "tenant_member" }, async (tx) => {
        const base = { tenantId: "ta", ...(outletId ? { outletId } : {}) };
        const kds = { ...base, status: { in: ["NEW", "PREPARING", "RECEIVED"] } };
        const prior = await tx.order.aggregate({
          where: { ...base, status: { not: "CANCELLED" }, createdAt: { gte: range.priorStart, lte: range.priorEnd } },
          _sum: { totalPaise: true },
          _count: true,
        });
        const expected = {
          priorRevenuePaise: prior._sum.totalPaise ?? 0,
          priorOrders: prior._count,
          openOrders: await tx.order.count({ where: { ...base, status: { in: ["OPEN", "PENDING"] } } }),
          preparingOrders: await tx.order.count({ where: { ...base, status: "PREPARING" } }),
          readyOrders: await tx.order.count({ where: { ...base, status: "READY" } }),
          cancelledOrders: await tx.order.count({
            where: { ...base, status: "CANCELLED", createdAt: { gte: range.periodStart, lte: range.periodEnd } },
          }),
          activeKdsTickets: await tx.kitchenTicket.count({ where: kds }),
          urgentKdsTickets: await tx.kitchenTicket.count({ where: { ...kds, createdAt: { lte: range.urgentCutoff } } }),
          occupiedTables: await tx.table.count({ where: { ...base, status: { in: ["OCCUPIED", "BILLING", "BILLED"] } } }),
          totalTables: await tx.table.count({ where: base }),
        };
        assert.ok(Object.values(expected).every((v) => v > 0), `fixture covers every counter: ${JSON.stringify(expected)}`);
        assert.deepEqual(await getDashboardCounters(tx, { tenantId: "ta", outletId, ...range }), expected);
      }, { client });
      console.log(`PASS counters equal the individual queries (outlet: ${outletId ?? "all"})`);
    }

    const crossTenant = await withRlsTransaction({ userId: "ub", tenantId: "tb", accessMode: "tenant_member" }, (tx) =>
      getDashboardCounters(tx, { tenantId: "ta", outletId: null, ...range }), { client });
    assert.ok(Object.values(crossTenant).every((v) => v === 0), "another tenant's totals must be invisible under RLS");
    console.log("PASS another tenant's totals are invisible under RLS");
    await client.$disconnect();
    await adminPrisma.$disconnect();
  } finally {
    await app?.end().catch(() => {});
    await admin?.end().catch(() => {});
    try { bin("pg_ctl", ["-D", data, "stop", "-m", "immediate"]); } catch { /* never started */ }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
