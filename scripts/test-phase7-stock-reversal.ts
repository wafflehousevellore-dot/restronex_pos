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
  // The shared client defaults to a tiny serverless pool, which would serialize the "concurrent"
  // requests below. Give the test a real pool so they genuinely overlap.
  process.env.PG_POOL_MAX = process.env.PG_POOL_MAX || "12";
  const { prisma } = await import("../src/lib/db");
  const { recordStockMovement, reverseOrderStockConsumption, deductRecipeStockForOrder, InsufficientStockError } = await import(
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
  // Reversal rows are linked 1:1 to the original SALE_CONSUMPTION movement via "REVERSAL-OF:<id>".
  const returns = (tenantId: string, _ignored?: string) =>
    prisma.stockMovement.findMany({ where: { tenantId, type: "RETURN", reference: { startsWith: "REVERSAL-OF:" } } });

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
    assert.strictEqual((await returns(A.tenant.id)).length, 1);
    ok("cancel restores exactly what the order consumed (5 -> 10) and records a RETURN");

    await prisma.$transaction((tx) => reverseOrderStockConsumption(tx, { tenantId: A.tenant.id, outletId: A.outlet.id, orderNumber: "1001" }));
    await prisma.$transaction((tx) => reverseOrderStockConsumption(tx, { tenantId: A.tenant.id, outletId: A.outlet.id, orderNumber: "1001" }));
    assert.strictEqual(await stockOf(A.item.id), 10);
    assert.strictEqual((await returns(A.tenant.id)).length, 1);
    ok("re-cancel (OWNER reopen + cancel) is idempotent: no double restore, no extra movement");

    assert.strictEqual(await stockOf(B.item.id), 5);
    assert.strictEqual((await returns(B.tenant.id)).length, 0);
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
    assert.strictEqual((await returns(E.tenant.id)).length, 0);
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

    // ---------------- POS deduction through the shared ledger ----------------
    const H = await fixture("H");
    const H2outlet = await prisma.outlet.create({
      data: { tenantId: H.tenant.id, name: "QA Outlet H2", slug: `qa-o-${tag}-H2`, address: "x", city: "x", phone: "+91 9000000000" },
    });
    const cat = await prisma.menuCategory.create({ data: { tenantId: H.tenant.id, name: "QA", slug: `qa-cat-${tag}` } });
    const dish = await prisma.menuItem.create({ data: { tenantId: H.tenant.id, categoryId: cat.id, name: "Dosa", pricePaise: 10000, isVeg: true } });
    const flour = await prisma.inventoryItem.create({ data: { tenantId: H.tenant.id, name: "Batter", unit: "kg", currentStock: 10, costPerUnitPaise: 5000 } }); // tenant-wide
    const oil = await prisma.inventoryItem.create({ data: { tenantId: H.tenant.id, outletId: H.outlet.id, name: "Oil H1", unit: "l", currentStock: 1 } });
    const otherOutletItem = await prisma.inventoryItem.create({ data: { tenantId: H.tenant.id, outletId: H2outlet.id, name: "Spice H2", unit: "kg", currentStock: 4 } });
    const recipe = await prisma.recipe.create({
      data: {
        menuItemId: dish.id,
        yieldQty: 1,
        ingredients: { create: [
          { inventoryItemId: flour.id, quantity: 0.5 },
          { inventoryItemId: oil.id, quantity: 0.4 },
          { inventoryItemId: otherOutletItem.id, quantity: 1 },
        ] },
      },
    });
    const lines = [{ menuItemId: dish.id, quantity: 3, name: "Dosa" }];
    const deduct = (orderNumber: string) =>
      prisma.$transaction((tx) =>
        deductRecipeStockForOrder(tx, { tenantId: H.tenant.id, outletId: H.outlet.id, orderId: "o1", orderNumber, items: lines })
      );

    await deduct("ORD-H-1");
    assert.strictEqual(await stockOf(flour.id), 8.5); // 10 - 0.5*3
    const mv = await prisma.stockMovement.findFirst({ where: { tenantId: H.tenant.id, inventoryItemId: flour.id, type: "SALE_CONSUMPTION" } });
    assert.strictEqual(mv!.previousStock, 10);
    assert.strictEqual(mv!.newStock, 8.5);
    assert.strictEqual(mv!.quantity, -1.5);
    assert.strictEqual(mv!.costPaise, 5000);
    assert.strictEqual(mv!.reference, "Order #ORD-H-1: Dosa ×3");
    ok("deduction goes through the ledger: type, quantity, before/after snapshot, cost and reference are recorded");

    assert.strictEqual(await stockOf(otherOutletItem.id), 4);
    assert.strictEqual(await prisma.stockMovement.count({ where: { inventoryItemId: otherOutletItem.id } }), 0);
    ok("outlet isolation: an ingredient owned by another outlet is neither deducted nor ledgered");

    assert.ok(Math.abs((await stockOf(oil.id)) - (1 - 1.2)) < 1e-9);
    const oilMv = await prisma.stockMovement.findFirst({ where: { inventoryItemId: oil.id, type: "SALE_CONSUMPTION" } });
    assert.ok(Math.abs(Number(oilMv!.newStock) + 0.2) < 1e-9);
    ok("negative-stock rule: recipe consumption may go below zero (1 - 1.2 = -0.2), snapshot shows it");

    // Cancellation restores exactly, snapshots included; repeat is a no-op.
    await prisma.$transaction((tx) => reverseOrderStockConsumption(tx, { tenantId: H.tenant.id, outletId: H.outlet.id, orderNumber: "ORD-H-1" }));
    assert.strictEqual(await stockOf(flour.id), 10);
    assert.ok(Math.abs((await stockOf(oil.id)) - 1) < 1e-9);
    const ret = await prisma.stockMovement.findFirst({ where: { inventoryItemId: flour.id, type: "RETURN" } });
    assert.strictEqual(ret!.previousStock, 8.5);
    assert.strictEqual(ret!.newStock, 10);
    await prisma.$transaction((tx) => reverseOrderStockConsumption(tx, { tenantId: H.tenant.id, outletId: H.outlet.id, orderNumber: "ORD-H-1" }));
    assert.strictEqual(await stockOf(flour.id), 10);
    assert.strictEqual(await prisma.stockMovement.count({ where: { inventoryItemId: flour.id, type: "RETURN" } }), 1);
    ok("cancel restores the deduction through the ledger (snapshots 8.5 -> 10); full refund then cancel does not double-restore");

    // Rollback: failure after deduction undoes stock AND ledger.
    await assert.rejects(
      prisma.$transaction(async (tx) => {
        await deductRecipeStockForOrder(tx, { tenantId: H.tenant.id, outletId: H.outlet.id, orderId: "o2", orderNumber: "ORD-H-2", items: lines });
        throw new Error("order write failed after deduction");
      })
    );
    assert.strictEqual(await stockOf(flour.id), 10);
    assert.strictEqual(await prisma.stockMovement.count({ where: { tenantId: H.tenant.id, reference: { startsWith: "Order #ORD-H-2:" } } }), 0);
    ok("rollback: a failure after deduction leaves stock and the ledger unchanged");

    // Batched deduction: an ingredient shared by two dishes carries its running balance.
    const dish2 = await prisma.menuItem.create({ data: { tenantId: H.tenant.id, categoryId: dish.categoryId, name: "Uttapam", pricePaise: 5000 } });
    await prisma.recipe.create({ data: { menuItemId: dish2.id, yieldQty: 2, ingredients: { create: [{ inventoryItemId: flour.id, quantity: 1 }] } } });
    const twoDishes = [...lines, { menuItemId: dish2.id, quantity: 2, name: "Uttapam" }];
    const deductTwo = (orderNumber: string) =>
      prisma.$transaction((tx) =>
        deductRecipeStockForOrder(tx, { tenantId: H.tenant.id, outletId: H.outlet.id, orderId: "o3", orderNumber, items: twoDishes })
      );
    const res = await deductTwo("ORD-H-3");
    assert.strictEqual(res.deductedCount, 3); // flour twice, oil once
    const flourMoves = await prisma.stockMovement.findMany({
      where: { inventoryItemId: flour.id, reference: { startsWith: "Order #ORD-H-3:" } },
      orderBy: { newStock: "desc" },
    });
    assert.deepStrictEqual(flourMoves.map((x) => [x.previousStock, x.quantity, x.newStock]), [[10, -1.5, 8.5], [8.5, -1, 7.5]]);
    assert.strictEqual(await stockOf(flour.id), 7.5);
    assert.deepStrictEqual(new Set(res.movements.map((x) => x.movementId)).size, 3);
    ok("batched deduction: a shared ingredient is ledgered once per dish with a running balance (10 -> 8.5 -> 7.5)");

    await prisma.inventoryItem.update({ where: { id: flour.id }, data: { currentStock: 100 } });
    await Promise.all(Array.from({ length: 10 }, (_, i) => deductTwo(`ORD-H-C${i}`)));
    assert.strictEqual(await stockOf(flour.id), 75); // 10 orders x 2.5
    const chain = await prisma.stockMovement.findMany({
      where: { inventoryItemId: flour.id, reference: { startsWith: "Order #ORD-H-C" } },
      orderBy: { newStock: "desc" },
    });
    assert.strictEqual(chain.length, 20);
    chain.forEach((x, i) => assert.strictEqual(x.previousStock, i === 0 ? 100 : chain[i - 1].newStock));
    ok("10 concurrent orders on the same ingredients: no lost update, no deadlock, unbroken before/after chain");

    // Another tenant's ingredient in a recipe is never touched.
    const foreign = await prisma.inventoryItem.create({ data: { tenantId: (await fixture("X")).tenant.id, name: "Foreign", unit: "kg", currentStock: 3 } });
    await prisma.recipeIngredient.create({ data: { recipeId: recipe.id, inventoryItemId: foreign.id, quantity: 1 } });
    await deduct("ORD-H-4");
    assert.strictEqual(await stockOf(foreign.id), 3);
    ok("tenant isolation: another restaurant's ingredient is neither deducted nor ledgered");

    // Ledger errors are not swallowed (the old helper caught and logged them).
    const ledgerSrc = (await import("fs")).readFileSync(
      (await import("path")).resolve(__dirname, "..", "src/lib/inventory/stock-ledger.ts"), "utf8");
    const deductBody = ledgerSrc.slice(ledgerSrc.indexOf("export async function deductRecipeStockForOrder"), ledgerSrc.indexOf("export async function checkStockAvailability") > 0 ? ledgerSrc.indexOf("/**\n * Validates available stock") : undefined);
    assert.ok(!/catch\s*\(/.test(deductBody), "deduction must not swallow ledger errors");
    ok("deduction does not swallow ledger errors, so any failure aborts the enclosing order transaction");

    // Route-level contracts (statically verified; the order/refund routes need Clerk auth to run).
    const fs = await import("fs");
    const path = await import("path");
    const rd = (r: string) => fs.readFileSync(path.resolve(__dirname, "..", r), "utf8");
    const orders = rd("src/app/api/orders/route.ts");
    assert.ok(/await deductRecipeStockForOrder\(tx,/.test(orders));
    assert.ok(!/currentStock:\s*\{\s*(decrement|increment)/.test(orders), "orders route must not mutate stock directly");
    assert.ok(/idempotencyKey/.test(orders) && /replayed/.test(orders));
    ok("orders route: single deduction call via the helper, no direct stock mutation, idempotent replay path intact");

    const refund = rd("src/app/api/payments/refund/route.ts");
    assert.ok(!/reverseOrderStockConsumption|recordStockMovement|inventoryItem|stockMovement/.test(refund), "refunds must not touch stock");
    ok("refund route never touches stock: full and partial refunds return money, not goods");

    const m = orders.match(/STOCK_RESTORABLE_STATUSES = \[([^\]]*)\]/);
    assert.ok(m, "restorable status list present");
    const restorable = m![1].replace(/["\s]/g, "").split(",").sort();
    assert.deepStrictEqual(restorable, ["ACCEPTED", "DRAFT", "OPEN", "PLACED"]);
    const guardIdx = orders.indexOf("STOCK_RESTORABLE_STATUSES.includes(currentStatus)");
    const revIdx = orders.indexOf("await reverseOrderStockConsumption(tx");
    assert.ok(guardIdx > 0 && revIdx > guardIdx);
    ok("cancel restores stock only before preparation (DRAFT/OPEN/PLACED/ACCEPTED); PREPARING and later keep the consumption");

    // ---- linkage, preserved originals, concurrency ----
    const L = await fixture("L");
    await prisma.inventoryItem.update({ where: { id: L.item.id }, data: { currentStock: 10 } });
    const orig = await prisma.$transaction(async (tx) => {
      await tx.stockMovement.create({ data: { tenantId: L.tenant.id, outletId: L.outlet.id, inventoryItemId: L.item.id, type: "SALE_CONSUMPTION", quantity: -4, previousStock: 10, newStock: 6, reference: "Order #ORD-L-1: Vada ×2" } });
      await tx.inventoryItem.update({ where: { id: L.item.id }, data: { currentStock: 6 } });
      return tx.stockMovement.findFirst({ where: { tenantId: L.tenant.id, type: "SALE_CONSUMPTION" } });
    });
    // 6 concurrent cancel/retry requests for the same order
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        prisma.$transaction((tx) => reverseOrderStockConsumption(tx, { tenantId: L.tenant.id, outletId: L.outlet.id, orderNumber: "ORD-L-1" }))
      )
    );
    assert.ok(results.every((r) => r.status === "fulfilled"), "no concurrent request may fail");
    assert.strictEqual(await stockOf(L.item.id), 10);
    const rev = await prisma.stockMovement.findMany({ where: { tenantId: L.tenant.id, type: "RETURN" } });
    assert.strictEqual(rev.length, 1);
    assert.strictEqual(rev[0].reference, `REVERSAL-OF:${orig!.id}`);
    assert.strictEqual(rev[0].previousStock, 6);
    assert.strictEqual(rev[0].newStock, 10);
    ok("6 concurrent cancel/retry requests: exactly one reversal row, stock restored once (6 -> 10)");
    ok("each reversal is linked to its original movement (REVERSAL-OF:<id>) and carries its own before/after snapshot");

    // Deterministic race: tx1 has reversed but NOT committed when tx2 starts. Without the
    // order-level lock, tx2 would read "no reversal yet", wait on the item row lock, and then
    // write a second reversal after tx1 commits.
    const N = await fixture("N");
    await prisma.inventoryItem.update({ where: { id: N.item.id }, data: { currentStock: 6 } });
    await prisma.stockMovement.create({
      data: { tenantId: N.tenant.id, outletId: N.outlet.id, inventoryItemId: N.item.id, type: "SALE_CONSUMPTION", quantity: -4, reference: "Order #ORD-N-1: Pongal ×1" },
    });
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const revN = (tx: any) => reverseOrderStockConsumption(tx, { tenantId: N.tenant.id, outletId: N.outlet.id, orderNumber: "ORD-N-1" });
    const t1 = prisma.$transaction(async (tx) => { await revN(tx); await gate; }, { timeout: 30_000 });
    await sleep(500);
    const t2 = prisma.$transaction((tx) => revN(tx), { timeout: 30_000, maxWait: 30_000 });
    await sleep(1000);
    release();
    await Promise.all([t1, t2]);
    assert.strictEqual(await stockOf(N.item.id), 10);
    assert.strictEqual(await prisma.stockMovement.count({ where: { tenantId: N.tenant.id, type: "RETURN" } }), 1);
    ok("overlapping cancel while the first is uncommitted: second waits, then sees the reversal (no double restore)");

    const origAfter = await prisma.stockMovement.findUnique({ where: { id: orig!.id } });
    assert.deepStrictEqual(
      { r: origAfter!.reference, p: origAfter!.previousStock, n: origAfter!.newStock, q: origAfter!.quantity },
      { r: orig!.reference, p: orig!.previousStock, n: orig!.newStock, q: orig!.quantity }
    );
    ok("the original deduction row (reference, quantity, snapshots) is preserved unchanged");

    // Legacy `CANCELLED-<n>` rows from pre-Phase-7 cancels are honoured as credit.
    const M = await fixture("M");
    await prisma.inventoryItem.update({ where: { id: M.item.id }, data: { currentStock: 10 } });
    await prisma.stockMovement.createMany({ data: [
      { tenantId: M.tenant.id, outletId: M.outlet.id, inventoryItemId: M.item.id, type: "SALE_CONSUMPTION", quantity: -4, reference: "Order #ORD-M-1: X ×1" },
      { tenantId: M.tenant.id, outletId: M.outlet.id, inventoryItemId: M.item.id, type: "RETURN", quantity: 4, reference: "CANCELLED-ORD-M-1" },
    ] });
    await prisma.$transaction((tx) => reverseOrderStockConsumption(tx, { tenantId: M.tenant.id, outletId: M.outlet.id, orderNumber: "ORD-M-1" }));
    assert.strictEqual(await stockOf(M.item.id), 10);
    ok("a legacy CANCELLED-<n> return already restored the order: no double restore");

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
