/**
 * FRD-SEC-02: same-origin print windows (table tent, KOT/bill, purchase order) must escape every
 * staff-editable value; a table area like `<img src=x onerror=...>` must not become markup.
 *   npx tsx scripts/test-frd-print-window-escaping.ts
 */
import assert from "assert";
import fs from "fs";
import path from "path";
import { escapeHtml } from "../src/lib/html-escape";

let n = 0;
const ok = (m: string) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

const payload = `<img src=x onerror="fetch('/api/staff')">'&`;
const out = escapeHtml(payload);
assert.ok(!/[<>"']/.test(out), "no raw markup characters survive");
assert.strictEqual(out, "&lt;img src=x onerror=&quot;fetch(&#39;/api/staff&#39;)&quot;&gt;&#39;&amp;");
assert.strictEqual(escapeHtml(null), "");
assert.strictEqual(escapeHtml(12), "12");
ok("escapeHtml neutralises tags, quotes and ampersands; handles null and numbers");

// Every ${...} inside a document.write template must be escaped, formatted money, a literal
// ternary of constant strings, a date, the QR svg, or a nested template that is itself checked.
const files = [
  "src/components/app/tables/TableQrModal.tsx",
  "src/components/app/tables/TablesClient.tsx",
  "src/components/app/inventory/PurchaseOrderManager.tsx",
];
const allowed = [
  /^escapeHtml\(/,
  /^formatINR\(/,
  /^new Date\(/,
  /^printContent\.querySelector\("svg"\)\?\.outerHTML/,
  /^type === "(KOT|BILL)"\s*\?\s*(`|"[^"]*"\s*:\s*(escapeHtml\(|"))/,
  /^table\.waiterName \? `<div>WAITER: \$\{escapeHtml\(/,
  /^po\.expectedDeliveryDate \? `<div>Expected Delivery: \$\{escapeHtml\(/,
  /^items\s*\.map/,
  /^\(po\.items \|\| \[\]\)\.map/,
];
for (const f of files) {
  const src = fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const start = src.indexOf("document.write(`");
  assert.ok(start > 0, `${f}: print template found`);
  const end = src.indexOf("`);", start);
  const tpl = src.slice(start, end);
  const exprs = [...tpl.matchAll(/\$\{\s*([\s\S]*?)\}/g)].map((m) => m[1].trim());
  const bad = exprs.filter((e) => !allowed.some((re) => re.test(e)) && !/^"[^"]*"$/.test(e));
  assert.deepStrictEqual(bad, [], `${f}: unescaped interpolations: ${JSON.stringify(bad)}`);
  ok(`${path.basename(f)}: ${exprs.length} interpolations, all escaped or constant`);
}

console.log(`\nprint window escaping: ${n} checks passed`);
