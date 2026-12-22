/** A bill keeps the GST rate it was made with, however often the restaurant changes its rate afterwards. */
import assert from "node:assert/strict";
import { calcTaxPaise, formatTaxRateLabel, resolveInvoiceTaxBreakdown } from "../src/lib/money";

const gst = (pct: number) => [
  { name: "CGST", rateBps: pct * 50, isActive: true },
  { name: "SGST", rateBps: pct * 50, isActive: true },
];
let checks = 0;
for (const made of [3, 5, 10, 12, 18, 28]) {
  for (const now of [0, 5, 12, 18, 28]) {
    for (const taxablePaise of [9900, 14900, 29900, 59800, 123457]) {
      const recordedTaxPaise = calcTaxPaise(taxablePaise, made * 100);
      const b = resolveInvoiceTaxBreakdown({ taxConfigs: gst(now), taxablePaise, recordedTaxPaise });
      const what = `bill of ${taxablePaise} made at ${made}%, rate now ${now}%`;
      assert.equal(formatTaxRateLabel(b.cgstBps), formatTaxRateLabel(made * 50), `CGST label: ${what}`);
      assert.equal(formatTaxRateLabel(b.sgstBps), formatTaxRateLabel(made * 50), `SGST label: ${what}`);
      assert.equal(b.cgstPaise + b.sgstPaise + b.otherTaxPaise, recordedTaxPaise, `tax total: ${what}`);
      assert.ok(Math.abs(b.cgstPaise - b.sgstPaise) <= 1, `equal halves: ${what}`);
      checks++;
    }
  }
}
// A bill whose saved tax is a paisa or two off its rate still shows the restaurant's own rate
const off = resolveInvoiceTaxBreakdown({ taxConfigs: gst(5), taxablePaise: 9900, recordedTaxPaise: 496 });
assert.equal(off.cgstBps, 250);
assert.equal(off.totalTaxPaise, 496);
// A bill without tax stays without tax
const none = resolveInvoiceTaxBreakdown({ taxConfigs: gst(18), taxablePaise: 9900, recordedTaxPaise: 0 });
assert.equal(none.cgstPaise + none.sgstPaise + none.otherTaxPaise, 0);
// Other tax set-ups (for example IGST) keep their own split
const igst = resolveInvoiceTaxBreakdown({ taxConfigs: [{ name: "IGST", rateBps: 1800 }], taxablePaise: 10000, recordedTaxPaise: 1800 });
assert.deepEqual([igst.cgstPaise, igst.sgstPaise, igst.otherTaxPaise], [0, 0, 1800]);
console.log(`GST change and old bills: ${checks + 3} checks passed`);
