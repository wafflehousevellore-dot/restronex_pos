/**
 * FRD-API-01: public (guest QR) payloads carry no tenantId / outletId / tableId at any depth,
 * keep the ids a guest needs to order, and never mutate the shared cached objects.
 *   npx tsx scripts/test-frd-public-payload.ts
 * Pure checks (no database or network).
 */
import assert from "assert";
import fs from "fs";
import path from "path";
import { findInternalScopeKeys, stripInternalScopeIds } from "../src/lib/public-payload";

let n = 0;
const ok = (m: string) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

// Shaped like the guest menu: Prisma `include` rows carrying scope columns at every level.
const created = new Date("2026-12-20T10:00:00.000Z");
const cached = {
  table: { id: "t1", number: "T01", tenantId: "ten", outletId: "out", qrOrderingEnabled: true },
  categories: [
    {
      id: "cat1",
      name: "Pizza",
      tenantId: "ten",
      outletId: null,
      items: [
        {
          id: "item1",
          name: "Margherita",
          tenantId: "ten",
          outletId: "out",
          createdAt: created,
          variants: [{ id: "var1", name: "Large", pricePaise: 44900, tenantId: "ten" }],
          modifiers: [{ id: "mod1", name: "Extra", tenantId: "ten", outletId: "out" }],
          addonLinks: [
            {
              id: "link1",
              tenantId: "ten",
              menuItemId: "item1",
              addonGroup: {
                id: "grp1",
                name: "Extras",
                tenantId: "ten",
                options: [{ id: "opt1", name: "Cheese", pricePaise: 4000, tenantId: "ten", addonGroupId: "grp1" }],
              },
            },
          ],
        },
      ],
    },
  ],
  activeOrder: { id: "ord1", tableId: "t1", tenantId: "ten", items: [{ id: "oi1", tableId: "t1", menuItemId: "item1" }] },
};
const snapshot = JSON.stringify(cached);

const cleaned = stripInternalScopeIds(cached);
assert.deepStrictEqual(findInternalScopeKeys(cleaned), [], "no scope key survives at any depth");
assert.ok(findInternalScopeKeys(cached).length >= 12, "the fixture really contains many nested scope keys");
ok(`${findInternalScopeKeys(cached).length} nested tenantId/outletId/tableId keys in the fixture, 0 after stripping`);

assert.strictEqual(JSON.stringify(cached), snapshot, "input must not be mutated");
assert.notStrictEqual(cleaned, cached);
assert.notStrictEqual(cleaned.categories, cached.categories);
assert.notStrictEqual(cleaned.categories[0].items[0].addonLinks[0].addonGroup.options, cached.categories[0].items[0].addonLinks[0].addonGroup.options);
assert.ok("tenantId" in cached.categories[0].items[0], "the shared cached row still has its server-side scope id");
ok("shared cached objects are not mutated (deep copy; internal menu loading keeps its ids)");

const item = cleaned.categories[0].items[0];
assert.strictEqual(item.id, "item1");
assert.strictEqual(item.variants[0].id, "var1");
assert.strictEqual(item.addonLinks[0].addonGroup.id, "grp1");
assert.strictEqual(item.addonLinks[0].addonGroup.options[0].id, "opt1");
assert.strictEqual(item.addonLinks[0].addonGroup.options[0].pricePaise, 4000);
assert.strictEqual(item.addonLinks[0].menuItemId, "item1", "link keeps menuItemId (needed by the guest page)");
assert.strictEqual(cleaned.activeOrder.items[0].menuItemId, "item1");
ok("menu item, variant, add-on group and option ids and prices are preserved for guest ordering");

assert.ok(item.createdAt instanceof Date && item.createdAt.getTime() === created.getTime(), "Date kept as a Date");
assert.strictEqual(JSON.stringify(cleaned).includes("2026-12-20T10:00:00.000Z"), true);
assert.strictEqual(stripInternalScopeIds(null), null);
assert.strictEqual(stripInternalScopeIds("x"), "x");
assert.deepStrictEqual(stripInternalScopeIds([]), []);
assert.deepStrictEqual(stripInternalScopeIds({ tenantId: "a" }), {});
ok("dates, null, strings and empty values pass through unchanged");

// Wiring: the guest GET route must serialise through the stripper, and no route response may
// contain these keys at the top level of a hand-written body.
const route = fs.readFileSync(path.join(__dirname, "../src/app/api/qr/[token]/route.ts"), "utf8");
assert.ok(/NextResponse\.json\(\s*stripInternalScopeIds\(\{/.test(route), "GET must wrap its body in stripInternalScopeIds");
const bodies = [...route.matchAll(/NextResponse\.json\(\{([\s\S]*?)\}\);/g)].map((m) => m[1]);
for (const b of bodies) {
  assert.ok(!/\b(tenantId|outletId|tableId)\b\s*:/.test(b.split("select:")[0]), `response body leaks a scope key: ${b.slice(0, 80)}`);
}
ok(`guest QR route: GET goes through the stripper; ${bodies.length} other response bodies carry no scope keys`);

// Guest payment routes are public too (QR token as the credential). Their response bodies are
// hand-written objects, so a static scan of every `NextResponse.json({ ... })` literal is enough to
// catch a scope key being added to a body later. (Source-level guard; not an E2E key scan.)
for (const rel of [
  "src/app/api/payments/create-intent/route.ts",
  "src/app/api/payments/phonepe/initiate/route.ts",
  "src/app/api/payments/phonepe/status/route.ts",
]) {
  const src = fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
  const literals = [...src.matchAll(/NextResponse\.json\(\s*\{([\s\S]*?)\}\s*[,)]/g)].map((m) => m[1]);
  assert.ok(literals.length >= 3, `${rel}: response literals found`);
  for (const body of literals) {
    assert.ok(!/(^|[\s,{])(tenantId|outletId|tableId)\s*:/.test(body), `${rel}: response body carries a scope key: ${body.slice(0, 80)}`);
  }
  ok(`${rel.replace("src/app/api/", "")}: ${literals.length} response bodies carry no scope keys (source guard)`);
}

console.log(`\npublic payload: ${n} checks passed`);
