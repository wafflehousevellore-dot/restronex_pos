/**
 * Phase 56 — Critical Security Remediation regression tests.
 *
 * Runs without a database or network. Covers:
 *   C1  JWT fail-closed / no hardcoded fallback secret
 *   C2  legacy credential helpers + source guards (no pwHash in clerkId/audit)
 *   C3  open-redirect / XSS sanitizer
 *   C4  legacy JWT never returned in sign-in JSON
 *   C5  verify-payment requires authentication and binds the order
 *   C6  rate-limit key derivation
 *   C7  CSRF origin/sec-fetch enforcement
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import jwt from "jsonwebtoken";
import { NextRequest } from "next/server";

import { sanitizeNextPath, escapeHtml } from "../src/lib/security/safe-redirect";
import { isLegacyPasswordMarker, effectiveClerkId } from "../src/lib/security/legacy-credentials";
import { signLegacySession, verifyLegacySession, getJwtSecret } from "../src/lib/security/jwt";
import { enforceCsrf, hasCookieSession } from "../src/lib/security/csrf";
import { authRateLimitKeys, getClientIp, hashRateLimitKey, retryAfterSeconds } from "../src/lib/rate-limit";
import { signInvoiceAccessToken, verifyInvoiceAccessToken } from "../src/lib/invoice-storage";
import {
  getOrgCookieOptions,
  getPreferenceCookieOptions,
  getSessionCookieOptions,
} from "../src/lib/auth";

const ROOT = path.resolve(__dirname, "..");
const OLD_FALLBACK_SECRET = "dev-jwt-secret-change-in-production-32chars!!";

let passed = 0;
let failed = 0;

function check(name: string, fn: () => void | Promise<void>) {
  return (async () => {
    try {
      await fn();
      passed += 1;
      console.log(`  ✓ ${name}`);
    } catch (err: any) {
      failed += 1;
      console.error(`  ✗ ${name}: ${err?.message || err}`);
    }
  })();
}

function readSource(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

async function main() {
  console.log("==================================================");
  console.log("  Phase 56 Critical Security Regression Tests");
  console.log("==================================================");

  // ---------------------------------------------------------------- C3 + XSS
  await check("C3: rejects absolute, protocol-relative and scheme payloads", () => {
    for (const evil of [
      "https://evil.example/phish",
      "//evil.example/phish",
      "///evil.example",
      "/\\evil.example",
      "/javascript:alert(1)",
      "javascript:alert(1)",
      "data:text/html;base64,AAAA",
      "/\r\nSet-Cookie: x=y",
      "/app\u0000dashboard",
    ]) {
      assert.equal(
        sanitizeNextPath(evil, "/app/dashboard"),
        "/app/dashboard",
        `expected fallback for ${JSON.stringify(evil)}`
      );
    }
  });

  await check("C3: preserves safe same-origin relative paths", () => {
    assert.equal(sanitizeNextPath("/app/dashboard"), "/app/dashboard");
    assert.equal(sanitizeNextPath("/app/dashboard?tab=orders&x=1"), "/app/dashboard?tab=orders&x=1");
    assert.equal(sanitizeNextPath("/app/organization#step-2"), "/app/organization#step-2");
    assert.equal(sanitizeNextPath(undefined, "/app/dashboard"), "/app/dashboard");
    assert.equal(sanitizeNextPath("https://evil.example", "/sign-in"), "/sign-in");
  });

  await check("C3: HTML escaping neutralises markup/attribute break-outs", () => {
    const escaped = escapeHtml(`"><script>alert(1)</script>`);
    assert.ok(!escaped.includes("<script>"));
    assert.ok(escaped.includes("&lt;script&gt;"));
    assert.ok(escaped.includes("&quot;"));
  });

  // ---------------------------------------------------------------------- C1
  await check("C1: missing/short JWT_SECRET fails closed (sign throws, verify null)", () => {
    const previous = process.env.JWT_SECRET;
    try {
      delete process.env.JWT_SECRET;
      assert.equal(getJwtSecret(), null);
      assert.throws(() => signLegacySession({ sub: "user_1" }), /JWT_SECRET_MISSING/);
      assert.equal(verifyLegacySession("any.token.value"), null);

      process.env.JWT_SECRET = "short";
      assert.equal(getJwtSecret(), null);
      assert.throws(() => signLegacySession({ sub: "user_1" }), /JWT_SECRET_MISSING/);
    } finally {
      if (previous === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previous;
    }
  });

  await check("C1: tokens forged with the old hardcoded secret are rejected", () => {
    const previous = process.env.JWT_SECRET;
    try {
      process.env.JWT_SECRET = "phase56-test-secret-with-at-least-32-characters";
      const forged = jwt.sign({ sub: "attacker" }, OLD_FALLBACK_SECRET, { expiresIn: "1h" });
      assert.equal(verifyLegacySession(forged), null);

      const genuine = signLegacySession({ sub: "real_user" });
      assert.equal(verifyLegacySession(genuine)?.sub, "real_user");
      assert.equal(verifyLegacySession(genuine.slice(0, -2) + "xx"), null);
    } finally {
      if (previous === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previous;
    }
  });

  await check("C1: source no longer contains the hardcoded fallback secret", () => {
    for (const rel of [
      "src/lib/auth.ts",
      "src/app/app/layout.tsx",
      "src/app/staff/auth-callback/route.ts",
      "src/lib/cloudflare/r2-storage.ts",
      "scripts/test-full-e2e.ts",
    ]) {
      assert.ok(
        !readSource(rel).includes(OLD_FALLBACK_SECRET),
        `${rel} still contains the hardcoded JWT fallback`
      );
    }
  });

  // ---------------------------------------------------------------------- C2
  await check("C2: legacy bcrypt markers are never treated as Clerk IDs", () => {
    const bcrypt = "$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy";
    assert.equal(isLegacyPasswordMarker(bcrypt), true);
    assert.equal(effectiveClerkId(bcrypt), null);
    assert.equal(isLegacyPasswordMarker("user_2abcClerkId"), false);
    assert.equal(effectiveClerkId("user_2abcClerkId"), "user_2abcClerkId");
    assert.equal(effectiveClerkId(null), null);
  });

  await check("C2: legacy sign-up writes no credentials at all (disabled, FRD-SEC-01)", () => {
    const src = readSource("src/app/api/auth/sign-up/route.ts");
    assert.ok(!src.includes("pwHash"), "sign-up still writes pwHash");
    assert.ok(!src.includes("hash.slice(0, 20)"), "sign-up still stores hash prefix in clerkId");
    // Stronger than the Phase 56 rule (hash only in passwordHash): unverified password
    // registration enabled an account takeover, so the route must create nothing.
    assert.ok(!/bcrypt|passwordHash|user\.create|createSession/.test(src), "sign-up must not create users or sessions");
    assert.ok(src.includes("status: 410"), "sign-up must answer 410 Gone");
  });

  await check("C2: audit sanitizers redact hash/password fields", () => {
    for (const rel of ["src/app/api/staff/activity/route.ts", "src/app/api/reports/audit/route.ts"]) {
      const src = readSource(rel);
      assert.ok(/"hash"/.test(src), `${rel} does not redact hash-like keys`);
    }
  });

  // ---------------------------------------------------------------------- C4
  await check("C4: sign-in JSON must not expose the session token", () => {
    const src = readSource("src/app/api/auth/sign-in/route.ts");
    assert.ok(!/\btoken\s*:\s*token\b/.test(src), "sign-in still returns token in JSON");
    assert.ok(!/\n\s*token,\s*\n/.test(src), "sign-in JSON still embeds token shorthand");
    assert.ok(src.includes("HttpOnly") || src.includes("httpOnly"), "cookie flags missing");
  });

  await check("C4: sign-in HTML response no longer interpolates next into HTML/JS", () => {
    const src = readSource("src/app/api/auth/sign-in/route.ts");
    assert.ok(!src.includes('window.location.href="${nextUrl}"'));
    assert.ok(!src.includes('http-equiv="refresh"'));
    assert.ok(src.includes("NextResponse.redirect"));
  });

  // ---------------------------------------------------------------------- C5
  await check("C5: Razorpay signature binds order+payment and rejects tampering/replay", async () => {
    process.env.RAZORPAY_KEY_SECRET = "phase56_razorpay_test_secret";
    const { verifyPaymentSignature } = await import("../src/lib/razorpay");
    const crypto = await import("node:crypto");
    const sign = (order: string, payment: string) =>
      crypto.createHmac("sha256", "phase56_razorpay_test_secret").update(`${order}|${payment}`).digest("hex");

    const orderA = "order_phase56_A";
    const orderB = "order_phase56_B";
    const paymentA = "pay_phase56_A";
    const valid = sign(orderA, paymentA);

    assert.equal(
      verifyPaymentSignature({ razorpay_order_id: orderA, razorpay_payment_id: paymentA, razorpay_signature: valid }),
      true
    );
    // Replaying a signature from order A against order B must fail.
    assert.equal(
      verifyPaymentSignature({ razorpay_order_id: orderB, razorpay_payment_id: paymentA, razorpay_signature: valid }),
      false
    );
    // Replaying with a different payment id must fail.
    assert.equal(
      verifyPaymentSignature({ razorpay_order_id: orderA, razorpay_payment_id: "pay_phase56_OTHER", razorpay_signature: valid }),
      false
    );
    // Tampered signature must fail.
    assert.equal(
      verifyPaymentSignature({
        razorpay_order_id: orderA,
        razorpay_payment_id: paymentA,
        razorpay_signature: valid.slice(0, -1) + (valid.endsWith("a") ? "b" : "a"),
      }),
      false
    );
  });

  await check("C5: verify-payment requires auth and binds the Razorpay order", () => {
    const src = readSource("src/app/api/verify-payment/route.ts");
    assert.ok(src.includes("getSession()"), "verify-payment must require a session");
    assert.ok(src.includes("orders.fetch"), "verify-payment must fetch the order server-side");
    assert.ok(src.includes("orderOwnerId") && src.includes("userId"), "verify-payment must bind order owner");
    assert.ok(src.includes("verifyOrderPaymentViaRazorpayApi"), "verify-payment must re-verify amount/status");
    assert.ok(!src.includes("request.userId") && !src.includes("body.userId"), "must not trust client userId");
  });

  // ---------------------------------------------------------------------- C6
  await check("C6: rate-limit keys are hashed and scoped by IP + identity", () => {
    const keys = authRateLimitKeys({ ip: "203.0.113.9", email: "User@Example.com ", scope: "signin" });
    assert.equal(keys.ipKey, "signin:ip:203.0.113.9");
    assert.equal(keys.identityKey, "signin:id:user@example.com");

    const h1 = hashRateLimitKey("signin:ip:203.0.113.9");
    const h2 = hashRateLimitKey("signin:ip:203.0.113.9");
    assert.equal(h1, h2);
    assert.match(h1, /^[a-f0-9]{64}$/);
    assert.ok(!h1.includes("203.0.113.9"), "raw IP must not appear in the bucket key");
  });

  await check("C6: Retry-After is never below 1 second", () => {
    const now = Date.now();
    assert.equal(retryAfterSeconds({ allowed: false, limit: 1, remaining: 0, resetAt: new Date(now - 5000) }, now), 1);
    assert.equal(retryAfterSeconds({ allowed: false, limit: 1, remaining: 0, resetAt: new Date(now + 2500) }, now), 3);
  });

  await check("C6: auth routes are rate-limited", () => {
    const rateLimitSrc = readSource("src/lib/rate-limit.ts");
    assert.ok(rateLimitSrc.includes("429"), "rate-limit helper must return 429");
    // Sign-in still accepts passwords for legacy non-Clerk users, so it must stay rate-limited.
    for (const rel of ["src/app/api/auth/sign-in/route.ts"]) {
      const src = readSource(rel);
      assert.ok(src.includes("checkRateLimit"), `${rel} is not rate-limited`);
      assert.ok(
        src.includes("429") || src.includes("buildRateLimitErrorResponse"),
        `${rel} does not return 429`
      );
    }
    // Sign-up no longer does any work (no lookups, no writes), so nothing there needs limiting;
    // assert it really is inert rather than dropping the check.
    const signUp = readSource("src/app/api/auth/sign-up/route.ts");
    assert.ok(!/withRlsTransaction|prisma|findUnique|bcrypt/.test(signUp), "sign-up must be inert (no DB or hashing work)");
  });

  // ---------------------------------------------------------------------- C7
  await check("C7: cross-site cookie mutations are rejected", () => {
    const req = new NextRequest("https://app.restronex.in/api/outlets", {
      method: "POST",
      headers: {
        cookie: "restronex_session=abc",
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      },
    });
    assert.equal(hasCookieSession(req), true);
    assert.equal(enforceCsrf(req)?.status, 403);
  });

  await check("C7: same-origin cookie mutations pass", () => {
    const req = new NextRequest("https://app.restronex.in/api/outlets", {
      method: "POST",
      headers: {
        cookie: "restronex_session=abc",
        origin: "https://app.restronex.in",
        "sec-fetch-site": "same-origin",
        host: "app.restronex.in",
      },
    });
    assert.equal(enforceCsrf(req), null);
  });

  await check("C7: bearer-only and safe-method requests are untouched", () => {
    const bearerPost = new NextRequest("https://app.restronex.in/api/outlets", {
      method: "POST",
      headers: { authorization: "Bearer android-token", origin: "https://evil.example" },
    });
    assert.equal(enforceCsrf(bearerPost), null, "bearer clients must not be blocked");

    const cookieGet = new NextRequest("https://app.restronex.in/api/outlets", {
      method: "GET",
      headers: { cookie: "restronex_session=abc", origin: "https://evil.example" },
    });
    assert.equal(enforceCsrf(cookieGet), null, "safe methods must not be blocked");
  });

  await check("C7: another site cannot sign a visitor in to its own account", () => {
    const signIn = (headers: Record<string, string>) =>
      enforceCsrf(new NextRequest("https://app.restronex.in/api/auth/sign-in", { method: "POST", headers: { host: "app.restronex.in", ...headers } }));
    assert.equal(signIn({ origin: "https://evil.example" })?.status, 403);
    assert.equal(signIn({ "sec-fetch-site": "cross-site" })?.status, 403);
    assert.equal(signIn({ origin: "https://app.restronex.in", "sec-fetch-site": "same-origin" }), null);
    assert.equal(signIn({}), null, "non-browser clients are unaffected");
  });

  await check("C7: signed webhook endpoints are exempt", () => {
    const req = new NextRequest("https://app.restronex.in/api/webhooks/razorpay", {
      method: "POST",
      headers: { cookie: "restronex_session=abc", origin: "https://evil.example" },
    });
    assert.equal(enforceCsrf(req), null);
  });

  await check("C7: cookie request with no provenance is rejected", () => {
    const req = new NextRequest("https://app.restronex.in/api/outlets", {
      method: "POST",
      headers: { cookie: "restronex_session=abc", host: "app.restronex.in" },
    });
    assert.equal(enforceCsrf(req)?.status, 403);
  });

  await check("C7: proxy wires CSRF enforcement", () => {
    const src = readSource("src/proxy.ts");
    assert.ok(src.includes("enforceCsrf"), "proxy does not call enforceCsrf");
  });

  // ---------------------------------------------------------------------- Phase 56C
  await check("C1 (56C): invoice signing fails closed without INVOICE_SIGNING_SECRET", () => {
    const prevInv = process.env.INVOICE_SIGNING_SECRET;
    const prevClerk = process.env.CLERK_SECRET_KEY;
    const prevJwt = process.env.JWT_SECRET;
    try {
      delete process.env.INVOICE_SIGNING_SECRET;
      process.env.CLERK_SECRET_KEY = "sk_test_unrelated_secret_should_not_be_used";
      process.env.JWT_SECRET = "unrelated-jwt-secret-should-not-be-used-32";

      assert.throws(() => signInvoiceAccessToken("tenant_1", "INV-1"), /INVOICE_SIGNING_SECRET_MISSING/);
      assert.equal(verifyInvoiceAccessToken("tenant_1", "INV-1", String(Math.floor(Date.now() / 1000) + 60), "abc"), false);

      process.env.INVOICE_SIGNING_SECRET = "short";
      assert.throws(() => signInvoiceAccessToken("tenant_1", "INV-1"), /INVOICE_SIGNING_SECRET_MISSING/);

      process.env.INVOICE_SIGNING_SECRET = "phase56c-dedicated-invoice-secret-32chars!!";
      const { exp, sig } = signInvoiceAccessToken("tenant_1", "INV-1");
      assert.equal(verifyInvoiceAccessToken("tenant_1", "INV-1", String(exp), sig), true);
      assert.equal(verifyInvoiceAccessToken("tenant_2", "INV-1", String(exp), sig), false);
    } finally {
      if (prevInv !== undefined) process.env.INVOICE_SIGNING_SECRET = prevInv;
      else delete process.env.INVOICE_SIGNING_SECRET;
      if (prevClerk !== undefined) process.env.CLERK_SECRET_KEY = prevClerk;
      else delete process.env.CLERK_SECRET_KEY;
      if (prevJwt !== undefined) process.env.JWT_SECRET = prevJwt;
      else delete process.env.JWT_SECRET;
    }
  });

  await check("C3 (56C): owner signup and staff auth-callback sanitize next", () => {
    const ownerSignup = readSource("src/app/owner/signup/page.tsx");
    assert.ok(ownerSignup.includes("sanitizeNextPath"), "owner/signup must sanitize next");
    const staffCallback = readSource("src/app/staff/auth-callback/route.ts");
    assert.ok(staffCallback.includes("sanitizeNextPath"), "staff/auth-callback must sanitize next");
    assert.ok(!staffCallback.includes("destination = nextParam ||"), "raw nextParam must not be assigned");
  });

  await check("C3: every sign-in and sign-up page sanitizes next", () => {
    for (const rel of [
      "src/app/owner/login/page.tsx",
      "src/app/owner/signup/page.tsx",
      "src/app/staff/login/page.tsx",
      "src/app/(marketing)/sign-in/[[...rest]]/page.tsx",
      "src/app/(marketing)/sign-up/[[...rest]]/page.tsx",
    ]) {
      const src = readSource(rel);
      const reads = src.match(/\.get\("next"\)/g) ?? [];
      const sanitized = src.match(/sanitizeNextPath\(\s*\w+\.get\("next"\)/g) ?? [];
      assert.ok(reads.length > 0 && reads.length === sanitized.length, `${rel} uses next without sanitizeNextPath`);
    }
    for (const evil of ["/\t/evil.example", "/app/..//evil.example", "%2F%2Fevil.example", "https:%2F%2Fevil.example", "JaVaScRiPt:alert(1)"]) {
      assert.equal(sanitizeNextPath(evil, "/app/auth-callback"), "/app/auth-callback", JSON.stringify(evil));
    }
    for (const ok of ["/checkout?plan=growth&cycle=YEARLY&outlets=2", "/app/pos", "/get-started?plan=growth", "/staff/accept-invitation?token=abc"]) {
      assert.equal(sanitizeNextPath(ok, "/app/auth-callback"), ok);
    }
  });

  await check("C6 (56C): public routes and webhooks wire checkRateLimit", () => {
    for (const rel of [
      "src/app/api/demo-requests/route.ts",
      "src/app/api/feedback/route.ts",
      "src/app/api/checkout/validate-coupon/route.ts",
      "src/app/api/qr/[token]/route.ts",
      "src/app/api/webhooks/razorpay/route.ts",
      "src/app/api/webhooks/phonepe/route.ts",
    ]) {
      const src = readSource(rel);
      assert.ok(src.includes("checkRateLimit"), `${rel} is missing checkRateLimit`);
    }
  });

  await check("C6 (56C): getClientIp ignores untrusted x-forwarded-for in production", () => {
    const prevEnv = process.env.NODE_ENV;
    const prevTrust = process.env.TRUST_PROXY_HEADERS;
    const prevVercel = process.env.VERCEL;
    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = "production";
      delete process.env.TRUST_PROXY_HEADERS;
      delete process.env.VERCEL;
      const spoofed = getClientIp({
        headers: new Headers({ "x-forwarded-for": "1.2.3.4" }),
      });
      assert.equal(spoofed, "unknown");
      const vercel = getClientIp({
        headers: new Headers({ "x-forwarded-for": "1.2.3.4", "x-vercel-forwarded-for": "203.0.113.42" }),
      });
      assert.equal(vercel, "203.0.113.42");
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
      if (prevTrust !== undefined) process.env.TRUST_PROXY_HEADERS = prevTrust;
      else delete process.env.TRUST_PROXY_HEADERS;
      if (prevVercel !== undefined) process.env.VERCEL = prevVercel;
      else delete process.env.VERCEL;
    }
  });

  await check("C7 (56C): session and preference cookie options are consistent", () => {
    const httpsSess = getSessionCookieOptions(true);
    assert.equal(httpsSess.httpOnly, true);
    assert.equal(httpsSess.secure, true);
    assert.equal(httpsSess.sameSite, "none");
    assert.equal((httpsSess as any).partitioned, true);

    const httpSess = getSessionCookieOptions(false);
    assert.equal(httpSess.httpOnly, true);
    assert.equal(httpSess.secure, false);
    assert.equal(httpSess.sameSite, "lax");

    const httpsOrg = getOrgCookieOptions(true);
    assert.equal(httpsOrg.secure, true);
    assert.equal(httpsOrg.sameSite, "none");

    const httpsPref = getPreferenceCookieOptions(true);
    assert.equal(httpsPref.secure, true);
    assert.equal(httpsPref.sameSite, "lax");

    for (const rel of ["src/app/api/auth/sign-in/route.ts"]) {
      const src = readSource(rel);
      assert.ok(src.includes("getSessionCookieOptions"), `${rel} must use getSessionCookieOptions`);
      assert.ok(src.includes("getPreferenceCookieOptions"), `${rel} must use getPreferenceCookieOptions`);
    }
    // Legacy sign-up is disabled (FRD-SEC-01): it must not set any cookie at all.
    const signUp = readSource("src/app/api/auth/sign-up/route.ts");
    assert.ok(!/cookies\.set|Set-Cookie/i.test(signUp), "disabled sign-up must not set cookies");
  });

  console.log("==================================================");
  console.log(`Results: ${passed} passed, ${failed} failed`);
  console.log("==================================================");
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("PHASE56_SECURITY_TEST_FAILED:", err);
  process.exit(1);
});
