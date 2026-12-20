/**
 * FRD-SEC-01: rule for honouring a legacy password session, plus wiring checks.
 *   npx tsx scripts/test-frd-legacy-session-guard.ts
 * Pure checks (no database or network). The end-to-end scenario against a real database is
 * scenario 18 of scripts/test-identity-tenant-outlet-rls-integration.ts.
 */
import assert from "assert";
import fs from "fs";
import path from "path";
import { isLegacySessionAllowedFor, legacySessionTrustEpoch } from "../src/lib/security/legacy-credentials";

let n = 0;
const ok = (m: string) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};
const read = (p: string) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

const EPOCH = 1_800_000_000;
const OLD = { iat: EPOCH - 10 };
const NEW = { iat: EPOCH + 10 };
const nonClerk = { clerkId: null };
const bcryptMarker = { clerkId: "$2b$10$" + "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0" }; // 7 + 53 = a 60-char bcrypt hash
const clerkLinked = { clerkId: "user_2abcClerk" };

delete process.env.RESTRONEX_BUILD_EPOCH;
assert.strictEqual(legacySessionTrustEpoch(), 0);
assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, OLD), true);
ok("no build epoch (test scripts, not a Next build): cutoff not enforced");

process.env.RESTRONEX_BUILD_EPOCH = String(EPOCH);
assert.strictEqual(legacySessionTrustEpoch(), EPOCH);
assert.strictEqual(isLegacySessionAllowedFor(null, NEW), false);
assert.strictEqual(isLegacySessionAllowedFor(undefined, NEW), false);
ok("no user row: refused");

assert.strictEqual(isLegacySessionAllowedFor(nonClerk, OLD), true);
assert.strictEqual(isLegacySessionAllowedFor(nonClerk, undefined), true);
assert.strictEqual(isLegacySessionAllowedFor(bcryptMarker, OLD), true);
ok("non-Clerk legacy accounts (including a bcrypt marker stored in clerkId): old and new sessions work, unchanged");

assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, OLD), false);
assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, { iat: EPOCH - 1 }), false);
ok("Clerk-linked account: a session issued before the build is refused (the squatter's session)");

assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, NEW), true);
assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, { iat: EPOCH }), true);
ok("Clerk-linked account: a session issued at/after the build (Clerk-verified staff flows) is honoured");

assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, {}), false);
assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, null), false);
assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, { iat: Number.NaN }), false);
ok("Clerk-linked account: a token with no usable issue time is refused");

for (const bad of ["abc", "-5", "0", "NaN"]) {
  process.env.RESTRONEX_BUILD_EPOCH = bad;
  assert.strictEqual(legacySessionTrustEpoch(), 0, `epoch "${bad}" treated as unset`);
}
delete process.env.RESTRONEX_BUILD_EPOCH;
ok("malformed epoch values are treated as unset, never as a huge cutoff");

assert.ok(/env:\s*\{\s*RESTRONEX_BUILD_EPOCH:\s*String\(Math\.floor\(Date\.now\(\)\s*\/\s*1000\)\)/.test(read("next.config.ts")));
ok("next.config.ts bakes the build time into the bundle at `next build`");

for (const f of ["src/lib/auth.ts", "src/app/app/layout.tsx", "src/app/staff/auth-callback/route.ts"]) {
  assert.ok(/isLegacySessionAllowedFor\(dbUser,\s*decoded\)/.test(read(f)), `${f} must pass the decoded token to the guard`);
}
ok("all three places that accept a legacy session apply the rule (getSession, app layout fallback, staff callback)");

const signUp = read("src/app/api/auth/sign-up/route.ts");
assert.ok(signUp.includes("status: 410") && !/createSession|bcrypt|user\.create/.test(signUp));
const signIn = read("src/app/api/auth/sign-in/route.ts");
assert.ok(/effectiveClerkId\(user\.clerkId\)/.test(signIn));
const auth = read("src/lib/auth.ts");
assert.ok(/passwordHash:\s*null/.test(auth));
ok("sign-up is closed (410), password sign-in refuses Clerk-linked accounts, linking clears any stored password hash");

console.log(`\nlegacy session guard: ${n} checks passed`);
