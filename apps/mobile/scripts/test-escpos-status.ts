/**
 * Unit checks for the ESC/POS DLE EOT 4 status rule that decides when the mobile app may say PRINTED.
 *   npx tsx apps/mobile/scripts/test-escpos-status.ts
 */
import assert from "assert";
import { interpretPaperStatus } from "../src/lib/escpos-status";

let n = 0;
const ok = (m: string) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};

assert.strictEqual(interpretPaperStatus(null).status, "PRINT_REQUESTED");
assert.strictEqual(interpretPaperStatus(undefined).status, "PRINT_REQUESTED");
ok("no status reply -> PRINT_REQUESTED (sent, not confirmed), never PRINTED");

assert.strictEqual(interpretPaperStatus(0x12).status, "PRINTED");
ok("valid reply, paper present (0x12) -> PRINTED");

const near = interpretPaperStatus(0x12 | 0x0c);
assert.strictEqual(near.status, "PRINTED");
assert.strictEqual(near.paperNearEnd, true);
ok("paper near end (0x1E) -> PRINTED with low-paper warning");

assert.strictEqual(interpretPaperStatus(0x12 | 0x60).status, "FAILED");
assert.strictEqual(interpretPaperStatus(0x12 | 0x60 | 0x0c).status, "FAILED");
ok("paper end (0x72 / 0x7E) -> FAILED");

for (const junk of [0x00, 0xff, 0x01, 0x80, 0x10, 0x02]) {
  assert.notStrictEqual(interpretPaperStatus(junk).status, "PRINTED", `junk 0x${junk.toString(16)} must not be PRINTED`);
}
ok("bytes that are not a valid DLE EOT reply are never treated as PRINTED");

console.log(`\n${n} checks passed.`);
