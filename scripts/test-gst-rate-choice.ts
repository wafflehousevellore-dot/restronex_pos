import assert from "node:assert/strict";
import { splitGstPct } from "../src/lib/money";

const total = (v: unknown) => splitGstPct(v)?.totalBps ?? null;
assert.deepEqual(splitGstPct("5"), { cgstBps: 250, sgstBps: 250, totalBps: 500 });
assert.deepEqual(splitGstPct(0), { cgstBps: 0, sgstBps: 0, totalBps: 0 });
assert.deepEqual(splitGstPct("0.25"), { cgstBps: 12, sgstBps: 13, totalBps: 25 });
assert.equal(total("40"), 4000);
for (const bad of ["", "  ", null, undefined, "abc", -1, "40.01", NaN, Infinity]) assert.equal(total(bad), null, String(bad));
console.log("GST rate choice: 13 checks passed");
