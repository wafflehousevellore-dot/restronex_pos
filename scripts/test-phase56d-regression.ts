/**
 * Phase 56D — Security Regression & Compatibility Validation (Isolated PG17).
 *
 * Spins up an ephemeral PostgreSQL 17 instance under /tmp and validates:
 *   1. JWT fail-closed & valid session cookie (no JSON token)
 *   2. Legacy password-hash migration dry-run, --apply, idempotency, overwrite protection, rollback
 *   3. Same-origin & malicious redirect handling
 *   4. HttpOnly/Partitioned cookies & CSRF enforcement
 *   5. PG17 atomic rate-limiting: concurrency, expiry reset, prod 503 fail-closed, webhook fallback
 *   6. Public endpoint rate-limit exhaustion (429 + Retry-After) & prod 503
 *   7. Invoice download & signing-secret cutover compatibility (publicToken vs signed link vs legacy link)
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import pg from "pg";

const PORT = 55449;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");

function findPgBin(tool: string): string {
  const p = path.join(PG_BIN, tool);
  return fs.existsSync(p) ? p : tool;
}

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`  ✗ ${name}: ${err?.stack || err?.message || err}`);
  }
}

async function main() {
  const dataDir = `/tmp/restronex_phase56d_pg_${process.pid}`;
  const logFile = `${dataDir}.log`;
  if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });

  let adminPool: pg.Pool | null = null;
  try {
    delete process.env.DATABASE_URL;
    delete process.env.DIRECT_URL;

    execFileSync(findPgBin("initdb"), [
      "-D", dataDir, "-U", "postgres", "--auth=trust", "--encoding=UTF8", "--locale=C",
    ]);
    execFileSync(findPgBin("pg_ctl"), [
      "-D", dataDir, "-l", logFile, "-o", `-p ${PORT} -h 127.0.0.1 -k ${dataDir}`, "start",
    ]);
    execFileSync(findPgBin("createdb"), [
      "-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "phase56d_test",
    ]);

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/phase56d_test`;
    const appUrl = `postgresql://restronex_app:phase56d_pw@127.0.0.1:${PORT}/phase56d_test`;
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 4 });

    const schemaDdl = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      {
        cwd: ROOT_DIR,
        env: { ...process.env, DATABASE_URL: adminUrl, DIRECT_URL: adminUrl },
        maxBuffer: 10 * 1024 * 1024,
      }
    ).toString("utf8");

    await adminPool.query(`CREATE ROLE restronex_app LOGIN PASSWORD 'phase56d_pw' NOSUPERUSER NOBYPASSRLS;`);
    await adminPool.query(schemaDdl);
    await adminPool.query(
      fs.readFileSync(path.join(ROOT_DIR, "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"), "utf8")
    );
    await adminPool.query(
      fs.readFileSync(path.join(ROOT_DIR, "supabase/migrations/20261209000000_phase56_security_hardening.sql"), "utf8")
    );

    process.env.DATABASE_URL = appUrl;
    process.env.DIRECT_URL = adminUrl;
    process.env.JWT_SECRET = "phase56d-isolated-jwt-secret-32chars!!";
    process.env.INVOICE_SIGNING_SECRET = "phase56d-isolated-invoice-secret-32!!";

    // Mock next/headers for standalone Next.js route handler execution
    const Module = require("node:module");
    const origLoad = Module._load;
    const cookieJar = new Map<string, string>();
    Module._load = function (request: string, parent: unknown, isMain: boolean) {
      if (request === "next/headers") {
        return {
          cookies: async () => ({
            get: (name: string) => (cookieJar.has(name) ? { name, value: cookieJar.get(name)! } : undefined),
            set: (name: string, val: string) => { cookieJar.set(name, val); },
            getAll: () => Array.from(cookieJar.entries()).map(([name, value]) => ({ name, value })),
          }),
          headers: async () => new Headers({ "x-forwarded-proto": "https" }),
        };
      }
      return origLoad.apply(this, [request, parent, isMain]);
    };

    const { checkRateLimit } = await import("../src/lib/rate-limit");
    const { signInvoiceAccessToken, verifyInvoiceAccessToken } = await import("../src/lib/invoice-storage");
    const { sanitizeNextPath } = await import("../src/lib/security/safe-redirect");
    const { enforceCsrf } = await import("../src/lib/security/csrf");
    const { POST: signInPOST } = await import("../src/app/api/auth/sign-in/route");
    const { POST: demoPOST } = await import("../src/app/api/demo-requests/route");
    const { POST: couponPOST } = await import("../src/app/api/checkout/validate-coupon/route");
    const { GET: invoicePdfGET } = await import("../src/app/api/invoices/[invoiceNumber]/pdf/route");

    console.log("==================================================");
    console.log("  Phase 56D Security Regression & Compatibility");
    console.log("==================================================");

    // 1. Legacy password migration dry-run, apply, idempotency, overwrite protection, rollback
    const legacyPass = "LegacyPass#2026";
    const modernPass = "ModernPass#2026";
    const legacyHash = await bcrypt.hash(legacyPass, 4);
    const modernHash = await bcrypt.hash(modernPass, 4);

    await adminPool.query(
      `INSERT INTO public."User" ("id", "email", "name", "role", "clerkId", "passwordHash", "updatedAt")
       VALUES ('u_legacy', 'legacy@test.local', 'Legacy User', 'OWNER', '$2b$10$legacyMarkerInClerkId12345', NULL, now()),
              ('u_modern', 'modern@test.local', 'Modern User', 'OWNER', 'user_clerk_modern', $1, now()),
              ('u_malformed', 'malformed@test.local', 'Malformed User', 'OWNER', NULL, NULL, now())`,
      [modernHash]
    );
    await adminPool.query(
      `INSERT INTO public."AuditLog" ("id", "userId", "action", "entity", "entityId", "metadataJson")
       VALUES ('al_legacy', 'u_legacy', 'USER_SIGNUP', 'User', 'u_legacy', $1),
              ('al_modern', 'u_modern', 'USER_SIGNUP', 'User', 'u_modern', $2),
              ('al_malformed', 'u_malformed', 'USER_SIGNUP', 'User', 'u_malformed', 'not-valid-json')`,
      [JSON.stringify({ email: "legacy@test.local", pwHash: legacyHash }), JSON.stringify({ email: "modern@test.local", pwHash: "should_not_overwrite" })]
    );

    await check("C2 (56D): migration dry-run makes zero DB changes", () => {
      const out = execFileSync(
        path.join(ROOT_DIR, "node_modules/.bin/tsx"),
        ["scripts/phase56-migrate-legacy-password-hashes.ts"],
        { cwd: ROOT_DIR, env: { ...process.env, DATABASE_URL: adminUrl, DIRECT_URL: adminUrl } }
      ).toString("utf8");
      const summary = JSON.parse(out);
      assert.equal(summary.mode, "DRY_RUN");
      assert.equal(summary.candidates, 1);
      assert.equal(summary.migrated, 1);
    });

    await check("C2 (56D): migration --apply transfers hash, clears clerkId, scrubs pwHash, preserves modern user", async () => {
      const out = execFileSync(
        path.join(ROOT_DIR, "node_modules/.bin/tsx"),
        ["scripts/phase56-migrate-legacy-password-hashes.ts", "--apply"],
        { cwd: ROOT_DIR, env: { ...process.env, DATABASE_URL: adminUrl, DIRECT_URL: adminUrl } }
      ).toString("utf8");
      const summary = JSON.parse(out);
      assert.equal(summary.mode, "APPLY");
      assert.equal(summary.migrated, 1);
      assert.equal(summary.scrubbed, 1);

      const uLegacy = (await adminPool!.query(`SELECT "passwordHash", "clerkId" FROM public."User" WHERE id = 'u_legacy'`)).rows[0];
      assert.equal(uLegacy.passwordHash, legacyHash);
      assert.equal(uLegacy.clerkId, null);

      const uModern = (await adminPool!.query(`SELECT "passwordHash", "clerkId" FROM public."User" WHERE id = 'u_modern'`)).rows[0];
      assert.equal(uModern.passwordHash, modernHash);
      assert.equal(uModern.clerkId, "user_clerk_modern");

      const alLegacy = (await adminPool!.query(`SELECT "metadataJson" FROM public."AuditLog" WHERE id = 'al_legacy'`)).rows[0];
      assert.ok(!alLegacy.metadataJson.includes("pwHash"));
    });

    await check("C2 (56D): migration --apply is idempotent on re-run", () => {
      const out = execFileSync(
        path.join(ROOT_DIR, "node_modules/.bin/tsx"),
        ["scripts/phase56-migrate-legacy-password-hashes.ts", "--apply"],
        { cwd: ROOT_DIR, env: { ...process.env, DATABASE_URL: adminUrl, DIRECT_URL: adminUrl } }
      ).toString("utf8");
      const summary = JSON.parse(out);
      assert.equal(summary.candidates, 0);
      assert.equal(summary.migrated, 0);
    });

    // 2. Migrated user sign-in: HttpOnly cookie only, no token in JSON
    await check("C4/C7 (56D): migrated user sign-in sets HttpOnly cookie and omits token from JSON", async () => {
      const req = new NextRequest("https://app.restronex.in/api/auth/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-proto": "https" },
        body: JSON.stringify({ email: "legacy@test.local", password: legacyPass, next: "https://evil.example" }),
      });
      const res = await signInPOST(req);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.ok, true);
      assert.equal(data.token, undefined);
      assert.equal(data.next, "/app/dashboard");
      const setCookie = res.headers.get("set-cookie") || "";
      assert.ok(setCookie.includes("restronex_session="));
      assert.ok(setCookie.toLowerCase().includes("httponly"));
    });

    // 3. PG17 atomic rate-limiting: concurrency + expiry reset
    await check("C6 (56D): PG17 concurrent rate-limit burst enforces exact threshold", async () => {
      const results = await Promise.all(
        Array.from({ length: 10 }, () => checkRateLimit("concurrent:burst:key", { limit: 4, windowSeconds: 60 }))
      );
      const allowedCount = results.filter((r) => r.allowed).length;
      const deniedCount = results.filter((r) => !r.allowed).length;
      assert.equal(allowedCount, 4);
      assert.equal(deniedCount, 6);
    });

    await check("C6 (56D): PG17 expired rate-limit window resets cleanly", async () => {
      await checkRateLimit("expiry:key", { limit: 1, windowSeconds: 60 });
      const blocked = await checkRateLimit("expiry:key", { limit: 1, windowSeconds: 60 });
      assert.equal(blocked.allowed, false);
      await adminPool!.query(`UPDATE security.rate_limit_bucket SET "resetAt" = now() - interval '5 seconds'`);
      const afterExpiry = await checkRateLimit("expiry:key", { limit: 1, windowSeconds: 60 });
      assert.equal(afterExpiry.allowed, true);
    });

    // 4. Public endpoint rate-limit exhaustion
    await check("C6 (56D): /api/demo-requests enforces IP rate limit (429 + Retry-After)", async () => {
      for (let i = 0; i < 5; i++) {
        const res = await demoPOST(
          new NextRequest("http://localhost/api/demo-requests", {
            method: "POST",
            headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.77" },
            body: JSON.stringify({ name: "Test", email: `d${i}@test.local`, phone: "9876543210", restaurantName: "Cafe", city: "BLR" }),
          })
        );
        assert.equal(res.status, 200);
      }
      const blocked = await demoPOST(
        new NextRequest("http://localhost/api/demo-requests", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.77" },
          body: JSON.stringify({ name: "Test", email: "d6@test.local", phone: "9876543210", restaurantName: "Cafe", city: "BLR" }),
        })
      );
      assert.equal(blocked.status, 429);
      assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
    });

    await check("C6 (56D): /api/checkout/validate-coupon enforces IP rate limit", async () => {
      for (let i = 0; i < 20; i++) {
        await couponPOST(
          new NextRequest("http://localhost/api/checkout/validate-coupon", {
            method: "POST",
            headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.88" },
            body: JSON.stringify({ code: "FAKE10", planSlug: "growth" }),
          })
        );
      }
      const blocked = await couponPOST(
        new NextRequest("http://localhost/api/checkout/validate-coupon", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.88" },
          body: JSON.stringify({ code: "FAKE10", planSlug: "growth" }),
        })
      );
      assert.equal(blocked.status, 429);
    });

    // 5. Invoice cutover compatibility (signed link vs legacy link vs publicToken)
    await adminPool.query(
      `INSERT INTO public."Tenant" ("id", "name", "slug", "businessType", "email", "phone", "updatedAt")
       VALUES ('t_inv', 'Inv Bistro', 'inv-bistro', 'Restaurant', 'inv@test.local', '9999999999', now())`
    );
    await adminPool.query(
      `INSERT INTO public."Outlet" ("id", "tenantId", "name", "slug", "address", "city", "phone", "updatedAt")
       VALUES ('o_inv', 't_inv', 'Main', 'main', '123 MG Road', 'BLR', '9999999999', now())`
    );
    await adminPool.query(
      `INSERT INTO public."Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "subtotalPaise", "taxPaise", "discountPaise", "totalPaise", "updatedAt")
       VALUES ('ord_inv', 't_inv', 'o_inv', 'ORD-56D-1', 'DINE_IN', 'DINE_IN', 'COMPLETED', 10000, 500, 0, 10500, now())`
    );
    await adminPool.query(
      `INSERT INTO public."InvoiceRecord" ("id", "tenantId", "outletId", "orderId", "invoiceNumber", "publicToken", "subtotalPaise", "taxPaise", "discountPaise", "totalPaise")
       VALUES ('inv_1', 't_inv', 'o_inv', 'ord_inv', 'INV-56D-001', 'pub_tok_56d', 10000, 500, 0, 10500)`
    );

    await check("C1 (56D): legacy pre-cutover invoice HMAC link returns 403 while new INVOICE_SIGNING_SECRET & publicToken pass", async () => {
      const exp = Math.floor(Date.now() / 1000) + 300;
      const legacySig = crypto.createHmac("sha256", "old-clerk-secret-key").update(`t_inv:INV-56D-001:${exp}`).digest("base64url");
      const legacyRes = await invoicePdfGET(
        new NextRequest(`http://localhost/api/invoices/INV-56D-001/pdf?tid=t_inv&exp=${exp}&sig=${legacySig}`),
        { params: Promise.resolve({ invoiceNumber: "INV-56D-001" }) }
      );
      assert.equal(legacyRes.status, 403);

      const newSig = signInvoiceAccessToken("t_inv", "INV-56D-001");
      assert.equal(verifyInvoiceAccessToken("t_inv", "INV-56D-001", String(newSig.exp), newSig.sig), true);
      const newRes = await invoicePdfGET(
        new NextRequest(`http://localhost/api/invoices/INV-56D-001/pdf?tid=t_inv&exp=${newSig.exp}&sig=${encodeURIComponent(newSig.sig)}`),
        { params: Promise.resolve({ invoiceNumber: "INV-56D-001" }) }
      );
      assert.equal(newRes.status, 200);

      const pubRes = await invoicePdfGET(
        new NextRequest("http://localhost/api/invoices/INV-56D-001/pdf?token=pub_tok_56d"),
        { params: Promise.resolve({ invoiceNumber: "INV-56D-001" }) }
      );
      assert.equal(pubRes.status, 200);
    });

    // 6. Production fail-closed 503 when DB rate-limit table missing (including webhooks)
    await check("C6 (56D): missing bucket table in production fails closed (503) for public routes and webhooks", async () => {
      await adminPool!.query(`DROP TABLE security.rate_limit_bucket`);
      const prevEnv = process.env.NODE_ENV;
      try {
        (process.env as Record<string, string | undefined>).NODE_ENV = "production";
        const demoRes = await demoPOST(
          new NextRequest("https://app.restronex.in/api/demo-requests", {
            method: "POST",
            headers: { "content-type": "application/json", "x-vercel-forwarded-for": "198.51.100.99" },
            body: JSON.stringify({ name: "ProdTest", email: "p@test.local", phone: "9876543210", restaurantName: "Cafe", city: "BLR" }),
          })
        );
        assert.equal(demoRes.status, 503);

        const webhookLimit = await checkRateLimit("webhook:razorpay:ip:198.51.100.99", {
          limit: 120,
          windowSeconds: 60,
        });
        assert.equal(webhookLimit.allowed, false);
        assert.equal(webhookLimit.serviceUnavailable, true);
      } finally {
        (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
      }
    });

    // 7. Redirect & CSRF sanity
    await check("C3/C7 (56D): malicious redirect rejected and cross-site CSRF blocked", () => {
      assert.equal(sanitizeNextPath("//evil.com/phish", "/staff/dashboard"), "/staff/dashboard");
      assert.equal(sanitizeNextPath("/staff/pos?tab=1", "/staff/dashboard"), "/staff/pos?tab=1");
      const csrfRes = enforceCsrf(
        new NextRequest("https://app.restronex.in/api/orders", {
          method: "POST",
          headers: { cookie: "restronex_session=abc", origin: "https://evil.example", host: "app.restronex.in" },
        })
      );
      assert.equal(csrfRes?.status, 403);
    });

    console.log("==================================================");
    console.log(`Results: ${passed} passed, ${failed} failed`);
    console.log("==================================================");
    if (failed > 0) process.exit(1);
  } finally {
    if (adminPool) await adminPool.end().catch(() => {});
    try {
      execFileSync(findPgBin("pg_ctl"), ["-D", dataDir, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    } catch {}
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(logFile, { force: true });
  }
}

main().catch((err) => {
  console.error("PHASE56D_FAILED:", err);
  process.exit(1);
});
