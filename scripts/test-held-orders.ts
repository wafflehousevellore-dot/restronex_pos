/** Held POS bills are kept per restaurant and outlet. Run: npx tsx scripts/test-held-orders.ts */
import assert from "node:assert/strict";
import type { HeldOrder } from "../src/components/app/pos/POSHoldOrdersModal";
import {
  LEGACY_HELD_ORDERS_KEY as OLD,
  addHeldOrder,
  claimLegacyHeldOrders,
  countHeldOrders,
  heldOrdersKey,
  readHeldOrders,
  removeHeldOrder,
} from "../src/lib/held-orders";

const store = new Map<string, string>();
let full = false;
globalThis.localStorage = {
  get length() { return store.size; },
  key: (i: number) => [...store.keys()][i] ?? null,
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { if (full) throw new Error("QuotaExceededError"); store.set(k, v); },
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
} as Storage;

const bill = (id: string, items: string[], tableId?: string) =>
  ({ id, label: id, orderType: "DINE_IN", tableId, heldAt: "", totalPaise: 1, cart: items.map((menuItemId) => ({ menuItemId })) }) as unknown as HeldOrder;
const ids = (list: HeldOrder[]) => list.map((o) => o.id);
const oldIds = () => ids(JSON.parse(store.get(OLD) ?? "[]"));
const A1 = { tenantId: "A", outletId: "a1" };
const A2 = { tenantId: "A", outletId: "a2" };
const B1 = { tenantId: "B", outletId: "b1" };
const ownerA = { tenantId: "A", menuItemIds: ["pizza", "cola"], tables: [{ id: "t1", outletId: "a1" }] };

let passed = 0;
let failed = 0;
function test(name: string, run: () => void) {
  store.clear();
  full = false;
  try { run(); passed++; console.log(`PASS ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n  ${(e as Error).message}`); }
}

test("each restaurant and outlet has its own list; removing works", () => {
  addHeldOrder(A1, bill("x", ["pizza"]));
  addHeldOrder(A1, bill("y", ["pizza"]));
  addHeldOrder(A2, bill("z", ["pizza"]));
  assert.deepEqual([A1, A2, B1].map((s) => ids(readHeldOrders(s))), [["x", "y"], ["z"], []]);
  assert.deepEqual([countHeldOrders("A"), countHeldOrders("A", "a2"), countHeldOrders("B"), countHeldOrders(null)], [3, 1, 0, 0]);
  removeHeldOrder(A1, "x");
  assert.deepEqual(ids(readHeldOrders(A1)), ["y"]);
});

test("IDs cannot be combined to reach another restaurant's list", () => {
  assert.notEqual(heldOrdersKey({ tenantId: "A:b", outletId: "c" }), heldOrdersKey({ tenantId: "A", outletId: "b:c" }));
  addHeldOrder({ tenantId: "AB", outletId: "1" }, bill("x", ["pizza"]));
  assert.equal(countHeldOrders("A"), 0);
  assert.equal(addHeldOrder({ tenantId: "", outletId: "1" }, bill("x", ["pizza"])), false);
});

test("old bills move only when menu items and outlet prove the owner", () => {
  store.set(OLD, JSON.stringify([
    bill("table", ["pizza"], "t1"),
    bill("other-table", ["pizza"], "t9"),
    bill("no-table", ["cola"]),
    bill("foreign", ["burger"], "t1"),
    bill("mixed", ["pizza", "burger"], "t1"),
    bill("empty", [], "t1"),
  ]));
  assert.equal(claimLegacyHeldOrders(ownerA), 5);
  assert.deepEqual(ids(readHeldOrders(A1)), ["table"]);
  assert.deepEqual(oldIds(), ["other-table", "no-table", "foreign", "mixed", "empty"]);
});

test("a restaurant with one outlet also gets its old bills without a table", () => {
  store.set(OLD, JSON.stringify([bill("no-table", ["cola"]), bill("foreign", ["burger"])]));
  assert.equal(claimLegacyHeldOrders({ ...ownerA, soleOutletId: "a1" }), 1);
  assert.deepEqual(ids(readHeldOrders(A1)), ["no-table"]);
  assert.deepEqual(oldIds(), ["foreign"]);
});

test("claiming twice adds nothing twice", () => {
  store.set(OLD, JSON.stringify([bill("table", ["pizza"], "t1")]));
  addHeldOrder(A1, bill("table", ["pizza"], "t1"));
  claimLegacyHeldOrders(ownerA);
  assert.deepEqual(ids(readHeldOrders(A1)), ["table"]);
  assert.equal(store.has(OLD), false);
});

test("nothing is lost when storage is full or unreadable", () => {
  store.set(OLD, JSON.stringify([bill("table", ["pizza"], "t1")]));
  full = true;
  assert.equal(addHeldOrder(A1, bill("new", ["pizza"])), false);
  assert.equal(claimLegacyHeldOrders(ownerA), 1);
  assert.deepEqual(oldIds(), ["table"]);
  full = false;
  store.set(OLD, "{broken");
  assert.equal(claimLegacyHeldOrders(ownerA), 0);
  assert.equal(store.get(OLD), "{broken");
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
