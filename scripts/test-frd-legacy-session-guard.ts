/**
 * FRD-SEC-01: rule for honouring a legacy password session, plus wiring checks.
 *   npx tsx scripts/test-frd-legacy-session-guard.ts
 * Pure checks (no database or network). The end-to-end scenario against a real database is
 * scenario 18 of scripts/test-identity-tenant-outlet-rls-integration.ts.
 */
import assert from "assert";
import fs from "fs";
import path from "path";
import { decideClerkLink, isLegacySessionAllowedFor, legacySessionTrustEpoch } from "../src/lib/security/legacy-credentials";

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
assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, NEW), false);
ok("Clerk-linked account: a password session is refused whenever it was issued (the squatter's session)");

const viaClerk = { ...NEW, clk: "user_2abcClerk" };
assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, viaClerk), true);
assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, { ...OLD, clk: "user_2abcClerk" }), true);
assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, { ...NEW, clk: "user_other" }), false);
assert.strictEqual(isLegacySessionAllowedFor(nonClerk, viaClerk), false);
ok("a session issued after a Clerk sign-in works only while the row is bound to that Clerk user");

assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, {}), false);
assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, null), false);
assert.strictEqual(isLegacySessionAllowedFor(clerkLinked, { iat: Number.NaN }), false);
ok("Clerk-linked account: an empty or malformed token payload is refused");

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

// ---- decideClerkLink: the single rule for tying a Clerk identity to an existing user row ----
{
  type Row = { id: string; clerkId: string | null };
  const unbound: Row = { id: "r1", clerkId: null };
  const marker: Row = { id: "r2", clerkId: "$2b$10$" + "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0" };
  const mine: Row = { id: "r3", clerkId: "user_me" };
  const theirs: Row = { id: "r4", clerkId: "user_other" };
  const d = (byClerkId: Row | null, byEmail: Row | null, emailVerified: boolean) =>
    decideClerkLink({ byClerkId, byEmail, clerkUserId: "user_me", emailVerified });

  assert.deepStrictEqual(d(mine, null, false), { action: "use", user: mine });
  assert.deepStrictEqual(d(mine, theirs, false), { action: "use", user: mine }, "the row bound to this Clerk user wins over an email match");
  assert.deepStrictEqual(d(null, null, true), { action: "create" });
  assert.deepStrictEqual(d(null, mine, false), { action: "use", user: mine });
  ok("decideClerkLink: bound-to-me rows are used (by Clerk id first), no row means create");

  assert.deepStrictEqual(d(null, theirs, true), { action: "refuse", reason: "BOUND_TO_OTHER_CLERK_USER", user: theirs });
  assert.deepStrictEqual(d(null, theirs, false), { action: "refuse", reason: "BOUND_TO_OTHER_CLERK_USER", user: theirs });
  ok("decideClerkLink: a row bound to ANOTHER Clerk user is never adopted, even with a verified email");

  assert.deepStrictEqual(d(null, unbound, false), { action: "refuse", reason: "EMAIL_NOT_VERIFIED", user: unbound });
  assert.deepStrictEqual(d(null, marker, false), { action: "refuse", reason: "EMAIL_NOT_VERIFIED", user: marker });
  assert.deepStrictEqual(d(null, unbound, true), { action: "link", user: unbound });
  assert.deepStrictEqual(d(null, marker, true), { action: "link", user: marker });
  ok("decideClerkLink: an unbound row (or legacy bcrypt marker) is linked only for a verified email");
}
const hook = read("src/app/api/webhooks/clerk/route.ts");
const staffCb = read("src/app/staff/auth-callback/route.ts");
const accept = read("src/app/api/staff/invitations/accept/route.ts");
for (const [name, src] of [["webhook", hook], ["staff callback", staffCb], ["invitation acceptance", accept]] as const) {
  assert.ok(src.includes("decideClerkLink("), `${name} must use decideClerkLink`);
  assert.ok(/passwordHash:\s*null/.test(src), `${name} must clear the stored password when linking`);
  assert.ok(!/findFirst\(\{\s*where:\s*\{\s*OR:/.test(src), `${name} must not look up a user by "clerk id OR email"`);
}
ok("webhook, staff callback and invitation acceptance use the rule, clear the password on link, and no longer match by 'clerk id OR email'");

assert.ok(/isPlatformAdmin:\s*false\s*\}/.test(read("src/app/app/layout.tsx")), "app layout: a legacy session must not carry platform-admin rights");
assert.ok(/if \(!userId\) \{\s*clerkUserId = null;/.test(staffCb), "staff callback: a refused Clerk ID must not be used with another session");
ok("app layout drops platform-admin rights from legacy sessions; the staff callback drops a refused Clerk ID");

console.log(`\nlegacy session guard: ${n} checks passed`);
