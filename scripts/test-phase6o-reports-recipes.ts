/**
 * Phase 6O regression checks for R-1 (fabricated tender mix) and I-1
 * (Recipes & BOM tab unable to list dishes). Pure/static: no database needed.
 *
 *   npx tsx scripts/test-phase6o-reports-recipes.ts
 */
import assert from "assert";
import fs from "fs";
import path from "path";
import { buildTenderMixFromPayments, sumRefunds } from "../src/lib/enterprise-reporting";
import { extractMenuItemsFromMenuResponse } from "../src/lib/menu-response";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

console.log("=== Phase 6O R-1 / I-1 regression checks ===");

// ---------------- R-1: tender mix ----------------
check("no payments -> empty tender mix (no fabricated split)", () => {
  assert.deepStrictEqual(buildTenderMixFromPayments([]), []);
});

check("refunds: full amount for the refund total, the before-tax part for net sales", () => {
  assert.deepStrictEqual(sumRefunds([]), { refundsPaise: 0, beforeTaxPaise: 0 });
  assert.deepStrictEqual(
    sumRefunds([
      { amountPaise: 10500, totalPaise: 21000, taxPaise: 1000 }, // half of a ₹200 + 5% bill
      { amountPaise: 5000, totalPaise: 20000, taxPaise: 0 },
    ]),
    { refundsPaise: 15500, beforeTaxPaise: 15000 }
  );
});

check("single CASH ₹153.40 payment -> CASH ₹153.40 (1), 100%", () => {
  const mix = buildTenderMixFromPayments([{ method: "CASH", amountPaise: 15340, refundedPaise: 0 }]);
  assert.deepStrictEqual(mix, [
    { method: "CASH", label: "CASH", amountPaise: 15340, orders: 1, sharePct: 100 },
  ]);
});

check("net of partial refunds, fully-refunded skipped, sorted, shares over collected", () => {
  const mix = buildTenderMixFromPayments([
    { method: "upi", amountPaise: 30000, refundedPaise: 10000 }, // net 200.00
    { method: "CASH", amountPaise: 60000, refundedPaise: 0 },
    { method: "CARD", amountPaise: 5000, refundedPaise: 5000 }, // net 0 -> skipped
    { method: "RAZORPAY_ONLINE", amountPaise: 20000, refundedPaise: null },
    { method: null, amountPaise: 0, refundedPaise: 0 }, // zero -> skipped
  ]);
  assert.deepStrictEqual(
    mix.map((m) => [m.method, m.amountPaise, m.orders, m.sharePct]),
    [
      ["CASH", 60000, 1, 60],
      ["UPI", 20000, 1, 20],
      ["RAZORPAY_ONLINE", 20000, 1, 20],
    ]
  );
  assert.strictEqual(mix.find((m) => m.method === "RAZORPAY_ONLINE")!.label, "RAZORPAY ONLINE");
});

check("multiple payments per method aggregate", () => {
  const mix = buildTenderMixFromPayments([
    { method: "CASH", amountPaise: 100 },
    { method: "CASH", amountPaise: 250 },
  ]);
  assert.deepStrictEqual(mix, [{ method: "CASH", label: "CASH", amountPaise: 350, orders: 2, sharePct: 100 }]);
});

check("enterprise-reporting reads Payment (settled, non-cancelled), not PaymentAttempt; no 0.65/0.25/0.10 fallback", () => {
  const src = read("src/lib/enterprise-reporting.ts");
  assert.ok(!/tx\.paymentAttempt\./.test(src), "must not query PaymentAttempt for tender mix");
  assert.ok(!/0\.65|0\.25\)|0\.10\)/.test(src), "fabricated split constants must be gone");
  assert.ok(/tx\.payment\.findMany\(/.test(src), "must query Payment");
  assert.ok(/status:\s*\{\s*in:\s*\["COMPLETED",\s*"PARTIALLY_REFUNDED"\]\s*\}/.test(src));
  assert.ok(/order:\s*\{\s*\n?\s*status:\s*\{\s*not:\s*"CANCELLED"\s*\}/.test(src));
});

check("Overview/OutletPerformance no longer hard-code a 5% tax label", () => {
  for (const f of ["src/components/app/reports/OverviewTab.tsx", "src/components/app/reports/OutletPerformanceTab.tsx"]) {
    assert.ok(!read(f).includes("(5%)"), `${f} still contains (5%)`);
  }
});

// ---------------- I-1: recipes ----------------
check("/api/menu {categories,cats,items,metrics} -> items", () => {
  const items = [{ id: "m1", name: "Paneer Tikka", pricePaise: 25000 }];
  assert.deepStrictEqual(
    extractMenuItemsFromMenuResponse({ categories: [], cats: [], items, metrics: {} }),
    items
  );
});

check("legacy shapes still accepted; junk -> []", () => {
  const items = [{ id: "m1" }];
  assert.deepStrictEqual(extractMenuItemsFromMenuResponse({ products: items }), items);
  assert.deepStrictEqual(extractMenuItemsFromMenuResponse(items), items);
  assert.deepStrictEqual(extractMenuItemsFromMenuResponse({ error: "Unauthorized" }), []);
  assert.deepStrictEqual(extractMenuItemsFromMenuResponse(null), []);
  assert.deepStrictEqual(extractMenuItemsFromMenuResponse("x"), []);
});

check("/api/menu GET still returns `items`", () => {
  const src = read("src/app/api/menu/route.ts");
  assert.ok(/return\s*\{\s*categories,\s*items,\s*cats:\s*categories,\s*metrics,?\s*\}/.test(src));
});

check("RecipeManager uses the normaliser and POSTs {menuItemId, yieldQty, ingredients[]} to /api/recipes", () => {
  const src = read("src/components/app/inventory/RecipeManager.tsx");
  assert.ok(src.includes("extractMenuItemsFromMenuResponse(mRes)"));
  assert.ok(!src.includes("mRes.products"));
  assert.ok(/apiFetch\("\/api\/recipes",\s*\{\s*method:\s*"POST"/.test(src));
  assert.ok(/menuItemId:\s*editingMenuItem\.id/.test(src));
  assert.ok(/ingredients:\s*validRows/.test(src));
  const api = read("src/app/api/recipes/route.ts");
  assert.ok(/const \{ menuItemId, yieldQty = 1, ingredients = \[\] \} = body;/.test(api));
});

check("POS order creation deducts stock via recipe BOM (SALE_CONSUMPTION)", () => {
  const src = read("src/app/api/orders/route.ts");
  // Phase 7: deduction goes through the shared ledger helper, not raw decrements.
  assert.ok(/await deductRecipeStockForOrder\(tx,/.test(src));
  assert.ok(!/currentStock:\s*\{\s*decrement/.test(src), "no raw stock decrement in the order route");
  const ledger = read("src/lib/inventory/stock-ledger.ts");
  assert.ok(/type:\s*"SALE_CONSUMPTION"/.test(ledger));
  assert.ok(/recordStockMovement\(tx,/.test(ledger));
});

console.log(`\n${passed} checks passed.`);
process.exit(0);
