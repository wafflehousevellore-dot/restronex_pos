/** Spreadsheet cells that cannot run as formulas, and what one table QR order may contain. */
import assert from "node:assert/strict";
import { csvCell, fromCsvCell, toCsv } from "../src/lib/csv";
import { QR_MAX_DISHES, QR_MAX_PER_DISH, qrOrderSchema } from "../src/lib/qr-order-limits";

for (const bad of ['=HYPERLINK("http://x","y")', "+cmd|' /C calc'!A0", "-2+3", "@SUM(A1)", "  =1+1", "\t=1", "\uFF1D1+1"]) {
  assert.ok(csvCell(bad).startsWith(`"'`), `${JSON.stringify(bad)} is made harmless`);
}
for (const fine of ["Rahul", "157.50", "-20.00", "+91 98765 43210", "9876500001", "12.5%", "a=b"]) {
  assert.equal(csvCell(fine), `"${fine}"`, `${fine} is left as it is`);
}
assert.equal(csvCell('5" plate, large'), '"5"" plate, large"');
assert.equal(csvCell(null), '""');
assert.equal(csvCell(0), '"0"');
assert.equal(toCsv(["A", "B"], [["x", -5]]), '"A","B"\n"x","-5"');
assert.equal(fromCsvCell("'-Special"), "-Special");
assert.equal(fromCsvCell("'Tis"), "'Tis");
console.log("PASS spreadsheet cells");

const item = (x = {}) => ({ menuItemId: "m1", quantity: 1, ...x });
const ok = (body: unknown) => qrOrderSchema.safeParse(body).success;
assert.ok(ok({ items: [item()] }));
assert.ok(ok({ items: [item({ quantity: QR_MAX_PER_DISH, selectedAddons: [{ optionId: "o" }] })], customerName: "", customerPhone: null, notes: "Less spicy", whatsappConsent: false }));
assert.equal((qrOrderSchema.parse({ items: [item({ selectedAddons: [{ optionId: "o" }], extra: 1 })] }).items[0] as any).selectedAddons[0].optionId, "o");
for (const quantity of [0, -5, 1.5, QR_MAX_PER_DISH + 1, 999999999, "2", null, NaN]) assert.ok(!ok({ items: [item({ quantity })] }), `quantity ${quantity} refused`);
assert.ok(!ok({ items: Array.from({ length: QR_MAX_DISHES / QR_MAX_PER_DISH + 1 }, () => item({ quantity: QR_MAX_PER_DISH })) }), "too many dishes together");
for (const body of [null, [], {}, { items: [] }, { items: "x" }, { items: [null] }]) assert.ok(!ok(body), `${JSON.stringify(body)} refused`);
for (const extra of [{ customerName: { a: 1 } }, { customerName: "x".repeat(81) }, { notes: "x".repeat(501) }, { customerPhone: 98765 }]) assert.ok(!ok({ items: [item()], ...extra }));
console.log("PASS table QR order limits");
