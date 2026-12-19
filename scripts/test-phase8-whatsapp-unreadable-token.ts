/**
 * Phase 8: a WhatsApp access token that no key in the current key ring can decrypt must surface
 * as RECONNECT_REQUIRED (never CONNECTED), must not be used for sending, and must log once.
 *   npx tsx scripts/test-phase8-whatsapp-unreadable-token.ts
 * Uses throwaway test keys only.
 */
import assert from "assert";
import fs from "fs";
import path from "path";

async function main() {
  let n = 0;
  const ok = (m: string) => {
    n += 1;
    console.log(`  ✓ ${m}`);
  };
  console.log("=== Phase 8 unreadable WhatsApp token ===");

  // Encrypt under an "old" key ring, then switch to a new one that does not contain it.
  process.env.PAYMENT_ENCRYPTION_KEY = "test-only-old-key-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  delete process.env.RAZORPAY_KEY_SECRET;
  delete process.env.CLERK_SECRET_KEY;
  const enc = await import("../src/lib/encryption");
  const oldCipher = enc.encryptSecret("placeholder-token-1234");
  process.env.PAYMENT_ENCRYPTION_KEY = "test-only-new-key-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const currentCipher = enc.encryptSecret("EAAG-current-token");

  const { readStoredAccessToken } = await import("../src/lib/whatsapp-invoice");

  assert.deepStrictEqual(readStoredAccessToken(null), { token: null, unreadable: false });
  assert.deepStrictEqual(readStoredAccessToken(""), { token: null, unreadable: false });
  ok("no stored token -> not configured, not 'unreadable'");

  assert.deepStrictEqual(readStoredAccessToken(currentCipher), { token: "EAAG-current-token", unreadable: false });
  ok("token encrypted under the current key ring decrypts normally");

  assert.deepStrictEqual(readStoredAccessToken("legacy-plain-token"), { token: "legacy-plain-token", unreadable: false });
  ok("legacy plain (non-ciphertext) token still accepted as before");

  const errors: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => errors.push(a.map(String).join(" "));
  const r1 = readStoredAccessToken(oldCipher);
  const r2 = readStoredAccessToken(oldCipher);
  const r3 = readStoredAccessToken(oldCipher);
  console.error = orig;
  assert.deepStrictEqual(r1, { token: null, unreadable: true });
  assert.deepStrictEqual(r3, r2);
  ok("token encrypted under a retired key -> unreadable");
  assert.strictEqual(errors.filter((e) => e.includes("Decryption failed")).length, 1);
  assert.ok(!errors.some((e) => e.includes("placeholder-token-1234")), "plaintext never logged");
  ok("decrypt failure logged once per ciphertext (fingerprint only, no plaintext)");

  const src = fs.readFileSync(path.resolve(__dirname, "../src/lib/whatsapp-invoice.ts"), "utf8");
  assert.strictEqual((src.match(/stored\.unreadable \? "RECONNECT_REQUIRED"/g) || []).length, 2);
  assert.ok(/\?\s*"RECONNECT_REQUIRED"\s*:\s*hasCreds/.test(src));
  assert.strictEqual((src.match(/enabled: stored\.unreadable\s*\?\s*false/g) || []).length, 3);
  ok("all three resolver branches mark unreadable tokens RECONNECT_REQUIRED and disable sending");

  console.log(`\n${n} checks passed.`);
}

main().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
