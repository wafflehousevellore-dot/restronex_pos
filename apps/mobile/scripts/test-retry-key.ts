/** npx tsx apps/mobile/scripts/test-retry-key.ts */
import assert from "node:assert/strict";
import { createRetryKey } from "../src/lib/retry-key";

let n = 0;
const k = createRetryKey(() => `key_${++n}`);
const cart = { items: [{ id: "a", quantity: 1 }] };
const first = k.keyFor(cart);
assert.equal(k.keyFor(structuredClone(cart)), first, "a retry of the same order repeats its key");
const changed = k.keyFor({ items: [{ id: "a", quantity: 2 }] });
assert.notEqual(changed, first, "a changed order is a different order");
k.clear();
assert.notEqual(k.keyFor({ items: [{ id: "a", quantity: 2 }] }), changed, "an identical order after success is a new one");
console.log("retry key: 3 checks passed");
