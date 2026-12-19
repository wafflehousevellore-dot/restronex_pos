/**
 * Phase 7: idempotent, exact stock reversal on order cancellation, plus ledger rules.
 * Needs a DISPOSABLE local PostgreSQL (DATABASE_URL on 127.0.0.1 / localhost). Refuses anything else.
 *
 *   npx tsx scripts/test-phase7-stock-reversal.ts
 */
import assert from "assert";

const url = process.env.DATABASE_URL || "";
if (!/^postgres(ql)?:\/\/[^@]*@?(127\.0\.0\.1|localhost)[:/]/i.test(url)) {
  console.error("ABORTED: DATABASE_URL must point to a disposable localhost PostgreSQL.");
  process.exit(2);
}

async function main() {
  const { prisma } = await import("../src/lib/db");
  const { recordStockMovement, reverseOrderStockConsumption, InsufficientStockError } = await import(
    "../src/lib/inventory/stock-ledger"
  );
  const tag = `p7_${Date.now().toString(36)}`;
  const tenants: string[] = [];
  let passed = 0;
  const ok = (m: string) => {
    passed += 1;
    console.log(`  ✓ ${m}`);
  };

  async function fixture(suffix: string) {
    const tenant = await prisma.tenant.create({
      data: {
        name: `QA-P7 ${suffix}`,
        slug: `qa-p7-${tag}-${suffix}`,
        businessType: "CAFE",
        email: `qa_p7_${tag}_${suffix}@restronex-test.in`,
        phone: "+91 9000000000",
        onboardingStep: 1,
        onboardingComplete: false,
      },
    });
    tenants.push(tenant.id);
    const outlet = await prisma.outlet.create({
      data: { tenantId: tenant.id, name: `QA Outlet ${suffix}`, slug: `qa-o-${tag}-${suffix}`, address: "x", city: "x", phone: "+91 9000000000" },
    });
    const item = await prisma.inventoryItem.create({
      data: { tenantId: tenant.id, name: `Flour ${suffix}`, unit: "kg", currentStock: 10 },
    });
    return { tenant, outlet, item };
  }

  const stockOf = async (id: string) => Number((await prisma.inventoryItem.findUnique({ where: { id } }))!.currentStock);
  const returns = (tenantId: string, ref: string) =>
    prisma.stockMovement.findMany({ where: { tenantId, type: "RETURN", reference: ref } });

  try {
    console.log("=== Phase 7 stock reversal / ledger checks (disposable PG) ===");
    const A = await fixture("A");
    const B = await fixture("B");

    // Simulate what POST /api/orders writes: decrement + SALE_CONSUMPTION, same order number in BOTH tenants.
    for (const f of [A, B]) {
      await prisma.inventoryItem.update({ where: { id: f.item.id }, data: { currentStock: 5 } });
      await prisma.stockMovement.create({
        data: { tenantId: f.tenant.id, outletId: f.outlet.id, inventoryItemId: f.item.id, type: "SALE_CONSUMPTION", quantity: -5, reference: "Order #1001: Dosa ×2" },
      });
    }

    await prisma.$transaction((tx) => reverseOrderStockConsumption(tx, { tenantId: A.tenant.id, outletId: A.outlet.id, orderNumber: "1001" }));
    assert.strictEqual(await stockOf(A.item.id), 10);
    assert.strictEqual((await returns(A.tenant.id, "CANCELLED-1001")).length, 1);
    ok("cancel restores exactly what the order consumed (5 -> 10) and records a RETURN");

    await prisma.$transaction((tx) => reverseOrderStockConsumption(tx, { tenantId: A.tenant.id, outletId: A.outlet.id, orderNumber: "1001" }));
    await prisma.$transaction((tx) => reverseOrderStockConsumption(tx, { tenantId: A.tenant.id, outletId: A.outlet.id, orderNumber: "1001" }));
    assert.strictEqual(await stockOf(A.item.id), 10);
    assert.strictEqual((await returns(A.tenant.id, "CANCELLED-1001")).length, 1);
    ok("re-cancel (OWNER reopen + cancel) is idempotent: no double restore, no extra movement");

    assert.strictEqual(await stockOf(B.item.id), 5);
    assert.strictEqual((await returns(B.tenant.id, "CANCELLED-1001")).length, 0);
    ok("tenant isolation: same order number in another tenant is untouched");

    // Partial: 5 consumed, 2 already returned -> restore only 3.
    const C = await fixture("C");
    await prisma.inventoryItem.update({ where: { id: C.item.id }, data: { currentStock: 7 } });
    await prisma.stockMovement.createMany({
      data: [
        { tenantId: C.tenant.id, outletId: C.outlet.id, inventoryItemId: C.item.id, type: "SALE_CONSUMPTION", quantity: -5, reference: "Order #2002: Idli ×5" },
        { tenantId: C.tenant.id, outletId: C.outlet.id, inventoryItemId: C.item.id, type: "RETURN", quantity: 2, reference: "CANCELLED-2002" },
      ],
    });
    await prisma.$transaction((tx) => reverseOrderStockConsumption(tx, { tenantId: C.tenant.id, outletId: C.outlet.id, orderNumber: "2002" }));
    assert.strictEqual(await stockOf(C.item.id), 10);
    ok("only the not-yet-returned remainder is restored (7 + 3 = 10)");

    // Order #200 must not match #2002's movements (prefix includes the colon).
    const D = await fixture("D");
    await prisma.stockMovement.create({
      data: { tenantId: D.tenant.id, outletId: D.outlet.id, inventoryItemId: D.item.id, type: "SALE_CONSUMPTION", quantity: -5, reference: "Order #2002: Idli ×5" },
    });
    const r = await prisma.$transaction((tx) => reverseOrderStockConsumption(tx, { tenantId: D.tenant.id, outletId: D.outlet.id, orderNumber: "200" }));
    assert.strictEqual(r.restoredItems, 0);
    assert.strictEqual(await stockOf(D.item.id), 10);
    ok("order number matching is exact (#200 does not reverse #2002)");

    // Order with no consumption -> no-op.
    const none = await prisma.$transaction((tx) => reverseOrderStockConsumption(tx, { tenantId: A.tenant.id, outletId: A.outlet.id, orderNumber: "9999" }));
    assert.strictEqual(none.restoredItems, 0);
    ok("order that consumed nothing restores nothing");

    // Rollback: failure after the reversal leaves stock unchanged.
    const E = await fixture("E");
    await prisma.inventoryItem.update({ where: { id: E.item.id }, data: { currentStock: 5 } });
    await prisma.stockMovement.create({
      data: { tenantId: E.tenant.id, outletId: E.outlet.id, inventoryItemId: E.item.id, type: "SALE_CONSUMPTION", quantity: -5, reference: "Order #3003: Poori ×1" },
    });
    await assert.rejects(
      prisma.$transaction(async (tx) => {
        await reverseOrderStockConsumption(tx, { tenantId: E.tenant.id, outletId: E.outlet.id, orderNumber: "3003" });
        throw new Error("simulated failure after reversal");
      })
    );
    assert.strictEqual(await stockOf(E.item.id), 5);
    assert.strictEqual((await returns(E.tenant.id, "CANCELLED-3003")).length, 0);
    ok("transaction rollback: failed cancel leaves stock and ledger unchanged");

    // Negative-stock rule on the ledger: manual OUT must not go below zero; rolled back.
    const F = await fixture("F");
    await prisma.inventoryItem.update({ where: { id: F.item.id }, data: { currentStock: 5 } });
    await assert.rejects(
      prisma.$transaction((tx) =>
        recordStockMovement(tx, { tenantId: F.tenant.id, outletId: F.outlet.id, inventoryItemId: F.item.id, type: "WASTE", quantity: -100, allowNegativeStock: false })
      ),
      (e: any) => e instanceof InsufficientStockError
    );
    assert.strictEqual(await stockOf(F.item.id), 5);
    ok("negative stock rejected for manual OUT (InsufficientStockError) and rolled back");

    await prisma.$transaction((tx) =>
      recordStockMovement(tx, { tenantId: F.tenant.id, outletId: F.outlet.id, inventoryItemId: F.item.id, type: "RECIPE_CONSUMPTION", quantity: -8, allowNegativeStock: true })
    );
    assert.strictEqual(await stockOf(F.item.id), -3);
    ok("recipe consumption may go below zero (existing explicit business rule: kitchen keeps firing)");

    // Idempotent ledger write.
    const G = await fixture("G");
    for (let i = 0; i < 3; i++) {
      await prisma.$transaction((tx) =>
        recordStockMovement(tx, { tenantId: G.tenant.id, outletId: G.outlet.id, inventoryItemId: G.item.id, type: "WASTE", quantity: -1, idempotencyKey: "wk-1" } as any)
      );
    }
    assert.strictEqual(await stockOf(G.item.id), 9);
    ok("ledger write with the same idempotencyKey applied once (10 -> 9 after 3 calls)");

    console.log(`\n${passed} checks passed.`);
  } finally {
    for (const id of tenants) {
      await prisma.stockMovement.deleteMany({ where: { tenantId: id } }).catch(() => {});
      await prisma.inventoryItem.deleteMany({ where: { tenantId: id } }).catch(() => {});
      await prisma.outlet.deleteMany({ where: { tenantId: id } }).catch(() => {});
      await prisma.tenant.delete({ where: { id } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
