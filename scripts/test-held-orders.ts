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
  takeHeldOrder,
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

test("a damaged or unknown entry is kept, not overwritten by the next bill", () => {
  store.set(heldOrdersKey(A1), "{broken");
  assert.equal(addHeldOrder(A1, bill("new", ["pizza"])), true);
  assert.deepEqual(ids(readHeldOrders(A1)), ["new"]);
  assert.ok([...store.values()].includes("{broken"));
  store.set(heldOrdersKey(A2), JSON.stringify([{ note: "from a newer version" }, bill("x", ["pizza"])]));
  removeHeldOrder(A2, "x");
  assert.deepEqual(JSON.parse(store.get(heldOrdersKey(A2))!), [{ note: "from a newer version" }]);
  assert.deepEqual([countHeldOrders("A", "a2"), countHeldOrders("B")], [0, 0]);
});

test("every kind of unassignable old bill stays stored unchanged, and can be claimed once proven", () => {
  // Restaurant A has two outlets, a1 (table t1) and a2 (table t2)
  const twoOutlets = { ...ownerA, tables: [...ownerA.tables, { id: "t2", outletId: "a2" }] };
  const stuck = {
    "takeaway or delivery, several outlets": bill("no-table", ["pizza"]),
    "table since deleted": bill("gone-table", ["pizza"], "t-deleted"),
    "item since deleted or switched off": bill("gone-item", ["pizza", "old-special"], "t1"),
    "items from two restaurants": bill("mixed", ["pizza", "b-burger"], "t1"),
    "another restaurant's bill": bill("b-bill", ["b-burger"], "b-t1"),
    "no items": bill("empty", [], "t1"),
    "not a bill": { note: "?" } as unknown as HeldOrder,
  };
  const before = Object.values(stuck).map((o) => JSON.stringify(o));
  store.set(OLD, JSON.stringify([bill("mine-1", ["pizza"], "t1"), ...Object.values(stuck), bill("mine-2", ["cola"], "t2")]));

  assert.equal(claimLegacyHeldOrders(twoOutlets), before.length);
  assert.deepEqual([ids(readHeldOrders(A1)), ids(readHeldOrders(A2))], [["mine-1"], ["mine-2"]]);
  const kept = () => (JSON.parse(store.get(OLD) ?? "[]") as unknown[]).map((o) => JSON.stringify(o));
  assert.deepEqual(kept(), before);

  // The other restaurant takes its own; the item is switched on again; one outlet is left
  assert.equal(claimLegacyHeldOrders({ tenantId: "B", menuItemIds: ["b-burger"], tables: [{ id: "b-t1", outletId: "b1" }] }), before.length - 1);
  assert.deepEqual(ids(readHeldOrders(B1)), ["b-bill"]);
  claimLegacyHeldOrders({ ...twoOutlets, menuItemIds: ["pizza", "cola", "old-special"], soleOutletId: "a1" });
  assert.deepEqual(ids(readHeldOrders(A1)).sort(), ["gone-item", "mine-1", "no-table"]);
  assert.deepEqual(kept(), [stuck["table since deleted"], stuck["items from two restaurants"], stuck["no items"], stuck["not a bill"]].map((o) => JSON.stringify(o)));
});

test("two different old bills with the same ID both survive", () => {
  store.set(OLD, JSON.stringify([bill("same", ["pizza"], "t1"), bill("same", ["cola"], "t1")]));
  claimLegacyHeldOrders(ownerA);
  assert.equal(readHeldOrders(A1).length + oldIds().length, 2);
});

test("a bill can be taken only once, and only from its own list", () => {
  addHeldOrder(A1, bill("x", ["pizza"]));
  assert.equal(takeHeldOrder(B1, "x"), null);
  assert.equal(takeHeldOrder(A2, "x"), null);
  assert.equal(takeHeldOrder(A1, "x")?.id, "x");
  assert.equal(takeHeldOrder(A1, "x"), null);
  addHeldOrder(A1, bill("y", ["pizza"]));
  full = true;
  assert.equal(takeHeldOrder(A1, "y"), null);
  assert.deepEqual(ids(readHeldOrders(A1)), ["y"]);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
