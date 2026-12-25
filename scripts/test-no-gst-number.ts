import assert from "node:assert/strict";
import { calcCheckoutTotals } from "../src/lib/checkout";
import { platformGstin, platformGstSuffix, splitPlatformPayment } from "../src/lib/platform-tax";
import { billTitle, resolvePrintableReceiptHeader } from "../src/lib/receipt-display";
import { taxIdError } from "../src/lib/tax-ids";

let n = 0;
const ok = (what: string) => console.log(`  ✓ ${++n} ${what}`);
const starter = () => calcCheckoutTotals({ planSlug: "starter", billingCycle: "MONTHLY" });

delete process.env.NEXT_PUBLIC_PLATFORM_GSTIN;
let t = starter();
assert.deepEqual([t.subtotal, t.gstPaise, t.gstBps, t.totalPaise], [9900, 0, 0, 9900]);
assert.deepEqual([platformGstin(), platformGstSuffix()], [null, ""]);
assert.deepEqual(splitPlatformPayment(9900), { subtotalPaise: 9900, cgstPaise: 0, sgstPaise: 0, totalTaxPaise: 0 });
ok("with no GST number, a plan costs its listed price and no GST is shown");

process.env.NEXT_PUBLIC_PLATFORM_GSTIN = "33AAACR1234F1Z5";
assert.equal(starter().totalPaise, 9900);
assert.equal(platformGstin(), null);
ok("the made-up number the receipts used to show is not accepted");

process.env.NEXT_PUBLIC_PLATFORM_GSTIN = "27AAPFU0939F1ZV";
t = starter();
assert.deepEqual([t.gstPaise, t.gstBps, t.totalPaise], [1782, 1800, 11682]);
const split = splitPlatformPayment(11682);
assert.deepEqual([split.subtotalPaise, split.totalTaxPaise, split.cgstPaise + split.sgstPaise], [9900, 1782, 1782]);
ok("with a real GST number, 18% is added and split again on the invoice");

assert.equal(billTitle(null), "Bill");
assert.equal(billTitle("  "), "Bill");
assert.equal(billTitle("27AAPFU0939F1ZV"), "Tax Invoice");
assert.equal(resolvePrintableReceiptHeader({ restaurantName: "A", gstin: "", fssai: "" }).registrationSummary, null);
ok("a restaurant without a GST number gives a bill, not a tax invoice");

assert.equal(taxIdError("", ""), null);
assert.ok(taxIdError("29ABCDE1234F1Z5", ""));
ok("leaving the GST number empty is allowed; a wrong one is refused");
console.log(`\n${n} checks passed.`);
