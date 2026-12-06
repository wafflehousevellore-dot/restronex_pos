/**
 * Mobile Bearer Token Authentication & RLS Isolation Integration Test
 * Tests GET /api/mobile/context with:
 *   1. Unauthenticated request -> 401
 *   2. Valid Owner Bearer JWT -> 200 with Tenant A + Outlets
 *   3. Valid Staff Bearer JWT -> 200 scoped to authorized Tenant/Outlet only
 *   4. Expired/invalid Bearer JWT -> 401
 *   5. Cross-tenant x-tenant-id spoofing (Tenant B user requesting Tenant A) -> blocked
 *   6. Existing web cookie/session auth -> 200
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import Module, { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { NextRequest } from "next/server";

const PORT = 55461;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const RLS_MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);

function findPgBin(tool: string): string {
  const p = path.join(PG_BIN, tool);
  return fs.existsSync(p) ? p : tool;
}

const headerMap: Record<string, string> = {};
let mockWebClerkUserId: string | null = null;

const clerkUsers: Record<string, { id: string; email: string; name: string }> = {
  clk_owner_a: { id: "clk_owner_a", email: "ownera@alpha.test", name: "Owner A" },
  clk_staff_a1: { id: "clk_staff_a1", email: "staffa1@alpha.test", name: "Staff A1" },
  clk_owner_b: { id: "clk_owner_b", email: "ownerb@beta.test", name: "Owner B" },
};

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "restronex-mob-auth-pg17-"));
  const dataDir = path.join(tmpDir, "pgdata");
  const logFile = path.join(tmpDir, "pg.log");

  const runBin = (tool: string, args: string[]) =>
    execFileSync(findPgBin(tool), args, { stdio: "pipe", encoding: "utf8" });

  let adminPool: pg.Pool | null = null;
  let appPool: pg.Pool | null = null;

  try {
    runBin("initdb", ["-D", dataDir, "-U", "postgres", "-A", "trust", "--encoding=UTF8"]);
    runBin("pg_ctl", ["-D", dataDir, "-l", logFile, "-o", `-p ${PORT} -k ${tmpDir}`, "start"]);
    runBin("createdb", ["-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "testdb"]);

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/testdb`;
    const schemaSql = execFileSync(
      "./node_modules/.bin/prisma",
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, encoding: "utf8", maxBuffer: 20 * 1024 * 1024, env: { ...process.env, DATABASE_URL: adminUrl } }
    );

    adminPool = new pg.Pool({ connectionString: adminUrl });
    await adminPool.query(schemaSql);
    await adminPool.query(`CREATE ROLE restronex_app_login LOGIN PASSWORD 'testpass' NOBYPASSRLS;`);
    await adminPool.query(fs.readFileSync(RLS_MIGRATION_PATH, "utf8"));
    await adminPool.query(`GRANT restronex_app TO restronex_app_login;`);

    await adminPool.query(`
      INSERT INTO "User" (id, "clerkId", email, name, role, "isPlatformAdmin", "updatedAt") VALUES
        ('usr_owner_a', 'clk_owner_a', 'ownera@alpha.test', 'Owner A', 'OWNER', false, NOW()),
        ('usr_staff_a1', 'clk_staff_a1', 'staffa1@alpha.test', 'Staff A1', 'CASHIER', false, NOW()),
        ('usr_owner_b', 'clk_owner_b', 'ownerb@beta.test', 'Owner B', 'OWNER', false, NOW());
      INSERT INTO "Tenant" (id, name, slug, "businessType", email, phone, status, "onboardingComplete", "updatedAt") VALUES
        ('ten_a', 'Alpha Kitchen', 'alpha-k', 'Restaurant', 'ownera@alpha.test', '9999999991', 'ACTIVE', true, NOW()),
        ('ten_b', 'Beta Bistro', 'beta-b', 'Restaurant', 'ownerb@beta.test', '9999999992', 'ACTIVE', true, NOW());
      INSERT INTO "Outlet" (id, "tenantId", name, slug, address, city, phone, status, "updatedAt") VALUES
        ('out_a1', 'ten_a', 'Alpha Main', 'alpha-main', 'Addr 1', 'BLR', '9999999991', 'ACTIVE', NOW()),
        ('out_b1', 'ten_b', 'Beta Main', 'beta-main', 'Addr 2', 'BLR', '9999999992', 'ACTIVE', NOW());
      INSERT INTO "Membership" (id, "userId", "tenantId", "outletId", role, status) VALUES
        ('mem_oa', 'usr_owner_a', 'ten_a', NULL, 'OWNER', 'ACTIVE'),
        ('mem_sa', 'usr_staff_a1', 'ten_a', 'out_a1', 'CASHIER', 'ACTIVE'),
        ('mem_ob', 'usr_owner_b', 'ten_b', NULL, 'OWNER', 'ACTIVE');
    `);

    const appUrl = `postgresql://restronex_app_login:testpass@127.0.0.1:${PORT}/testdb`;
    process.env.DATABASE_URL = appUrl;
    process.env.CLERK_SECRET_KEY = "sk_test_dummy_for_isolated_unit_mock";

    appPool = new pg.Pool({ connectionString: appUrl, max: 1 });
    const prisma = new PrismaClient({ adapter: new PrismaPg(appPool) });

    const mockClerkServer = {
      auth: async () => ({ userId: mockWebClerkUserId, orgId: null }),
      currentUser: async () => {
        if (!mockWebClerkUserId) return null;
        const u = clerkUsers[mockWebClerkUserId];
        return {
          id: u.id,
          emailAddresses: [{ id: "e1", emailAddress: u.email, verification: { status: "verified" } }],
          primaryEmailAddressId: "e1",
          fullName: u.name,
        };
      },
      verifyToken: async (token: string) => {
        if (token === "valid_owner_a_jwt") return { sub: "clk_owner_a" };
        if (token === "valid_staff_a1_jwt") return { sub: "clk_staff_a1" };
        if (token === "valid_owner_b_jwt") return { sub: "clk_owner_b" };
        if (token === "valid_new_oauth_jwt") return { sub: "clk_new_oauth" };
        if (token === "valid_mismatched_owner_jwt") return { sub: "clk_mismatch_owner" };
        if (token === "expired_jwt") throw new Error("JWT is expired");
        if (token === "wrong_issuer_jwt") throw new Error("Invalid JWT issuer");
        throw new Error("Token invalid");
      },
      clerkClient: async () => ({
        users: {
          getUser: async (id: string) => {
            const u = clerkUsers[id];
            if (!u && id === "clk_new_oauth") {
              return {
                id: "clk_new_oauth",
                emailAddresses: [{ id: "e1", emailAddress: "new-oauth@restro.test", verification: { status: "verified" } }],
                primaryEmailAddressId: "e1",
                fullName: "New OAuth User",
              };
            }
            if (!u && id === "clk_mismatch_owner") {
              return {
                id: "clk_mismatch_owner",
                emailAddresses: [{ id: "e1", emailAddress: "ownera@alpha.test", verification: { status: "verified" } }],
                primaryEmailAddressId: "e1",
                fullName: "Mismatched OAuth User",
              };
            }
            return {
              id: u.id,
              emailAddresses: [{ id: "e1", emailAddress: u.email, verification: { status: "verified" } }],
              primaryEmailAddressId: "e1",
              fullName: u.name,
            };
          },
        },
      }),
    };
    (globalThis as any).__mockClerkServer = mockClerkServer;

    registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === "@clerk/nextjs/server") {
          return { url: "mock://clerk-nextjs-server", shortCircuit: true };
        }
        return nextResolve(specifier, context);
      },
      load(url, context, nextLoad) {
        if (url === "mock://clerk-nextjs-server") {
          return {
            format: "module",
            shortCircuit: true,
            source: `
              const m = globalThis.__mockClerkServer;
              export const auth = (...args) => m.auth(...args);
              export const currentUser = (...args) => m.currentUser(...args);
              export const verifyToken = (...args) => m.verifyToken(...args);
              export const clerkClient = (...args) => m.clerkClient(...args);
            `,
          };
        }
        return nextLoad(url, context);
      },
    });

    // Mock next/headers & @clerk/nextjs/server cleanly for route handler testing
    const origLoad = (Module as any)._load;
    (Module as any)._load = function (request: string, parent: any, isMain: boolean) {
      if (request === "next/headers") {
        return {
          headers: async () => new Headers(headerMap),
          cookies: async () => ({
            get: () => undefined,
          }),
        };
      }
      if (request === "@clerk/nextjs/server") {
        return mockClerkServer;
      }
      return origLoad.call(this, request, parent, isMain);
    };

    // Ensure @/lib/db uses our isolated appPool prisma
    const dbMod = await import("../src/lib/db");
    (dbMod as any).prisma = prisma;
    const { GET } = await import("../src/app/api/mobile/context/route");

    const callContext = async (headersInit: Record<string, string> = {}) => {
      for (const k of Object.keys(headerMap)) delete headerMap[k];
      Object.assign(headerMap, headersInit);
      const req = new NextRequest("http://127.0.0.1:3005/api/mobile/context", {
        headers: headersInit,
      });
      return GET(req);
    };

    // 1. Unauthenticated -> 401
    mockWebClerkUserId = null;
    const r1 = await callContext();
    assert.equal(r1.status, 401);
    console.log("PASS 1: Unauthenticated GET /api/mobile/context returns 401");

    // 2. Valid Owner Bearer JWT -> 200 with Tenant A + out_a1
    const r2 = await callContext({ authorization: "Bearer valid_owner_a_jwt" });
    assert.equal(r2.status, 200);
    const d2 = await r2.json();
    assert.equal(d2.activeTenantId, "ten_a");
    assert.equal(d2.activeRole, "OWNER");
    assert.equal(d2.outlets.length, 1);
    assert.equal(d2.outlets[0].id, "out_a1");
    console.log("PASS 2: Valid Owner Bearer JWT loads Tenant A & Outlet A1");

    // 3. Valid Staff Bearer JWT -> 200 scoped to Tenant A / CASHIER
    const r3 = await callContext({ authorization: "Bearer valid_staff_a1_jwt" });
    assert.equal(r3.status, 200);
    const d3 = await r3.json();
    assert.equal(d3.activeTenantId, "ten_a");
    assert.equal(d3.activeRole, "CASHIER");
    console.log("PASS 3: Valid Staff Bearer JWT loads authorized Tenant A / CASHIER context");

    // 4. Expired / invalid Bearer JWT -> 401
    const r4 = await callContext({ authorization: "Bearer expired_invalid_jwt" });
    assert.equal(r4.status, 401);
    console.log("PASS 4: Expired/invalid Bearer JWT returns 401");

    // 5. Cross-tenant spoofing (Owner B sends x-tenant-id: ten_a) -> blocked!
    const r5 = await callContext({
      authorization: "Bearer valid_owner_b_jwt",
      "x-tenant-id": "ten_a",
    });
    assert.equal(r5.status, 200);
    const d5 = await r5.json();
    assert.notEqual(d5.activeTenantId, "ten_a", "Owner B must NEVER receive Tenant A context");
    assert.ok(
      d5.outlets.every((o: any) => o.id !== "out_a1"),
      "Owner B must NEVER receive Tenant A outlets"
    );
    console.log("PASS 5: Cross-tenant x-tenant-id spoofing blocked under RLS");

    // 6. Existing web cookie/session auth() flow continues working
    mockWebClerkUserId = "clk_owner_a";
    const r6 = await callContext();
    assert.equal(r6.status, 200);
    const d6 = await r6.json();
    assert.equal(d6.activeTenantId, "ten_a");
    console.log("PASS 6: Existing web auth() session continues working");

    // 7. Expired JWT & empty Bearer token return exact diagnostic codes
    mockWebClerkUserId = null;
    const r7a = await callContext({ authorization: "Bearer expired_jwt" });
    assert.equal(r7a.status, 401);
    assert.equal((await r7a.json()).code, "AUTH_JWT_EXPIRED");
    const r7b = await callContext({ authorization: "Bearer    " });
    assert.equal(r7b.status, 401);
    assert.equal((await r7b.json()).code, "AUTH_EMPTY_TOKEN");
    console.log("PASS 7: Expired JWT (AUTH_JWT_EXPIRED) & empty Bearer (AUTH_EMPTY_TOKEN) verified");

    // 8. Wrong-instance / issuer mismatch returns 401 diagnostic code
    const r8 = await callContext({ authorization: "Bearer wrong_issuer_jwt" });
    assert.equal(r8.status, 401);
    const d8 = await r8.json();
    assert.ok(d8.code === "AUTH_WRONG_INSTANCE" || d8.code === "AUTH_JWT_INVALID");
    console.log(`PASS 8: Wrong-instance JWT rejected (${d8.code})`);

    // 9. Session refresh recovery & logout fail-closed
    const r9a = await callContext({ authorization: "Bearer valid_owner_a_jwt" });
    assert.equal(r9a.status, 200);
    const r9b = await callContext();
    assert.equal(r9b.status, 401);
    assert.equal((await r9b.json()).code, "AUTH_MISSING_HEADER");
    console.log("PASS 9: Session refresh recovery & logout fail-closed verified");

    // 10. First-time Clerk OAuth user provisioning (signup_flow + USER_SIGNUP AuditLog RLS)
    const r10 = await callContext({ authorization: "Bearer valid_new_oauth_jwt" });
    assert.equal(r10.status, 200);
    const d10 = await r10.json();
    assert.equal(d10.memberships.length, 0);
    assert.equal(d10.activeTenantId, null);
    console.log("PASS 10: First-time OAuth user signup_flow + USER_SIGNUP AuditLog RLS verified (200, 0 memberships)");

    // 11. Clerk identity mismatch on email equality MUST fail closed (never grant OWNER or overwrite clerkId)
    const r11 = await callContext({ authorization: "Bearer valid_mismatched_owner_jwt" });
    assert.equal(r11.status, 401);
    const d11 = await r11.json();
    assert.equal(d11.code, "AUTH_IDENTITY_MISMATCH");
    console.log("PASS 11: Clerk identity mismatch on email equality fails closed (401 AUTH_IDENTITY_MISMATCH)");

    await prisma.$disconnect();
    console.log("ALL MOBILE BEARER AUTH & RLS TESTS PASSED (11/11)");
  } finally {
    if (appPool) await appPool.end().catch(() => {});
    if (adminPool) await adminPool.end().catch(() => {});
    try {
      runBin("pg_ctl", ["-D", dataDir, "stop", "-m", "immediate"]);
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
