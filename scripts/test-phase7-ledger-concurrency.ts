/**
 * Phase 7 ledger concurrency proof with TWO INDEPENDENT Prisma clients (separate pg pools,
 * separate connections) and explicit barriers so both transactions reach the critical stock
 * operation while the other is still open.
 *
 *   npx tsx scripts/test-phase7-ledger-concurrency.ts
 *
 * Negative controls (run manually; each must FAIL):
 *   - remove the `stock_rev:` advisory lock in reverseOrderStockConsumption  -> double restore
 *   - remove the `FOR UPDATE` row lock in recordStockMovement               -> oversell
 * Needs a DISPOSABLE localhost PostgreSQL in DATABASE_URL; refuses anything else.
 */
import assert from "assert";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const url = process.env.DATABASE_URL || "";
if (!/^postgres(ql)?:\/\/[^@]*@?(127\.0\.0\.1|localhost)[:/]/i.test(url)) {
  console.error("ABORTED: DATABASE_URL must point to a disposable localhost PostgreSQL.");
  process.exit(2);
}

const newClient = () => new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString: url, max: 2 })) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const { recordStockMovement, reverseOrderStockConsumption, InsufficientStockError } = await import(
    "../src/lib/inventory/stock-ledger"
  );
  const A = newClient(); // "request 1"
  const B = newClient(); // "request 2" - a different pool, so a different connection
  const tag = `p7c_${Date.now().toString(36)}`;
  const tenants: string[] = [];
  let passed = 0;
  const ok = (m: string) => {
    passed += 1;
    console.log(`  ✓ ${m}`);
  };

  // Prove the two clients really use different backend connections.
  const [pidA] = await A.$queryRawUnsafe<{ pid: number }[]>("SELECT pg_backend_pid() AS pid");
  const [pidB] = await B.$queryRawUnsafe<{ pid: number }[]>("SELECT pg_backend_pid() AS pid");
  assert.notStrictEqual(pidA.pid, pidB.pid);
  ok(`independent clients use different PostgreSQL backends (pid ${pidA.pid} vs ${pidB.pid})`);

  async function fixture(s: string, stock: number) {
    const tenant = await A.tenant.create({
      data: { name: `QA-P7C ${s}`, slug: `qa-p7c-${tag}-${s}`, businessType: "CAFE", email: `qa_p7c_${tag}_${s}@restronex-test.in`, phone: "+91 9000000000", onboardingStep: 1, onboardingComplete: false },
    });
    tenants.push(tenant.id);
    const outlet = await A.outlet.create({ data: { tenantId: tenant.id, name: `QA ${s}`, slug: `qa-p7c-o-${tag}-${s}`, address: "x", city: "x", phone: "+91 9000000000" } });
    const item = await A.inventoryItem.create({ data: { tenantId: tenant.id, name: `Rice ${s}`, unit: "kg", currentStock: stock } });
    return { tenant, outlet, item };
  }
  const stockOf = async (id: string) => Number((await A.inventoryItem.findUnique({ where: { id } }))!.currentStock);

  /** Blocked-on-lock detector: is backend `pid` currently waiting for a lock? */
  const waitingOnLock = async (pid: number) => {
    const r = await A.$queryRawUnsafe<{ w: boolean }[]>(
      "SELECT (wait_event_type = 'Lock') AS w FROM pg_stat_activity WHERE pid = $1",
      pid
    );
    return Boolean(r[0]?.w);
  };

  try {
    console.log("=== Phase 7 ledger concurrency (independent clients) ===");

    // ---- 1. Overselling race: stock 5, two concurrent OUT -4 with negative stock forbidden ----
    const O = await fixture("O", 5);
    let releaseA!: () => void;
    const gateA = new Promise<void>((r) => (releaseA = r));
    let pidTxB = 0;
    const tA = A.$transaction(async (tx) => {
      await recordStockMovement(tx, { tenantId: O.tenant.id, outletId: O.outlet.id, inventoryItemId: O.item.id, type: "WASTE", quantity: -4, allowNegativeStock: false });
      await gateA; // hold the row lock, uncommitted
    }, { timeout: 30_000 });
    await sleep(400);
    const tB = B.$transaction(async (tx) => {
      const [p] = await tx.$queryRawUnsafe<{ pid: number }[]>("SELECT pg_backend_pid() AS pid");
      pidTxB = p.pid;
      await recordStockMovement(tx, { tenantId: O.tenant.id, outletId: O.outlet.id, inventoryItemId: O.item.id, type: "WASTE", quantity: -4, allowNegativeStock: false });
    }, { timeout: 30_000, maxWait: 30_000 });
    const tBResult = tB.then(() => "ok", (e) => e);
    await sleep(1200);
    const bWasBlocked = pidTxB ? await waitingOnLock(pidTxB) : false;
    releaseA();
    await tA;
    const bOutcome = await tBResult;
    assert.ok(bWasBlocked, "request 2 must have been waiting on request 1's row lock (true overlap)");
    ok("request 2 was genuinely blocked on request 1's row lock while request 1 was uncommitted");
    assert.ok(bOutcome instanceof InsufficientStockError, `request 2 must be rejected, got ${String(bOutcome)}`);
    assert.strictEqual(await stockOf(O.item.id), 1);
    const outs = await A.stockMovement.findMany({ where: { tenantId: O.tenant.id }, orderBy: { createdAt: "asc" } });
    assert.strictEqual(outs.length, 1);
    assert.strictEqual(outs[0].previousStock, 5);
    assert.strictEqual(outs[0].newStock, 1);
    ok("no oversell: 5 - 4 = 1, second -4 rejected (InsufficientStockError), one ledger row with snapshot 5 -> 1");

    // ---- 2. Double-cancel race: both requests reverse the same order concurrently ----
    const R = await fixture("R", 6);
    await A.stockMovement.create({ data: { tenantId: R.tenant.id, outletId: R.outlet.id, inventoryItemId: R.item.id, type: "SALE_CONSUMPTION", quantity: -4, previousStock: 10, newStock: 6, reference: "Order #ORD-R-1: Dosa ×2" } });
    let releaseR!: () => void;
    const gateR = new Promise<void>((r) => (releaseR = r));
    let pidRevB = 0;
    const rA = A.$transaction(async (tx) => {
      await reverseOrderStockConsumption(tx, { tenantId: R.tenant.id, outletId: R.outlet.id, orderNumber: "ORD-R-1" });
      await gateR;
    }, { timeout: 30_000 });
    await sleep(400);
    const rB = B.$transaction(async (tx) => {
      const [p] = await tx.$queryRawUnsafe<{ pid: number }[]>("SELECT pg_backend_pid() AS pid");
      pidRevB = p.pid;
      await reverseOrderStockConsumption(tx, { tenantId: R.tenant.id, outletId: R.outlet.id, orderNumber: "ORD-R-1" });
    }, { timeout: 30_000, maxWait: 30_000 });
    await sleep(1200);
    const rBlocked = pidRevB ? await waitingOnLock(pidRevB) : false;
    releaseR();
    await Promise.all([rA, rB]);
    assert.ok(rBlocked, "second cancel must have waited for the first (true overlap)");
    ok("second cancel was genuinely blocked while the first cancel was uncommitted");
    assert.strictEqual(await stockOf(R.item.id), 10);
    const rets = await A.stockMovement.findMany({ where: { tenantId: R.tenant.id, type: "RETURN" } });
    assert.strictEqual(rets.length, 1);
    assert.strictEqual(rets[0].previousStock, 6);
    assert.strictEqual(rets[0].newStock, 10);
    ok("no double restore: one RETURN row (6 -> 10) linked to the original movement");

    console.log(`\n${passed} checks passed.`);
  } finally {
    for (const id of tenants) {
      await A.stockMovement.deleteMany({ where: { tenantId: id } }).catch(() => {});
      await A.inventoryItem.deleteMany({ where: { tenantId: id } }).catch(() => {});
      await A.outlet.deleteMany({ where: { tenantId: id } }).catch(() => {});
      await A.tenant.delete({ where: { id } }).catch(() => {});
    }
    await A.$disconnect();
    await B.$disconnect();
  }
}

main().catch((e) => {
  console.error("FAILED:", e?.message || e);
  process.exit(1);
});
