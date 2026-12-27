/**
 * Isolated Staff, Invitations, Customers & Loyalty PostgreSQL 17 RLS Integration Test Suite (Phase 2C-2A)
 * Exercises the REAL Next.js API handlers for:
 * - /api/staff (`GET`, `POST`, `PATCH`, `DELETE`)
 * - /api/staff/invitations (`GET`, `POST`, `DELETE`)
 * - /api/staff/invitations/accept (`POST`)
 * - /api/staff/attendance (`GET`, `POST`, `PATCH`)
 * - /api/staff/shifts (`GET`, `POST`, `PATCH`)
 * - /api/staff/roles (`GET`, `POST`)
 * - /api/staff/activity (`GET`)
 * - /api/customers (`GET`, `POST`)
 * - /api/customers/[id] (`GET`, `PATCH`, `DELETE`)
 * - /api/customers/feedback (`GET`, `POST`, `PATCH`)
 * - /api/customers/offers (`GET`, `POST`)
 * - /api/customers/campaigns (`GET`, `POST`)
 * - /api/customers/loyalty (`GET`, `POST`)
 * and real `src/lib/crm-service.ts`, `src/lib/server-auth.ts`, `src/lib/rls-context.ts`,
 * `src/lib/auth.ts` against an ephemeral local PostgreSQL 17 cluster connected strictly as
 * `restronex_app` (`NOBYPASSRLS`) with `PG_POOL_MAX = 1`.
 */
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import jwt from "jsonwebtoken";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { NextRequest } from "next/server";
import { addDaysToDateString, getOfferPeriod, getTimeZoneDateString } from "../src/lib/timezone";

const PORT = 55434;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);

const unexpectedErrors: string[] = [];
process.on("unhandledRejection", (reason) => {
  unexpectedErrors.push(
    `UnhandledRejection: ${reason instanceof Error ? reason.stack || reason.message : String(reason)}`
  );
});
process.on("uncaughtException", (err) => {
  unexpectedErrors.push(`UncaughtException: ${err.stack || err.message}`);
});

function findPgBin(tool: string): string {
  const p = path.join(PG_BIN, tool);
  if (fs.existsSync(p)) return p;
  return tool;
}

function sha256(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

interface AuthState {
  clerkUserId: string | null;
  orgId: string | null;
  cookies: Record<string, string>;
}

const authState: AuthState = {
  clerkUserId: null,
  orgId: null,
  cookies: {},
};

const userDirectory: Record<string, { email: string; name: string }> = {
  clk_owner_a: { email: "ownera@alpha.test", name: "Owner A" },
  clk_mgr_a1: { email: "mgra1@alpha.test", name: "Manager A1" },
  clk_cash_a1: { email: "casha1@alpha.test", name: "Cashier A1" },
  clk_susp_a: { email: "susp@alpha.test", name: "Suspended A" },
  clk_invitee_a: { email: "invitee@alpha.test", name: "Invitee Alpha" },
  clk_race_a: { email: "race@alpha.test", name: "Race Invitee" },
  clk_wrong: { email: "wrong@other.test", name: "Wrong Email User" },
  clk_owner_b: { email: "ownerb@beta.test", name: "Owner B" },
};

const orgDirectory: Record<string, { name: string; slug: string }> = {
  org_a: { name: "Alpha Kitchen", slug: "alpha" },
  org_b: { name: "Beta Bistro", slug: "beta" },
};

// Mock Next headers & Clerk SDK cleanly before loading app modules (zero external network)
const originalLoad = (Module as any)._load;
(Module as any)._load = function patchedLoad(request: string, parent: any, isMain: boolean) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({
        get: (k: string) => (authState.cookies[k] ? { name: k, value: authState.cookies[k] } : undefined),
        set: (k: string, v: string) => {
          authState.cookies[k] = v;
        },
        delete: (k: string) => {
          delete authState.cookies[k];
        },
      }),
      headers: async () => new Headers({ "x-forwarded-proto": "https", host: "test.restronex.local" }),
    };
  }
  if (request === "@clerk/nextjs/server") {
    return {
      auth: async () => ({
        userId: authState.clerkUserId,
        orgId: authState.orgId,
        sessionId: authState.clerkUserId ? "sess_isolated" : null,
      }),
      currentUser: async () => {
        if (!authState.clerkUserId) return null;
        const info = userDirectory[authState.clerkUserId] || {
          email: `${authState.clerkUserId}@test.local`,
          name: authState.clerkUserId,
        };
        return {
          id: authState.clerkUserId,
          emailAddresses: [{ id: "em_1", emailAddress: info.email, verification: { status: "verified" } }],
          primaryEmailAddressId: "em_1",
          primaryEmailAddress: { emailAddress: info.email },
          fullName: info.name,
          firstName: info.name.split(" ")[0],
          lastName: info.name.split(" ")[1] || "",
          imageUrl: null,
        };
      },
      verifyToken: async () => {
        throw new Error("Mocked Clerk JWT verification disabled in isolated suite");
      },
      clerkClient: async () => ({
        organizations: {
          getOrganization: async ({ organizationId }: { organizationId: string }) =>
            orgDirectory[organizationId] || { name: "Unknown Org", slug: "unknown" },
          createOrganizationInvitation: async () => ({ id: "clerk_org_inv_mock" }),
          createOrganizationMembership: async () => ({ id: "clerk_org_mem_mock" }),
        },
        invitations: {
          createInvitation: async () => ({ id: "clerk_inv_mock" }),
        },
        users: {
          getUser: async (clerkId: string) => {
            const info = userDirectory[clerkId] || {
              email: `${clerkId}@test.local`,
              name: clerkId,
            };
            return {
              id: clerkId,
              fullName: info.name,
              emailAddresses: [{ emailAddress: info.email }],
            };
          },
        },
        authenticateRequest: async () => ({
          isSignedIn: Boolean(authState.clerkUserId),
          toAuth: () => ({ userId: authState.clerkUserId }),
        }),
      }),
    };
  }
  return originalLoad.apply(this, arguments);
};

async function main() {
  const dataDir = `/tmp/restronex_staff_cust_pg_${process.pid}`;
  const logFile = `/tmp/restronex_staff_cust_pg_${process.pid}.log`;

  if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });

  const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/restronex_staff_cust_rls_test`;
  const appUrl = `postgresql://restronex_app:isolated_rls_pass@127.0.0.1:${PORT}/restronex_staff_cust_rls_test`;

  process.env.DATABASE_URL = appUrl;
  process.env.DIRECT_URL = adminUrl;
  process.env.PG_POOL_MAX = "1";
  process.env.JWT_SECRET = "test-jwt-secret-isolated-staff-cust-32chars!!";
  process.env.INVOICE_SIGNING_SECRET = "test-invoice-signing-isolated-32chars!!";
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;

  try {
    execFileSync(findPgBin("initdb"), [
      "-D",
      dataDir,
      "-U",
      "postgres",
      "--auth=trust",
      "--encoding=UTF8",
      "--locale=C",
    ]);

    execFileSync(findPgBin("pg_ctl"), [
      "-D",
      dataDir,
      "-l",
      logFile,
      "-o",
      `-p ${PORT} -h 127.0.0.1 -k ${dataDir}`,
      "start",
    ]);

    execFileSync(findPgBin("createdb"), [
      "-h",
      "127.0.0.1",
      "-p",
      String(PORT),
      "-U",
      "postgres",
      "restronex_staff_cust_rls_test",
    ]);

    const schemaDdl = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, maxBuffer: 10 * 1024 * 1024 }
    ).toString("utf8");

    const adminPool = new pg.Pool({ connectionString: adminUrl, max: 2 });

    try {
      await adminPool.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        END $$;
      `);
      await adminPool.query(schemaDdl);
      await adminPool.query(fs.readFileSync(MIGRATION_PATH, "utf8"));
      await adminPool.query(`ALTER ROLE restronex_app WITH LOGIN PASSWORD 'isolated_rls_pass';`);

      await adminPool.query(`
        INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
          ('u_owner_a',   'clk_owner_a',   'ownera@alpha.test',  'Owner A',         'OWNER',   false, NOW()),
          ('u_mgr_a1',    'clk_mgr_a1',    'mgra1@alpha.test',   'Manager A1',      'MANAGER', false, NOW()),
          ('u_cash_a1',   'clk_cash_a1',   'casha1@alpha.test',  'Cashier A1',      'CASHIER', false, NOW()),
          ('u_susp_a',    'clk_susp_a',    'susp@alpha.test',    'Suspended A',     'CASHIER', false, NOW()),
          ('u_invitee_a', 'clk_invitee_a', 'invitee@alpha.test', 'Invitee Alpha',   'STAFF',   false, NOW()),
          ('u_race_a',    'clk_race_a',    'race@alpha.test',    'Race Invitee',    'STAFF',   false, NOW()),
          ('u_wrong',     'clk_wrong',     'wrong@other.test',   'Wrong Email User','STAFF',   false, NOW()),
          ('u_owner_b',   'clk_owner_b',   'ownerb@beta.test',   'Owner B',         'OWNER',   false, NOW());

        INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "featuresJson", "maxOutlets", "maxUsers") VALUES
          ('plan_growth', 'Growth', 'growth', 199900, 1999000, '["pos","kds","inventory","crm"]', 5, 50);

        INSERT INTO "Tenant" ("id", "clerkOrgId", "name", "slug", "businessType", "email", "phone", "status", "updatedAt") VALUES
          ('tenant_a', 'org_a', 'Alpha Kitchen', 'alpha', 'QSR', 'a@alpha.test', '111', 'ACTIVE', NOW()),
          ('tenant_b', 'org_b', 'Beta Bistro',   'beta',  'QSR', 'b@beta.test',  '222', 'ACTIVE', NOW());

        INSERT INTO "RestaurantSetting" ("id", "tenantId", "receiptHeader", "autoPrintBill", "autoSendWhatsAppInvoice") VALUES
          ('rs_a', 'tenant_a', 'Alpha Kitchen', false, true),
          ('rs_b', 'tenant_b', 'Beta Bistro',   false, false);

        INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "currentPeriodStart", "currentPeriodEnd") VALUES
          ('sub_a', 'tenant_a', 'plan_growth', 'ACTIVE', NOW() - interval '5 days', NOW() + interval '30 days'),
          ('sub_b', 'tenant_b', 'plan_growth', 'ACTIVE', NOW() - interval '5 days', NOW() + interval '30 days');

        INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "address", "city", "phone", "status", "updatedAt") VALUES
          ('outlet_a1', 'tenant_a', 'Alpha Outlet 1', 'a1', 'Addr A1', 'BLR', '111', 'ACTIVE', NOW()),
          ('outlet_a2', 'tenant_a', 'Alpha Outlet 2', 'a2', 'Addr A2', 'BLR', '112', 'ACTIVE', NOW()),
          ('outlet_b1', 'tenant_b', 'Beta Outlet 1',  'b1', 'Addr B1', 'BLR', '211', 'ACTIVE', NOW());

        INSERT INTO "OutletWhatsAppConfig" ("id", "tenantId", "outletId", "connectionMode", "enabled", "status", "phoneNumberId", "accessTokenEnc", "isDefaultSender", "updatedAt") VALUES
          ('owc_a1', 'tenant_a', 'outlet_a1', 'EMBEDDED_SIGNUP', true, 'CONNECTED', 'pn_alpha_123', 'tok_enc_alpha_mock', true, NOW());

        INSERT INTO "Membership" ("id", "userId", "tenantId", "role", "status", "outletId", "updatedAt") VALUES
          ('m_owner_a', 'u_owner_a', 'tenant_a', 'OWNER',   'ACTIVE',    NULL,        NOW()),
          ('m_mgr_a1',  'u_mgr_a1',  'tenant_a', 'MANAGER', 'ACTIVE',    'outlet_a1', NOW()),
          ('m_cash_a1', 'u_cash_a1', 'tenant_a', 'CASHIER', 'ACTIVE',    'outlet_a1', NOW()),
          ('m_susp_a',  'u_susp_a',  'tenant_a', 'CASHIER', 'SUSPENDED', 'outlet_a1', NOW()),
          ('m_owner_b', 'u_owner_b', 'tenant_b', 'OWNER',   'ACTIVE',    NULL,        NOW());

        INSERT INTO "Customer" ("id", "tenantId", "name", "phone", "loyaltyPoints", "totalSpentPaise", "visitCount") VALUES
          ('cust_a1', 'tenant_a', 'Alpha Loyalist', '9990001111', 50, 200000, 3),
          ('cust_b1', 'tenant_b', 'Beta Guest',     '8880002222', 90, 100000, 2);

        INSERT INTO "CustomerConsent" ("id", "tenantId", "customerId", "phone", "channel", "optIn", "marketingOptIn", "optInSource", "updatedAt") VALUES
          ('cc_a1', 'tenant_a', 'cust_a1', '919990001111', 'WHATSAPP', true, true, 'POS_ADMIN', NOW());

        INSERT INTO "Table" ("id", "tenantId", "outletId", "number", "qrToken", "qrOrderingEnabled") VALUES
          ('tbl_a1', 'tenant_a', 'outlet_a1', 'T1', 'qr_a1_sec', true),
          ('tbl_b1', 'tenant_b', 'outlet_b1', 'T9', 'qr_b1_sec', true);

        INSERT INTO "Order" ("id", "tenantId", "outletId", "tableId", "customerId", "customerName", "customerPhone", "orderNumber", "type", "serviceMode", "status", "totalPaise", "isPaid", "updatedAt") VALUES
          ('ord_a1', 'tenant_a', 'outlet_a1', 'tbl_a1', 'cust_a1', 'Alpha Loyalist', '9990001111', 'ORD-A1', 'DINE_IN', 'DINE_IN', 'COMPLETED', 400000, true, NOW()),
          ('ord_b1', 'tenant_b', 'outlet_b1', 'tbl_b1', 'cust_b1', 'Beta Guest',     '8880002222', 'ORD-B1', 'DINE_IN', 'DINE_IN', 'COMPLETED', 300000, true, NOW());

        INSERT INTO "Feedback" ("id", "tenantId", "outletId", "orderId", "rating", "comment") VALUES
          ('fb_a1', 'tenant_a', 'outlet_a1', 'ord_a1', 5, 'Great waffles'),
          ('fb_b1', 'tenant_b', 'outlet_b1', 'ord_b1', 1, 'Slow beta kitchen');
      `);

      const appPool = new pg.Pool({
        connectionString: appUrl,
        max: 1,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
      });
      assert.equal(appPool.options.max, 1, "Isolated pool must enforce PG_POOL_MAX = 1");

      const rawAppPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });

      // Strict nested/array transaction guard on single connection pool
      const txStorage = new AsyncLocalStorage<{ depth: number }>();
      const appPrisma = new Proxy(rawAppPrisma, {
        get(target, prop, receiver) {
          if (prop === "$transaction") {
            return async (arg: any, opts?: any) => {
              const current = txStorage.getStore();
              if (current && current.depth > 0) {
                throw new Error("NestedPrismaTransactionError: nested $transaction inside active transaction");
              }
              if (typeof arg !== "function") {
                throw new Error("ArrayPrismaTransactionError: array $transaction forbidden in RLS mode");
              }
              return txStorage.run({ depth: 1 }, async () => await target.$transaction(arg, opts));
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });

      (globalThis as any).prisma = appPrisma;

      try {
        const dbMod = await import("../src/lib/db");
        assert.equal(dbMod.prisma, appPrisma, "db.prisma must bind to injected restronex_app client");

        const { withRlsTransaction } = await import("../src/lib/rls-context");
        const staffRoute = await import("../src/app/api/staff/route");
        const invRoute = await import("../src/app/api/staff/invitations/route");
        const invAcceptRoute = await import("../src/app/api/staff/invitations/accept/route");
        const attendanceRoute = await import("../src/app/api/staff/attendance/route");
        const shiftsRoute = await import("../src/app/api/staff/shifts/route");
        const rolesRoute = await import("../src/app/api/staff/roles/route");
        const activityRoute = await import("../src/app/api/staff/activity/route");
        const customersRoute = await import("../src/app/api/customers/route");
        const customerIdRoute = await import("../src/app/api/customers/[id]/route");
        const feedbackRoute = await import("../src/app/api/customers/feedback/route");
        const offersRoute = await import("../src/app/api/customers/offers/route");
        const campaignsRoute = await import("../src/app/api/customers/campaigns/route");
        const loyaltyRoute = await import("../src/app/api/customers/loyalty/route");

        const roleInfo = await adminPool.query(`SELECT current_setting('server_version') AS ver`);

        const clerkToUser: Record<string, string> = {
          clk_owner_a: "u_owner_a",
          clk_mgr_a1: "u_mgr_a1",
          clk_cash_a1: "u_cash_a1",
          clk_susp_a: "u_susp_a",
          clk_invitee_a: "u_invitee_a",
          clk_race_a: "u_race_a",
          clk_wrong: "u_wrong",
          clk_owner_b: "u_owner_b",
        };

        const setClerk = (
          clerkUserId: string | null,
          orgId: string | null = null,
          cookies: Record<string, string> = {}
        ) => {
          authState.clerkUserId = clerkUserId;
          authState.orgId = orgId;
          const nextCookies: Record<string, string> = { ...cookies };
          if (clerkUserId && clerkToUser[clerkUserId] && !nextCookies["restronex_session"]) {
            const uid = clerkToUser[clerkUserId];
            nextCookies["restronex_session"] = jwt.sign(
              {
                sub: uid,
                email: userDirectory[clerkUserId]?.email || `${uid}@test.local`,
                name: userDirectory[clerkUserId]?.name || uid,
                isPlatformAdmin: false,
              },
              process.env.JWT_SECRET!,
              { expiresIn: "1h" }
            );
          }
          authState.cookies = nextCookies;
        };

        // SCENARIO 1: Unauthenticated rejections & NOBYPASSRLS role verification
        await withRlsTransaction(
          { userId: "u_owner_a", tenantId: "tenant_a", accessMode: "tenant_member" },
          async (tx) => {
            const rows: any[] = await tx.$queryRaw`
              SELECT current_user AS role_name, r.rolbypassrls
              FROM pg_roles r WHERE r.rolname = current_user
            `;
            assert.equal(rows[0].role_name, "restronex_app");
            assert.equal(rows[0].rolbypassrls, false);
          }
        );

        setClerk(null);
        assert.equal((await staffRoute.GET(new NextRequest("http://localhost/api/staff"))).status, 401);
        assert.equal(
          (await invRoute.GET(new NextRequest("http://localhost/api/staff/invitations?email=invitee@alpha.test"))).status,
          401
        );
        assert.equal((await customersRoute.GET(new NextRequest("http://localhost/api/customers"))).status, 401);
        assert.equal((await loyaltyRoute.GET(new NextRequest("http://localhost/api/customers/loyalty"))).status, 401);

        // SCENARIO 2: Staff listing isolation & suspended member block
        setClerk("clk_susp_a", "org_a");
        assert.equal(
          (await staffRoute.GET(new NextRequest("http://localhost/api/staff?tenantId=tenant_a"))).status,
          403,
          "Suspended member must fail 403 on staff list"
        );
        assert.equal(
          (await customersRoute.GET(new NextRequest("http://localhost/api/customers?tenantId=tenant_a"))).status,
          403,
          "Suspended member must fail 403 on customers list"
        );

        setClerk("clk_owner_a", "org_a");
        const staffListA = await staffRoute.GET(new NextRequest("http://localhost/api/staff?tenantId=tenant_a"));
        assert.equal(staffListA.status, 200);
        const staffListAJson = await staffListA.json();
        assert.ok(
          staffListAJson.memberships.every((m: any) => m.tenantId === "tenant_a"),
          "Owner A sees only Tenant A memberships"
        );
        assert.equal(
          staffListAJson.memberships.some((m: any) => m.tenantId === "tenant_b"),
          false
        );

        setClerk("clk_owner_b", "org_b");
        assert.equal(
          (await staffRoute.GET(new NextRequest("http://localhost/api/staff?tenantId=tenant_a"))).status,
          403,
          "Tenant B owner cannot query Tenant A staff"
        );

        // SCENARIO 3: Role ceiling enforcement (MANAGER / CASHIER escalation blocks)
        setClerk("clk_mgr_a1", "org_a");
        for (const forbiddenRole of ["OWNER", "HEAD_OFFICE"]) {
          const inviteEsc = await invRoute.POST(
            new NextRequest("http://localhost/api/staff/invitations", {
              method: "POST",
              body: JSON.stringify({ tenantId: "tenant_a", email: "esc@alpha.test", role: forbiddenRole }),
            })
          );
          assert.equal(inviteEsc.status, 403, `Manager cannot invite ${forbiddenRole}`);

          const staffEsc = await staffRoute.POST(
            new NextRequest("http://localhost/api/staff", {
              method: "POST",
              body: JSON.stringify({
                tenantId: "tenant_a",
                email: "esc2@alpha.test",
                name: "Esc",
                role: forbiddenRole,
              }),
            })
          );
          assert.equal(staffEsc.status, 403, `Manager cannot create ${forbiddenRole}`);

          const patchEsc = await staffRoute.PATCH(
            new NextRequest("http://localhost/api/staff", {
              method: "PATCH",
              body: JSON.stringify({ membershipId: "m_cash_a1", role: forbiddenRole }),
            })
          );
          assert.equal(patchEsc.status, 403, `Manager cannot promote to ${forbiddenRole}`);
        }

        const mgrEditOwner = await staffRoute.PATCH(
          new NextRequest("http://localhost/api/staff", {
            method: "PATCH",
            body: JSON.stringify({ membershipId: "m_owner_a", role: "CASHIER" }),
          })
        );
        assert.equal(mgrEditOwner.status, 403, "Manager cannot modify OWNER membership");

        setClerk("clk_cash_a1", "org_a");
        assert.equal(
          (await staffRoute.GET(new NextRequest("http://localhost/api/staff?tenantId=tenant_a"))).status,
          403
        );

        // SCENARIO 4: Cross-tenant membership IDOR & cross-tenant outlet assignment blocked
        setClerk("clk_owner_a", "org_a");
        const crossPatch = await staffRoute.PATCH(
          new NextRequest("http://localhost/api/staff", {
            method: "PATCH",
            body: JSON.stringify({ membershipId: "m_owner_b", role: "CASHIER" }),
          })
        );
        assert.equal(crossPatch.status, 404, "Cross-tenant membership PATCH blocked by RLS");

        const crossDelete = await staffRoute.DELETE(
          new NextRequest("http://localhost/api/staff?membershipId=m_owner_b", { method: "DELETE" })
        );
        assert.equal(crossDelete.status, 404, "Cross-tenant membership DELETE blocked by RLS");

        const crossOutletInvite = await invRoute.POST(
          new NextRequest("http://localhost/api/staff/invitations", {
            method: "POST",
            body: JSON.stringify({
              tenantId: "tenant_a",
              email: "crossoutlet@alpha.test",
              role: "CASHIER",
              outletId: "outlet_b1",
            }),
          })
        );
        assert.equal(crossOutletInvite.status, 403, "Cannot assign foreign outlet on invitation");

        // SCENARIO 5: Staff attendance, shifts, roles & activity RLS scoping
        setClerk("clk_mgr_a1", "org_a");
        const attRes = await attendanceRoute.POST(
          new NextRequest("http://localhost/api/staff/attendance", {
            method: "POST",
            body: JSON.stringify({ membershipId: "m_cash_a1", outletId: "outlet_a1", action: "CLOCK_IN" }),
          })
        );
        assert.equal(attRes.status, 200);
        const attJson = await attRes.json();
        assert.ok(attJson.record?.id);

        const attCrossMember = await attendanceRoute.POST(
          new NextRequest("http://localhost/api/staff/attendance", {
            method: "POST",
            body: JSON.stringify({ membershipId: "m_owner_b", outletId: "outlet_a1", action: "CLOCK_IN" }),
          })
        );
        assert.equal(attCrossMember.status, 403, "Cross-tenant membership attendance clock-in rejected");

        setClerk("clk_cash_a1", "org_a");
        assert.equal(
          (
            await shiftsRoute.GET(
              new NextRequest("http://localhost/api/staff/shifts?tenantId=tenant_a&outletId=outlet_a2")
            )
          ).status,
          403,
          "Outlet-restricted cashier blocked from outlet_a2 shifts"
        );

        setClerk("clk_mgr_a1", "org_a");
        const openShiftRes = await shiftsRoute.POST(
          new NextRequest("http://localhost/api/staff/shifts", {
            method: "POST",
            body: JSON.stringify({
              outletId: "outlet_a1",
              membershipId: "m_cash_a1",
              scheduledDate: "2026-12-02",
              isCashierShift: true,
              openingPaise: 50000,
            }),
          })
        );
        assert.equal(openShiftRes.status, 200);
        const openShiftJson = await openShiftRes.json();

        setClerk("clk_owner_b", "org_b");
        const crossShiftClose = await shiftsRoute.PATCH(
          new NextRequest("http://localhost/api/staff/shifts", {
            method: "PATCH",
            body: JSON.stringify({ shiftId: openShiftJson.shift.id, status: "COMPLETED", closingPaise: 55000 }),
          })
        );
        assert.equal(crossShiftClose.status, 404, "Tenant B cannot close Tenant A shift");

        // Closing a register counts recorded payments, whatever figures the browser sends
        await adminPool.query(`
          INSERT INTO "Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "totalPaise", "isPaid", "updatedAt") VALUES
            ('ord_reg_1', 'tenant_a', 'outlet_a1', 'ORD-REG-1', 'TAKEAWAY', 'TAKEAWAY', 'BILLED', 45000, true, NOW()),
            ('ord_reg_2', 'tenant_a', 'outlet_a1', 'ORD-REG-2', 'TAKEAWAY', 'TAKEAWAY', 'CANCELLED', 99000, true, NOW());
          INSERT INTO "Payment" ("id", "orderId", "tenantId", "outletId", "method", "amountPaise", "refundedPaise", "status", "createdAt") VALUES
            ('pay_reg_1', 'ord_reg_1', 'tenant_a', 'outlet_a1', 'CASH', 30000, 5000, 'PARTIALLY_REFUNDED', (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 second'),
            ('pay_reg_2', 'ord_reg_1', 'tenant_a', 'outlet_a1', 'UPI', 15000, 0, 'COMPLETED', (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 second'),
            ('pay_reg_3', 'ord_reg_2', 'tenant_a', 'outlet_a1', 'CASH', 99000, 0, 'COMPLETED', (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 second');
        `);
        setClerk("clk_mgr_a1", "org_a");
        const closeRegister = () =>
          shiftsRoute.PATCH(
            new NextRequest("http://localhost/api/staff/shifts", {
              method: "PATCH",
              body: JSON.stringify({
                shiftId: openShiftJson.shift.id,
                status: "COMPLETED",
                closingPaise: 74000,
                cashSalesPaise: 1245000,
                expectedCashPaise: 1295000,
              }),
            })
          );
        const closed = await closeRegister();
        assert.equal(closed.status, 200);
        const { shift: closedShift } = await closed.json();
        assert.deepEqual(
          [closedShift.cashSalesPaise, closedShift.cardSalesPaise, closedShift.upiSalesPaise, closedShift.expectedCashPaise, closedShift.cashDifferencePaise],
          [25000, 0, 15000, 75000, -1000],
          "Register totals come from recorded payments"
        );
        assert.equal((await closeRegister()).status, 409, "A closed register cannot be closed again");
        await adminPool.query(`DELETE FROM "Payment" WHERE "id" LIKE 'pay_reg_%'; DELETE FROM "Order" WHERE "id" LIKE 'ord_reg_%'`);

        setClerk("clk_owner_a", "org_a");
        const rolesPost = await rolesRoute.POST(
          new NextRequest("http://localhost/api/staff/roles", {
            method: "POST",
            body: JSON.stringify({
              tenantId: "tenant_a",
              name: "FLOOR_LEAD",
              label: "Floor Lead",
              permissions: ["pos.view"],
            }),
          })
        );
        assert.equal(rolesPost.status, 200);
        assert.equal(
          (await rolesRoute.GET(new NextRequest("http://localhost/api/staff/roles?tenantId=tenant_a"))).status,
          200
        );
        const actRes = await activityRoute.GET(
          new NextRequest("http://localhost/api/staff/activity?tenantId=tenant_a")
        );
        assert.equal(actRes.status, 200);

        // SCENARIO 6: Invitation creation & zero rawToken exposure
        setClerk("clk_owner_a", "org_a");
        const invCreate = await invRoute.POST(
          new NextRequest("http://localhost/api/staff/invitations", {
            method: "POST",
            body: JSON.stringify({
              tenantId: "tenant_a",
              email: "invitee@alpha.test",
              fullName: "Invitee Alpha",
              role: "CASHIER",
              outletId: "outlet_a1",
              outletIds: ["outlet_a1"],
            }),
          })
        );
        assert.equal(invCreate.status, 200);
        const invCreateJson = await invCreate.json();
        assert.equal(invCreateJson.rawToken, undefined, "POST /api/staff/invitations must never return rawToken");
        assert.ok(invCreateJson.inviteUrl?.includes("/staff/accept-invitation/"));
        const rawInvToken = invCreateJson.inviteUrl.split("/staff/accept-invitation/")[1];

        const staffListAfterInv = await (
          await staffRoute.GET(new NextRequest("http://localhost/api/staff?tenantId=tenant_a"))
        ).json();
        assert.equal(staffListAfterInv.pendingInvitations[0]?.rawToken, undefined);
        assert.equal(staffListAfterInv.pendingInvitations[0]?.tokenHash, undefined);

        setClerk(null);
        const publicTokenCheck = await invRoute.GET(
          new NextRequest(`http://localhost/api/staff/invitations?token=${rawInvToken}`)
        );
        assert.equal(publicTokenCheck.status, 200);
        const publicTokenJson = await publicTokenCheck.json();
        assert.equal(publicTokenJson.email, "invitee@alpha.test");
        assert.equal(publicTokenJson.tenantName, "Alpha Kitchen");

        // A withdrawn or expired link says so. RLS hides the restaurant from it, which must not crash the check.
        const linkStatus = async () => {
          const r = await invRoute.GET(new NextRequest(`http://localhost/api/staff/invitations?token=${rawInvToken}`));
          return { status: r.status, error: (await r.json()).error as string };
        };
        await adminPool.query(`UPDATE "StaffInvitation" SET "revokedAt" = NOW() WHERE email = 'invitee@alpha.test'`);
        const revokedLink = await linkStatus();
        assert.equal(revokedLink.status, 410);
        assert.match(revokedLink.error, /revoked/);
        await adminPool.query(
          `UPDATE "StaffInvitation" SET "revokedAt" = NULL, "expiresAt" = NOW() - interval '1 day' WHERE email = 'invitee@alpha.test'`
        );
        const expiredLink = await linkStatus();
        assert.equal(expiredLink.status, 410);
        assert.match(expiredLink.error, /expired/);
        await adminPool.query(
          `UPDATE "StaffInvitation" SET "acceptedAt" = NOW(), "expiresAt" = NOW() + interval '7 days' WHERE email = 'invitee@alpha.test'`
        );
        const usedLink = await linkStatus();
        assert.equal(usedLink.status, 409);
        assert.match(usedLink.error, /already been accepted/);
        await adminPool.query(`UPDATE "StaffInvitation" SET "acceptedAt" = NULL WHERE email = 'invitee@alpha.test'`);
        assert.equal((await linkStatus()).status, 200);

        // Adding staff without an invitation: works for a new person, never for someone else's account
        setClerk("clk_owner_a", "org_a");
        const directAdd = (email: string) =>
          staffRoute.POST(
            new NextRequest("http://localhost/api/staff", {
              method: "POST",
              body: JSON.stringify({ tenantId: "tenant_a", email, name: "Direct Add", role: "CASHIER", outletId: "outlet_a1", sendInvitation: false }),
            })
          );
        const added = await directAdd("direct.add@alpha.test");
        assert.equal(added.status, 200, "an owner can add a new person directly");
        const addedId = (await added.json()).membership.id;
        const addedRow = await adminPool.query(
          `SELECT m.role, m."tenantId", u."clerkId", u."isPlatformAdmin" FROM "Membership" m JOIN "User" u ON u.id = m."userId" WHERE m.id = $1`,
          [addedId]
        );
        assert.deepEqual(addedRow.rows[0], { role: "CASHIER", tenantId: "tenant_a", clerkId: null, isPlatformAdmin: false });
        assert.equal((await directAdd("direct.add@alpha.test")).status, 400, "the same person cannot be added twice");
        await adminPool.query(
          `INSERT INTO "User" (id, email, name, role, "updatedAt") VALUES ('u_stranger', 'stranger@elsewhere.test', 'Private Name', 'OWNER', NOW())`
        );
        const stranger = await directAdd("stranger@elsewhere.test");
        assert.equal(stranger.status, 409, "someone with an account must accept an invitation");
        assert.ok(!(await stranger.text()).includes("Private Name"));
        const strangerRows = await adminPool.query(`SELECT 1 FROM "Membership" WHERE "userId" = 'u_stranger'`);
        assert.equal(strangerRows.rowCount, 0);

        // SCENARIO 6B: a manager cannot hand out, or give themselves, more access than they hold
        setClerk("clk_mgr_a1", "org_a");
        const send = (method: "POST" | "PATCH", body: Record<string, unknown>) =>
          (method === "POST" ? staffRoute.POST : staffRoute.PATCH)(
            new NextRequest("http://localhost/api/staff", { method, body: JSON.stringify({ tenantId: "tenant_a", ...body }) })
          );
        const invite = (body: Record<string, unknown>) =>
          invRoute.POST(
            new NextRequest("http://localhost/api/staff/invitations", {
              method: "POST",
              body: JSON.stringify({ tenantId: "tenant_a", email: "second@alpha.test", ...body }),
            })
          );
        const atOwnOutlet = { role: "CASHIER", outletId: "outlet_a1" };
        for (const [label, res] of [
          ["invite with a permission they lack", await invite({ ...atOwnOutlet, permissions: ["pos.refund"] })],
          ["staff invite with a permission they lack", await send("POST", { email: "second@alpha.test", ...atOwnOutlet, permissions: ["pos.refund"] })],
          ["direct add with a permission they lack", await send("POST", { email: "second@alpha.test", ...atOwnOutlet, sendInvitation: false, permissions: ["pos.refund"] })],
          ["invite to an outlet they cannot use", await invite({ role: "CASHIER", outletId: "outlet_a2" })],
          ["invite a manager covering every outlet", await invite({ role: "MANAGER" })],
          ["clear their own outlet restriction", await send("PATCH", { membershipId: "m_mgr_a1", outletId: null, outletIds: [] })],
          ["change their own outlets at all", await send("PATCH", { membershipId: "m_mgr_a1", outletId: "outlet_a1" })],
          ["move staff to an outlet they cannot use", await send("PATCH", { membershipId: "m_cash_a1", outletId: "outlet_a2" })],
          ["promote staff to a manager covering every outlet", await send("PATCH", { membershipId: "m_cash_a1", role: "MANAGER", outletId: null })],
        ] as const) {
          assert.equal(res.status, 403, `manager must not ${label}`);
        }
        const mgrRow = await adminPool.query(`SELECT "outletId" FROM "Membership" WHERE id = 'm_mgr_a1'`);
        assert.equal(mgrRow.rows[0].outletId, "outlet_a1");
        // RLS already hides other outlets from this manager; the grant rule must refuse them on its own too.
        const { assertMayGrantAccess } = await import("../src/lib/staff-grants");
        await assert.rejects(
          assertMayGrantAccess(null as never, { role: "MANAGER", authorizedOutlets: [{ id: "outlet_a1" }] } as never, {
            role: "CASHIER",
            outletIds: ["outlet_a1", "outlet_a2"],
          }),
          /outlets you have access to/
        );
        // What the edit form really sends when nothing about access changes
        const formSave = await send("PATCH", { membershipId: "m_cash_a1", role: "CASHIER", outletId: "outlet_a1", permissions: null, phone: "555" });
        assert.equal(formSave.status, 200, "a manager can still edit staff at their own outlet");
        assert.equal((await invite({ ...atOwnOutlet, permissions: ["pos.view"] })).status, 200, "a manager can still invite within their own access");
        setClerk("clk_owner_a", "org_a");
        assert.equal((await invite({ role: "MANAGER", email: "third@alpha.test", permissions: ["pos.refund"] })).status, 200, "an owner can grant anything");
        await adminPool.query(`DELETE FROM "StaffInvitation" WHERE email IN ('second@alpha.test', 'third@alpha.test')`);
        setClerk(null);

        // SCENARIO 7: Invitation acceptance spoofing, role ceiling, suspended guard & valid acceptance
        const forgedUnauth = await invAcceptRoute.POST(
          new NextRequest("http://localhost/api/staff/invitations/accept", {
            method: "POST",
            body: JSON.stringify({
              token: rawInvToken,
              clerkUserId: "clk_invitee_a",
              email: "invitee@alpha.test",
            }),
          })
        );
        assert.equal(forgedUnauth.status, 401, "Unauthenticated invitation accept must ignore body identity");

        setClerk("clk_wrong");
        assert.equal(
          (
            await invAcceptRoute.POST(
              new NextRequest("http://localhost/api/staff/invitations/accept", {
                method: "POST",
                body: JSON.stringify({ token: rawInvToken, email: "invitee@alpha.test" }),
              })
            )
          ).status,
          403,
          "Wrong authenticated email blocked from accepting invitation"
        );

        // Tampered OWNER role invitation cannot be accepted even if email matches
        const tamperedToken = "tampered_owner_tok_" + Date.now();
        await adminPool.query(
          `INSERT INTO "StaffInvitation" ("id", "tenantId", "email", "role", "tokenHash", "expiresAt")
           VALUES ('inv_tampered_owner', 'tenant_a', 'wrong@other.test', 'OWNER', $1, NOW() + interval '1 day')`,
          [sha256(tamperedToken)]
        );
        assert.equal(
          (
            await invAcceptRoute.POST(
              new NextRequest("http://localhost/api/staff/invitations/accept", {
                method: "POST",
                body: JSON.stringify({ token: tamperedToken }),
              })
            )
          ).status,
          403,
          "OWNER role cannot be granted via self-service invitation acceptance"
        );

        // Suspended member trying to accept fresh invite for same email must receive 403
        const suspToken = "susp_tok_" + Date.now();
        await adminPool.query(
          `INSERT INTO "StaffInvitation" ("id", "tenantId", "email", "role", "outletId", "tokenHash", "expiresAt")
           VALUES ('inv_susp', 'tenant_a', 'susp@alpha.test', 'CASHIER', 'outlet_a1', $1, NOW() + interval '1 day')`,
          [sha256(suspToken)]
        );
        setClerk("clk_susp_a");
        assert.equal(
          (
            await invAcceptRoute.POST(
              new NextRequest("http://localhost/api/staff/invitations/accept", {
                method: "POST",
                body: JSON.stringify({ token: suspToken }),
              })
            )
          ).status,
          403,
          "Suspended staff membership must not be reactivated via invitation accept"
        );

        // Revoked & expired token rejection (410)
        const revokedTok = "rev_tok_" + Date.now();
        const expiredTok = "exp_tok_" + Date.now();
        await adminPool.query(
          `INSERT INTO "StaffInvitation" ("id", "tenantId", "email", "role", "tokenHash", "expiresAt", "revokedAt")
           VALUES ('inv_rev', 'tenant_a', 'invitee@alpha.test', 'CASHIER', $1, (NOW() AT TIME ZONE 'UTC') + interval '1 day', NOW()),
                  ('inv_exp', 'tenant_a', 'invitee@alpha.test', 'CASHIER', $2, (NOW() AT TIME ZONE 'UTC') - interval '1 hour', NULL)`,
          [sha256(revokedTok), sha256(expiredTok)]
        );
        setClerk("clk_invitee_a");
        assert.equal(
          (
            await invAcceptRoute.POST(
              new NextRequest("http://localhost/api/staff/invitations/accept", {
                method: "POST",
                body: JSON.stringify({ token: revokedTok }),
              })
            )
          ).status,
          410
        );
        assert.equal(
          (
            await invAcceptRoute.POST(
              new NextRequest("http://localhost/api/staff/invitations/accept", {
                method: "POST",
                body: JSON.stringify({ token: expiredTok }),
              })
            )
          ).status,
          410
        );

        // Valid invitation accept (also verify foreign outlet inside tampered outletIdsJson is stripped/never linked)
        await adminPool.query(
          `UPDATE "StaffInvitation" SET "outletIdsJson" = '["outlet_a1","outlet_b1"]' WHERE "id" = $1`,
          [invCreateJson.invitationId]
        );
        const validAccept = await invAcceptRoute.POST(
          new NextRequest("http://localhost/api/staff/invitations/accept", {
            method: "POST",
            body: JSON.stringify({ token: rawInvToken }),
          })
        );
        assert.equal(validAccept.status, 200);
        const validAcceptJson = await validAccept.json();
        assert.equal(validAcceptJson.role, "CASHIER");

        const linkedOutlets = await adminPool.query(
          `SELECT "outletId" FROM "OutletMember" WHERE "membershipId" = $1`,
          [validAcceptJson.membershipId]
        );
        assert.deepEqual(
          linkedOutlets.rows.map((r) => r.outletId),
          ["outlet_a1"],
          "Cross-tenant outlet IDs must never be linked during invitation acceptance"
        );

        // SCENARIO 8: Concurrent invitation acceptance race (`Promise.all`) creates exactly ONE membership
        setClerk("clk_owner_a", "org_a");
        const raceInv = await invRoute.POST(
          new NextRequest("http://localhost/api/staff/invitations", {
            method: "POST",
            body: JSON.stringify({
              tenantId: "tenant_a",
              email: "race@alpha.test",
              fullName: "Race Invitee",
              role: "WAITER",
              outletId: "outlet_a1",
            }),
          })
        );
        const raceToken = (await raceInv.json()).inviteUrl.split("/staff/accept-invitation/")[1];
        setClerk("clk_race_a");
        const raceResults = await Promise.all([
          invAcceptRoute.POST(
            new NextRequest("http://localhost/api/staff/invitations/accept", {
              method: "POST",
              body: JSON.stringify({ token: raceToken }),
            })
          ),
          invAcceptRoute.POST(
            new NextRequest("http://localhost/api/staff/invitations/accept", {
              method: "POST",
              body: JSON.stringify({ token: raceToken }),
            })
          ),
          invAcceptRoute.POST(
            new NextRequest("http://localhost/api/staff/invitations/accept", {
              method: "POST",
              body: JSON.stringify({ token: raceToken }),
            })
          ),
        ]);
        for (const r of raceResults) {
          assert.equal(r.status, 200, "Concurrent accept resolves cleanly (initial or idempotent)");
        }
        const raceMemCount = await adminPool.query(
          `SELECT COUNT(*)::int AS cnt FROM "Membership" WHERE "userId" = 'u_race_a' AND "tenantId" = 'tenant_a'`
        );
        assert.equal(raceMemCount.rows[0].cnt, 1, "Concurrent invitation accept created exactly one membership");

        // SCENARIO 9: Customer CRUD, outlet validation & cross-tenant isolation
        setClerk("clk_owner_a", "org_a");
        const badOutletCust = await customersRoute.POST(
          new NextRequest("http://localhost/api/customers", {
            method: "POST",
            body: JSON.stringify({
              name: "Cross Guest",
              phone: "9998887771",
              preferredOutletId: "outlet_b1",
            }),
          })
        );
        assert.equal(badOutletCust.status, 403, "Cross-tenant preferredOutletId rejected");

        const createCustA = await customersRoute.POST(
          new NextRequest("http://localhost/api/customers", {
            method: "POST",
            body: JSON.stringify({
              name: "Alpha New Guest",
              phone: "9998887772",
              preferredOutletId: "outlet_a1",
              welcomeBonus: true,
              marketingOptIn: true,
            }),
          })
        );
        assert.equal(createCustA.status, 200);
        const custNewJson = await createCustA.json();
        const createdCustId = custNewJson.customer.id;
        assert.equal(custNewJson.customer.loyaltyPoints, 50);

        const custListA = await (
          await customersRoute.GET(new NextRequest("http://localhost/api/customers?tenantId=tenant_a"))
        ).json();
        assert.ok(custListA.customers.every((c: any) => c.tenantId === "tenant_a"));
        assert.equal(
          custListA.customers.some((c: any) => c.id === "cust_b1"),
          false,
          "Tenant A cannot see Tenant B customer"
        );

        const csvRes = await customersRoute.GET(
          new NextRequest("http://localhost/api/customers?tenantId=tenant_a&export=csv")
        );
        assert.equal(csvRes.status, 200);
        const csvText = await csvRes.text();
        assert.ok(csvText.includes("Alpha New Guest"));
        assert.equal(csvText.includes("Beta Guest"), false);

        setClerk("clk_owner_b", "org_b");
        assert.equal(
          (
            await customerIdRoute.GET(new NextRequest(`http://localhost/api/customers/${createdCustId}`), {
              params: Promise.resolve({ id: createdCustId }),
            })
          ).status,
          404
        );
        assert.equal(
          (
            await customerIdRoute.PATCH(
              new NextRequest(`http://localhost/api/customers/${createdCustId}`, {
                method: "PATCH",
                body: JSON.stringify({ name: "Hacked" }),
              }),
              { params: Promise.resolve({ id: createdCustId }) }
            )
          ).status,
          404
        );
        assert.equal(
          (
            await customerIdRoute.DELETE(
              new NextRequest(`http://localhost/api/customers/${createdCustId}`, { method: "DELETE" }),
              { params: Promise.resolve({ id: createdCustId }) }
            )
          ).status,
          404
        );

        // Delete works for owning Tenant A
        setClerk("clk_owner_a", "org_a");
        assert.equal(
          (
            await customerIdRoute.DELETE(
              new NextRequest(`http://localhost/api/customers/${createdCustId}`, { method: "DELETE" }),
              { params: Promise.resolve({ id: createdCustId }) }
            )
          ).status,
          200
        );

        // SCENARIO 10: Customer feedback, offers/coupons & WhatsApp campaign dispatch under RLS
        setClerk("clk_owner_a", "org_a");
        const fbGetA = await (
          await feedbackRoute.GET(new NextRequest("http://localhost/api/customers/feedback?tenantId=tenant_a"))
        ).json();
        assert.equal(fbGetA.feedbacks.length, 1);
        assert.equal(fbGetA.feedbacks[0].id, "fb_a1");

        const compPost = await feedbackRoute.POST(
          new NextRequest("http://localhost/api/customers/feedback", {
            method: "POST",
            body: JSON.stringify({ customerName: "Alpha Loyalist", rating: 2, comment: "Cold fries" }),
          })
        );
        assert.equal(compPost.status, 200);
        const compId = (await compPost.json()).complaint.id;
        const compPatch = await feedbackRoute.PATCH(
          new NextRequest("http://localhost/api/customers/feedback", {
            method: "PATCH",
            body: JSON.stringify({ complaintId: compId, status: "RESOLVED", resolutionNotes: "Replaced" }),
          })
        );
        assert.equal(compPatch.status, 200);

        // A restaurant that never made an offer has none; WELCOME100 used to exist in every restaurant
        const noOffers = await offersRoute.GET(new NextRequest("http://localhost/api/customers/offers"));
        assert.deepEqual((await noOffers.json()).coupons, []);
        const madeOffer = await offersRoute.POST(
          new NextRequest("http://localhost/api/customers/offers", {
            method: "POST",
            body: JSON.stringify({
              action: "SAVE_COUPON",
              coupon: { code: "WELCOME100", title: "Hundred off", discountType: "FLAT", discountValue: 100, minOrderValuePaise: 50000 },
            }),
          })
        );
        assert.equal(madeOffer.status, 200);

        const couponCrossOutlet = await offersRoute.POST(
          new NextRequest("http://localhost/api/customers/offers", {
            method: "POST",
            body: JSON.stringify({
              action: "VALIDATE_COUPON",
              code: "WELCOME100",
              orderSubtotalPaise: 100000,
              outletId: "outlet_b1",
            }),
          })
        );
        assert.equal(couponCrossOutlet.status, 403);

        const couponValid = await offersRoute.POST(
          new NextRequest("http://localhost/api/customers/offers", {
            method: "POST",
            body: JSON.stringify({
              action: "VALIDATE_COUPON",
              code: "WELCOME100",
              orderSubtotalPaise: 100000,
              outletId: "outlet_a1",
            }),
          })
        );
        assert.equal((await couponValid.json()).valid, true);

        // Both chosen days of an offer count in full, by the restaurant's clock (India here)
        const offersCall = async (body: object) => {
          const res = await offersRoute.POST(
            new NextRequest("http://localhost/api/customers/offers", { method: "POST", body: JSON.stringify(body) })
          );
          assert.equal(res.status, 200);
          return res.json();
        };
        const day = (n: number) => addDaysToDateString(getTimeZoneDateString(new Date(), "Asia/Kolkata"), n);
        const asSavedBefore = (d: string) => new Date(d).toISOString();
        const offerError = async (validFrom: string, validUntil: string) => {
          const { coupon } = await offersCall({
            action: "SAVE_COUPON",
            coupon: { id: "c-days", code: "DAYS10", title: "Days", discountType: "PERCENT", discountValue: 10, validFrom, validUntil },
          });
          assert.deepEqual([coupon.validFrom, coupon.validUntil], [validFrom, validUntil]);
          const r = await offersCall({ action: "VALIDATE_COUPON", code: "DAYS10", orderSubtotalPaise: 100000, outletId: "outlet_a1" });
          return r.valid ? null : r.error;
        };
        for (const form of [(d: string) => d, asSavedBefore]) {
          assert.equal(await offerError(form(day(0)), form(day(0))), null, "a one-day offer works all of today");
          assert.match(await offerError(form(day(-2)), form(day(-1))), /expired/);
          assert.match(await offerError(form(day(1)), form(day(2))), /not yet active/);
        }
        await offersCall({ action: "DELETE_COUPON", couponId: "c-days" });

        const period = (from: string, until: string, tz: string) => {
          const p = getOfferPeriod(from, until, tz);
          return [p.start?.toISOString(), p.end?.toISOString()];
        };
        const india = ["2026-12-23T18:30:00.000Z", "2026-12-25T18:29:59.999Z"];
        assert.deepEqual(period("2026-12-24", "2026-12-25", "Asia/Kolkata"), india);
        assert.deepEqual(period("2026-12-24T00:00:00.000Z", "2026-12-25T00:00:00.000Z", "Asia/Kolkata"), india);
        assert.deepEqual(period("2026-12-24", "2026-12-25", "America/New_York"), ["2026-12-24T05:00:00.000Z", "2026-12-26T04:59:59.999Z"]);
        const exact = ["2026-12-24T10:15:00.000Z", "2026-12-24T12:45:30.000Z"];
        assert.deepEqual(period(exact[0], exact[1], "Asia/Kolkata"), exact);

        const campCreate = await campaignsRoute.POST(
          new NextRequest("http://localhost/api/customers/campaigns", {
            method: "POST",
            body: JSON.stringify({
              action: "CREATE_CAMPAIGN",
              title: "VIP Treat",
              segment: "ALL",
              messageTemplate: "Hello guest!",
            }),
          })
        );
        const campId = (await campCreate.json()).campaign.id;
        const campDispatch = await campaignsRoute.POST(
          new NextRequest("http://localhost/api/customers/campaigns", {
            method: "POST",
            body: JSON.stringify({ action: "DISPATCH_CAMPAIGN", campaignId: campId }),
          })
        );
        // Nothing sends campaign messages yet, so the app must say so and record no message
        assert.equal(campDispatch.status, 501);
        assert.match((await campDispatch.json()).error, /No message was sent/);
        const promoLogs = await adminPool.query(`SELECT count(*) AS n FROM "WhatsAppDeliveryLog" WHERE "templateName" LIKE 'promo_%'`);
        assert.equal(Number(promoLogs.rows[0].n), 0);
        const listCampaigns = async () =>
          (await (await campaignsRoute.GET(new NextRequest("http://localhost/api/customers/campaigns"))).json()).campaigns;
        assert.deepEqual((await listCampaigns()).map((c: any) => [c.title, c.status]), [["VIP Treat", "DRAFT"]]);
        // One an older version marked as sent is shown as the draft it was
        await adminPool.query(
          `UPDATE "IntegrationConfig" SET "configJson" = $1 WHERE "tenantId" = 'tenant_a' AND provider = 'crm_campaigns_roster'`,
          [JSON.stringify({ campaigns: [
            { id: campId, title: "VIP Treat", status: "COMPLETED", sentAt: "2026-12-01T00:00:00Z", deliveredCount: 40, readCount: 34 },
            { id: "camp-winback", title: "Sample", status: "COMPLETED", deliveredCount: 27, readCount: 22 },
          ] })]
        );
        assert.deepEqual(
          (await listCampaigns()).map((c: any) => [c.title, c.status, c.deliveredCount, c.readCount, c.sentAt]),
          [["VIP Treat", "DRAFT", 0, 0, undefined]]
        );

        // SCENARIO 11: Loyalty EARN + foreign order rejection + idempotent EARN
        setClerk("clk_owner_a", "org_a");
        const earnForeignOrder = await loyaltyRoute.POST(
          new NextRequest("http://localhost/api/customers/loyalty", {
            method: "POST",
            body: JSON.stringify({
              action: "EARN",
              customerId: "cust_a1",
              orderId: "ord_b1",
              eligibleAmountPaise: 200000,
            }),
          })
        );
        assert.equal(earnForeignOrder.status, 404, "Foreign orderId rejected on EARN");

        // Staff who only bill cannot change points by hand: a sale does it, against the bill
        setClerk("clk_cash_a1", "org_a");
        for (const body of [
          { action: "EARN", customerId: "cust_a1", eligibleAmountPaise: 100000000 },
          { action: "REDEEM", customerId: "cust_a1", pointsToRedeem: 50 },
        ]) {
          const refused = await loyaltyRoute.POST(
            new NextRequest("http://localhost/api/customers/loyalty", { method: "POST", body: JSON.stringify(body) })
          );
          assert.equal(refused.status, 403, `Cashier cannot ${body.action} points by hand`);
        }
        setClerk("clk_owner_a", "org_a");

        const earn1 = await loyaltyRoute.POST(
          new NextRequest("http://localhost/api/customers/loyalty", {
            method: "POST",
            body: JSON.stringify({
              action: "EARN",
              customerId: "cust_a1",
              orderId: "ord_a1",
              eligibleAmountPaise: 60000, // 50 + 30 = 80 points
            }),
          })
        );
        assert.equal(earn1.status, 200);
        const earn1Json = await earn1.json();
        assert.equal(earn1Json.pointsEarned, 30);
        assert.equal(earn1Json.newBalance, 80);

        const earnRepeat = await loyaltyRoute.POST(
          new NextRequest("http://localhost/api/customers/loyalty", {
            method: "POST",
            body: JSON.stringify({
              action: "EARN",
              customerId: "cust_a1",
              orderId: "ord_a1",
              eligibleAmountPaise: 60000,
            }),
          })
        );
        assert.equal(earnRepeat.status, 200);
        assert.equal((await earnRepeat.json()).alreadyProcessed, true);

        // SCENARIO 12: Concurrent Loyalty REDEEM race (`Promise.all`) blocks negative balance
        // Balance = 80 pts; minRedemption = 50; fire two concurrent REDEEM requests of 50 pts each
        const [redeemA, redeemB] = await Promise.all([
          loyaltyRoute.POST(
            new NextRequest("http://localhost/api/customers/loyalty", {
              method: "POST",
              body: JSON.stringify({
                action: "REDEEM",
                customerId: "cust_a1",
                pointsToRedeem: 50,
                orderSubtotalPaise: 500000,
              }),
            })
          ),
          loyaltyRoute.POST(
            new NextRequest("http://localhost/api/customers/loyalty", {
              method: "POST",
              body: JSON.stringify({
                action: "REDEEM",
                customerId: "cust_a1",
                pointsToRedeem: 50,
                orderSubtotalPaise: 500000,
              }),
            })
          ),
        ]);
        const redeemStatuses = [redeemA.status, redeemB.status].sort();
        assert.deepEqual(
          redeemStatuses,
          [200, 400],
          "Exactly one concurrent REDEEM succeeds and one fails atomically with Insufficient loyalty balance"
        );
        const balAfterRedeem = await adminPool.query(
          `SELECT "loyaltyPoints" FROM "Customer" WHERE "id" = 'cust_a1'`
        );
        assert.equal(balAfterRedeem.rows[0].loyaltyPoints, 30, "Atomic balance never goes negative");

        // SCENARIO 13: Loyalty ADJUST & cross-tenant REVERSE rejection
        const badAdjust = await loyaltyRoute.POST(
          new NextRequest("http://localhost/api/customers/loyalty", {
            method: "POST",
            body: JSON.stringify({ action: "ADJUST", customerId: "cust_a1", points: -100, reason: "Too low" }),
          })
        );
        assert.equal(badAdjust.status, 400);

        const goodAdjust = await loyaltyRoute.POST(
          new NextRequest("http://localhost/api/customers/loyalty", {
            method: "POST",
            body: JSON.stringify({ action: "ADJUST", customerId: "cust_a1", points: 20, reason: "Service recovery" }),
          })
        );
        assert.equal(goodAdjust.status, 200);
        assert.equal((await goodAdjust.json()).newBalance, 50);

        setClerk("clk_owner_b", "org_b");
        const crossReverse = await loyaltyRoute.POST(
          new NextRequest("http://localhost/api/customers/loyalty", {
            method: "POST",
            body: JSON.stringify({ action: "REVERSE", orderId: "ord_a1" }),
          })
        );
        assert.equal(crossReverse.status, 404, "Tenant B cannot reverse Tenant A order loyalty");

        // SCENARIO 14: Concurrent Loyalty REVERSE race & replay guard (`Promise.all`)
        setClerk("clk_owner_a", "org_a");
        const revRace = await Promise.all([
          loyaltyRoute.POST(
            new NextRequest("http://localhost/api/customers/loyalty", {
              method: "POST",
              body: JSON.stringify({ action: "REVERSE", orderId: "ord_a1" }),
            })
          ),
          loyaltyRoute.POST(
            new NextRequest("http://localhost/api/customers/loyalty", {
              method: "POST",
              body: JSON.stringify({ action: "REVERSE", orderId: "ord_a1" }),
            })
          ),
          loyaltyRoute.POST(
            new NextRequest("http://localhost/api/customers/loyalty", {
              method: "POST",
              body: JSON.stringify({ action: "REVERSE", orderId: "ord_a1" }),
            })
          ),
        ]);
        const revStatuses = revRace.map((r) => r.status).sort();
        assert.deepEqual(
          revStatuses,
          [200, 409, 409],
          "Concurrent REVERSE executes exactly once; subsequent replays rejected 409"
        );
        const revRows = await adminPool.query(
          `SELECT COUNT(*)::int AS cnt FROM "LoyaltyTxn" WHERE "customerId" = 'cust_a1' AND "type" = 'REFUND_REVERSAL'`
        );
        assert.equal(revRows.rows[0].cnt, 1, "Only one REFUND_REVERSAL row persisted");

        const balAfterReverse = await adminPool.query(
          `SELECT "loyaltyPoints" FROM "Customer" WHERE "id" = 'cust_a1'`
        );
        assert.equal(balAfterReverse.rows[0].loyaltyPoints, 20, "Earned 30 points cleanly reversed from 50 -> 20");

        // SCENARIO 15: Rollback context reset & concurrent PG_POOL_MAX=1 burst
        let rolledBack = false;
        try {
          await withRlsTransaction(
            { userId: "u_owner_a", tenantId: "tenant_a", accessMode: "tenant_member" },
            async () => {
              throw new Error("Simulated rollback error");
            }
          );
        } catch {
          rolledBack = true;
        }
        assert.equal(rolledBack, true);

        await appPrisma.$transaction(async (tx) => {
          const settings: any[] = await tx.$queryRaw`
            SELECT
              NULLIF(current_setting('app.current_user_id', true), '') AS uid,
              NULLIF(current_setting('app.current_tenant_id', true), '') AS tid,
              NULLIF(current_setting('app.access_mode', true), '') AS mode
          `;
          assert.equal(settings[0].uid, null, "No user context leak on pooled connection after rollback");
          assert.equal(settings[0].tid, null, "No tenant context leak on pooled connection after rollback");
          assert.equal(settings[0].mode, null, "No access_mode leak on pooled connection after rollback");
        });

        setClerk("clk_owner_a", "org_a");
        const burst = await Promise.all([
          staffRoute.GET(new NextRequest("http://localhost/api/staff?tenantId=tenant_a")),
          customersRoute.GET(new NextRequest("http://localhost/api/customers?tenantId=tenant_a")),
          loyaltyRoute.GET(new NextRequest("http://localhost/api/customers/loyalty?tenantId=tenant_a")),
          offersRoute.GET(new NextRequest("http://localhost/api/customers/offers?tenantId=tenant_a")),
          feedbackRoute.GET(new NextRequest("http://localhost/api/customers/feedback?tenantId=tenant_a")),
        ]);
        for (const res of burst) {
          assert.equal(res.status, 200, "Concurrent burst on PG_POOL_MAX=1 completed without deadlock");
        }

        assert.equal(unexpectedErrors.length, 0, `Unexpected async/runtime errors: ${unexpectedErrors.join("; ")}`);

        console.log("STAFF_CUSTOMER_RLS_INTEGRATION_SUITE_PASSED", {
          postgresqlVersion: roleInfo.rows[0].ver,
          roleTested: "restronex_app (NOBYPASSRLS)",
          pgPoolMax: appPool.options.max,
          nestedTransactionsDetected: 0,
          arrayTransactionsDetected: 0,
          scenariosPassed: 15,
          unexpectedErrors: unexpectedErrors.length,
        });
      } finally {
        await rawAppPrisma.$disconnect();
        if (!(appPool as any).ending && !(appPool as any).ended) {
          await appPool.end();
        }
      }
    } finally {
      if (!(adminPool as any).ending && !(adminPool as any).ended) {
        await adminPool.end();
      }
    }
  } finally {
    try {
      spawnSync(findPgBin("pg_ctl"), ["-D", dataDir, "stop", "-m", "immediate"], { stdio: "ignore" });
    } catch {}
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
    if (fs.existsSync(logFile)) fs.rmSync(logFile, { force: true });
  }
}

main().catch((err) => {
  console.error("STAFF_CUSTOMER_RLS_INTEGRATION_FAILED:", err);
  process.exit(1);
});
