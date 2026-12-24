/**
 * Isolated Tables / Reservations / Tokens / KDS PostgreSQL 17 RLS Integration Suite (Phase 2C-2C)
 * Exercises the REAL Next.js handlers in `/api/tables`, `/api/reservations`, `/api/tokens`,
 * `/api/kds` and `/api/kds/simulate` with real `server-auth`, `rls-context` and
 * `order-ingestion` modules against an ephemeral PostgreSQL 17 cluster, connected strictly
 * as the `NOBYPASSRLS` `restronex_app` role with `PG_POOL_MAX = 1`.
 */
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import jwt from "jsonwebtoken";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { NextRequest } from "next/server";

const PORT = 55436;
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
  clk_nomem: { email: "nomem@alpha.test", name: "No Membership" },
  clk_owner_b: { email: "ownerb@beta.test", name: "Owner B" },
  clk_kitchen_a1: { email: "kitchena1@alpha.test", name: "Kitchen A1" },
  clk_waiter_a1: { email: "waitera1@alpha.test", name: "Waiter A1" },
  clk_mgr_b1: { email: "mgrb1@beta.test", name: "Manager B1" },
};

const orgDirectory: Record<string, { name: string; slug: string }> = {
  org_a: { name: "Alpha Kitchen", slug: "alpha" },
  org_b: { name: "Beta Bistro", slug: "beta" },
};

// Mock Next headers & Clerk SDK cleanly before loading app modules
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
      clerkClient: async () => ({
        organizations: {
          getOrganization: async ({ organizationId }: { organizationId: string }) =>
            orgDirectory[organizationId] || { name: "Unknown Org", slug: "unknown" },
        },
      }),
    };
  }
  return originalLoad.apply(this, arguments);
};

async function main() {
  const dataDir = `/tmp/restronex_floor_pg_${process.pid}`;
  const logFile = `/tmp/restronex_floor_pg_${process.pid}.log`;

  if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });

  const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/restronex_floor_rls_test`;
  const appUrl = `postgresql://restronex_app:isolated_rls_pass@127.0.0.1:${PORT}/restronex_floor_rls_test`;

  // Guarantee complete isolation from live .env / Supabase and enforce PG_POOL_MAX=1
  process.env.DATABASE_URL = appUrl;
  process.env.DIRECT_URL = adminUrl;
  process.env.PG_POOL_MAX = "1";
  process.env.JWT_SECRET = "test-jwt-secret-isolated-floor-rls-32chars!!!";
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
      "restronex_floor_rls_test",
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

      // Seed multi-tenant & outlet fixtures using postgres owner role
      await adminPool.query(`
        INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
          ('u_owner_a', 'clk_owner_a', 'ownera@alpha.test', 'Owner A', 'OWNER', false, NOW()),
          ('u_mgr_a1',  'clk_mgr_a1',  'mgra1@alpha.test',  'Manager A1', 'MANAGER', false, NOW()),
          ('u_cash_a1', 'clk_cash_a1', 'casha1@alpha.test', 'Cashier A1', 'CASHIER', false, NOW()),
          ('u_susp_a',  'clk_susp_a',  'susp@alpha.test',   'Suspended A', 'CASHIER', false, NOW()),
          ('u_nomem',   'clk_nomem',   'nomem@alpha.test',  'No Membership', 'STAFF', false, NOW()),
          ('u_owner_b', 'clk_owner_b', 'ownerb@beta.test',  'Owner B', 'OWNER', false, NOW());

        INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "featuresJson", "maxOutlets", "maxUsers") VALUES
          ('plan_growth', 'Growth', 'growth', 199900, 1999000, '["pos","kds","inventory"]', 5, 50);

        INSERT INTO "Tenant" ("id", "clerkOrgId", "name", "slug", "businessType", "email", "phone", "status", "updatedAt") VALUES
          ('tenant_a', 'org_a', 'Alpha Kitchen', 'alpha', 'QSR', 'a@alpha.test', '111', 'ACTIVE', NOW()),
          ('tenant_b', 'org_b', 'Beta Bistro',   'beta',  'QSR', 'b@beta.test',  '222', 'ACTIVE', NOW());

        INSERT INTO "RestaurantSetting" ("id", "tenantId", "receiptHeader", "autoPrintBill", "autoSendWhatsAppInvoice") VALUES
          ('rs_a', 'tenant_a', 'Alpha Kitchen', false, false),
          ('rs_b', 'tenant_b', 'Beta Bistro',   false, false);

        INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "currentPeriodStart", "currentPeriodEnd") VALUES
          ('sub_a', 'tenant_a', 'plan_growth', 'ACTIVE', NOW() - interval '5 days', NOW() + interval '30 days'),
          ('sub_b', 'tenant_b', 'plan_growth', 'ACTIVE', NOW() - interval '5 days', NOW() + interval '30 days');

        INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "address", "city", "phone", "status", "updatedAt") VALUES
          ('outlet_a1', 'tenant_a', 'Alpha Outlet 1', 'a1', 'Addr A1', 'BLR', '111', 'ACTIVE', NOW()),
          ('outlet_a2', 'tenant_a', 'Alpha Outlet 2', 'a2', 'Addr A2', 'BLR', '112', 'ACTIVE', NOW()),
          ('outlet_b1', 'tenant_b', 'Beta Outlet 1',  'b1', 'Addr B1', 'BLR', '211', 'ACTIVE', NOW());

        INSERT INTO "Membership" ("id", "userId", "tenantId", "role", "status", "outletId", "updatedAt") VALUES
          ('m_owner_a', 'u_owner_a', 'tenant_a', 'OWNER',   'ACTIVE',    NULL,        NOW()),
          ('m_mgr_a1',  'u_mgr_a1',  'tenant_a', 'MANAGER', 'ACTIVE',    'outlet_a1', NOW()),
          ('m_cash_a1', 'u_cash_a1', 'tenant_a', 'CASHIER', 'ACTIVE',    'outlet_a1', NOW()),
          ('m_susp_a',  'u_susp_a',  'tenant_a', 'CASHIER', 'SUSPENDED', 'outlet_a1', NOW()),
          ('m_owner_b', 'u_owner_b', 'tenant_b', 'OWNER',   'ACTIVE',    NULL,        NOW());

        INSERT INTO "Table" ("id", "tenantId", "outletId", "number", "qrToken", "qrOrderingEnabled") VALUES
          ('tbl_a1', 'tenant_a', 'outlet_a1', 'T1', 'qr_a1_secret', true),
          ('tbl_a2', 'tenant_a', 'outlet_a2', 'T2', 'qr_a2_secret', true),
          ('tbl_b1', 'tenant_b', 'outlet_b1', 'T9', 'qr_b1_secret', true);

        INSERT INTO "MenuCategory" ("id", "tenantId", "name", "slug") VALUES
          ('cat_a', 'tenant_a', 'Waffles', 'waffles'),
          ('cat_b', 'tenant_b', 'Burgers', 'burgers');

        INSERT INTO "MenuItem" ("id", "tenantId", "categoryId", "name", "pricePaise", "isActive", "isSoldOut") VALUES
          ('mi_a1', 'tenant_a', 'cat_a', 'Belgian Waffle', 20000, true, false),
          ('mi_b1', 'tenant_b', 'cat_b', 'Beta Burger',    25000, true, false);

        INSERT INTO "InventoryItem" ("id", "tenantId", "outletId", "name", "unit", "currentStock") VALUES
          ('inv_batter_a1', 'tenant_a', 'outlet_a1', 'Waffle Batter', 'PORTION', 100),
          ('inv_bun_b1',    'tenant_b', 'outlet_b1', 'Burger Bun',    'PCS',     100);

        INSERT INTO "Recipe" ("id", "menuItemId", "yieldQty") VALUES
          ('rec_a1', 'mi_a1', 1);

        INSERT INTO "RecipeIngredient" ("id", "recipeId", "inventoryItemId", "quantity") VALUES
          ('ri_a1', 'rec_a1', 'inv_batter_a1', 2);

        INSERT INTO "Customer" ("id", "tenantId", "name", "phone", "loyaltyPoints") VALUES
          ('cust_a1', 'tenant_a', 'Alpha Guest', '9990001111', 50),
          ('cust_b1', 'tenant_b', 'Beta Guest',  '8880002222', 80);

        INSERT INTO "Order" ("id", "tenantId", "outletId", "tableId", "orderNumber", "type", "serviceMode", "status", "totalPaise", "isPaid", "updatedAt") VALUES
          ('ord_a1', 'tenant_a', 'outlet_a1', 'tbl_a1', 'ORD-A1', 'DINE_IN', 'DINE_IN',  'PLACED', 20000, false, NOW()),
          ('ord_a2', 'tenant_a', 'outlet_a2', 'tbl_a2', 'ORD-A2', 'DINE_IN', 'DINE_IN',  'PLACED', 15000, false, NOW()),
          ('ord_b1', 'tenant_b', 'outlet_b1', 'tbl_b1', 'ORD-B1', 'DINE_IN', 'DINE_IN',  'PLACED', 25000, false, NOW());

        INSERT INTO "OrderItem" ("id", "orderId", "menuItemId", "name", "quantity", "unitPricePaise", "totalPaise") VALUES
          ('oi_a1', 'ord_a1', 'mi_a1', 'Belgian Waffle', 1, 20000, 20000),
          ('oi_b1', 'ord_b1', 'mi_b1', 'Beta Burger',    1, 25000, 25000);

        INSERT INTO "PaymentAttempt" ("id", "tenantId", "outletId", "orderId", "gatewayType", "amountPaise", "currency", "status", "updatedAt") VALUES
          ('pa_a1', 'tenant_a', 'outlet_a1', 'ord_a1', 'DIRECT_RAZORPAY', 20000, 'INR', 'PENDING', NOW());

        INSERT INTO "AuditLog" ("id", "tenantId", "userId", "action", "entity", "entityId") VALUES
          ('al_a1', 'tenant_a', 'u_owner_a', 'SEED_A', 'Order', 'ord_a1'),
          ('al_b1', 'tenant_b', 'u_owner_b', 'SEED_B', 'Order', 'ord_b1');
      `);

      await adminPool.query(`
        INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "isPlatformAdmin", "updatedAt") VALUES
          ('u_kitchen_a1', 'clk_kitchen_a1', 'kitchena1@alpha.test', 'Kitchen A1', 'STAFF', false, NOW()),
          ('u_waiter_a1',  'clk_waiter_a1',  'waitera1@alpha.test',  'Waiter A1',  'STAFF', false, NOW()),
          ('u_mgr_b1',     'clk_mgr_b1',     'mgrb1@beta.test',      'Manager B1', 'MANAGER', false, NOW());

        INSERT INTO "Membership" ("id", "userId", "tenantId", "role", "status", "outletId", "updatedAt") VALUES
          ('m_kitchen_a1', 'u_kitchen_a1', 'tenant_a', 'KITCHEN_STAFF', 'ACTIVE', 'outlet_a1', NOW()),
          ('m_waiter_a1',  'u_waiter_a1',  'tenant_a', 'WAITER',        'ACTIVE', 'outlet_a1', NOW()),
          ('m_mgr_b1',     'u_mgr_b1',     'tenant_b', 'MANAGER',       'ACTIVE', 'outlet_b1', NOW());

        UPDATE "Table" SET "status" = 'OCCUPIED', "currentOrderId" = 'ord_a1', "orderTotalPaise" = 20000 WHERE "id" = 'tbl_a1';
        UPDATE "Table" SET "status" = 'OCCUPIED', "currentOrderId" = 'ord_b1' WHERE "id" = 'tbl_b1';

        INSERT INTO "Table" ("id", "tenantId", "outletId", "number", "status", "qrToken", "qrOrderingEnabled") VALUES
          ('tbl_a1b', 'tenant_a', 'outlet_a1', 'T3', 'AVAILABLE', 'qr_a1b_secret', true),
          ('tbl_a1c', 'tenant_a', 'outlet_a1', 'T4', 'AVAILABLE', 'qr_a1c_secret', true),
          ('tbl_a1d', 'tenant_a', 'outlet_a1', 'T5', 'AVAILABLE', NULL, true);

        INSERT INTO "Payment" ("id", "orderId", "tenantId", "outletId", "method", "amountPaise", "status", "razorpayPaymentId", "upiVpa") VALUES
          ('pay_a1', 'ord_a1', 'tenant_a', 'outlet_a1', 'UPI', 20000, 'PENDING', 'pay_rzp_secret', 'guest@upi');

        INSERT INTO "Reservation" ("id", "tenantId", "outletId", "name", "phone", "partySize", "date", "status") VALUES
          ('res_a1',  'tenant_a', 'outlet_a1', 'Res A1',  '9000000001', 2, NOW() + interval '1 hour', 'BOOKED'),
          ('res_a1b', 'tenant_a', 'outlet_a1', 'Res A1b', '9000000002', 4, NOW() + interval '1 hour', 'BOOKED'),
          ('res_a1c', 'tenant_a', 'outlet_a1', 'Res A1c', '9000000003', 2, NOW() + interval '1 hour', 'CANCELLED'),
          ('res_a2',  'tenant_a', 'outlet_a2', 'Res A2',  '9000000004', 2, NOW() + interval '1 hour', 'BOOKED'),
          ('res_b1',  'tenant_b', 'outlet_b1', 'Res B1',  '9000000005', 2, NOW() + interval '1 hour', 'BOOKED');

        INSERT INTO "Token" ("id", "tenantId", "outletId", "tokenNo", "queuePos", "status") VALUES
          ('tok_a1',  'tenant_a', 'outlet_a1', 1, 1, 'WAITING'),
          ('tok_a1b', 'tenant_a', 'outlet_a1', 2, 2, 'WAITING'),
          ('tok_a2',  'tenant_a', 'outlet_a2', 1, 1, 'WAITING'),
          ('tok_b1',  'tenant_b', 'outlet_b1', 1, 1, 'WAITING');

        INSERT INTO "KitchenTicket" ("id", "orderId", "tenantId", "outletId", "station", "status", "updatedAt") VALUES
          ('kt_a1', 'ord_a1', 'tenant_a', 'outlet_a1', 'MAIN', 'RECEIVED', NOW()),
          ('kt_a2', 'ord_a2', 'tenant_a', 'outlet_a2', 'MAIN', 'RECEIVED', NOW()),
          ('kt_b1', 'ord_b1', 'tenant_b', 'outlet_b1', 'MAIN', 'RECEIVED', NOW());

        INSERT INTO "QrOrderingSession" ("id", "tenantId", "outletId", "tableId", "sessionToken", "status", "expiresAt") VALUES
          ('qrs_a2', 'tenant_a', 'outlet_a2', 'tbl_a2', 'qrs_a2_session_secret', 'ACTIVE', NOW() + interval '2 hours');
      `);

      // Connect strictly as NOBYPASSRLS restronex_app with max: 1 pool
      const appPool = new pg.Pool({
        connectionString: appUrl,
        max: 1,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
      });
      assert.equal(appPool.options.max, 1, "Isolated pool must enforce PG_POOL_MAX = 1");

      const rawAppPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });

      // Detect accidental nested $transaction per async call chain while allowing concurrent requests to queue on max: 1 pool
      const txStorage = new AsyncLocalStorage<{ depth: number }>();
      let maxConcurrentTxSeen = 0;
      let activePoolTxs = 0;
      const appPrisma = new Proxy(rawAppPrisma, {
        get(target, prop, receiver) {
          if (prop === "$transaction") {
            return async (arg: any, opts?: any) => {
              const current = txStorage.getStore();
              if (current && current.depth > 0) {
                throw new Error("NestedPrismaTransactionError: nested $transaction inside active transaction");
              }
              if (typeof arg !== "function") {
                throw new Error("ArrayPrismaTransactionError: array $transaction forbidden in RLS pilot");
              }
              return txStorage.run({ depth: 1 }, async () => {
                activePoolTxs++;
                if (activePoolTxs > maxConcurrentTxSeen) maxConcurrentTxSeen = activePoolTxs;
                try {
                  return await target.$transaction(arg, opts);
                } finally {
                  activePoolTxs--;
                }
              });
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });

      // Inject appPrisma as singleton BEFORE importing src/lib/db and Orders handlers
      (globalThis as any).prisma = appPrisma;

      try {
        const dbMod = await import("../src/lib/db");
        assert.equal(dbMod.prisma, appPrisma, "db.prisma must bind to injected restronex_app client");

        const tablesRoute = await import("../src/app/api/tables/route");
        const reservationsRoute = await import("../src/app/api/reservations/route");
        const tokensRoute = await import("../src/app/api/tokens/route");
        const kdsRoute = await import("../src/app/api/kds/route");
        const simulateRoute = await import("../src/app/api/kds/simulate/route");
        const { withRlsTransaction } = await import("../src/lib/rls-context");

        // Confirm database role is actually restronex_app (NOBYPASSRLS)
        const roleInfo = await adminPool.query(`SELECT current_setting('server_version') AS ver`);
        const pidBefore = await withRlsTransaction(
          { userId: "u_owner_a", tenantId: "tenant_a", accessMode: "tenant_member" },
          async (tx) => {
            const rows: any[] = await tx.$queryRaw`
              SELECT current_user AS role_name, r.rolbypassrls, pg_backend_pid() AS pid
              FROM pg_roles r WHERE r.rolname = current_user
            `;
            assert.equal(rows[0].role_name, "restronex_app");
            assert.equal(rows[0].rolbypassrls, false);
            return rows[0].pid;
          }
        );

        const clerkToUser: Record<string, string> = {
          clk_owner_a: "u_owner_a",
          clk_mgr_a1: "u_mgr_a1",
          clk_cash_a1: "u_cash_a1",
          clk_susp_a: "u_susp_a",
          clk_nomem: "u_nomem",
          clk_owner_b: "u_owner_b",
          clk_kitchen_a1: "u_kitchen_a1",
          clk_waiter_a1: "u_waiter_a1",
          clk_mgr_b1: "u_mgr_b1",
        };

        const setClerk = (clerkUserId: string | null, orgId: string | null = null, cookies: Record<string, string> = {}) => {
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
          if (orgId && !nextCookies["restronex_org"]) {
            nextCookies["restronex_org"] = orgId;
          }
          authState.cookies = nextCookies;
        };

        const mk = (url: string, method = "GET", body?: unknown) =>
          new NextRequest(
            `http://localhost${url}`,
            body !== undefined ? { method, body: JSON.stringify(body) } : { method }
          );
        const rows = async (sql: string) => (await adminPool.query(sql)).rows as any[];
        const results: Record<string, string> = {};
        const pass = (name: string) => {
          results[name] = "PASS";
          console.log(`  ✓ ${name}`);
        };
        const snapshot = async () =>
          JSON.stringify(
            await rows(`
              SELECT 'T' AS k, "id", "status", COALESCE("currentOrderId", '') AS ref FROM "Table"
              UNION ALL SELECT 'R', "id", "status", '' FROM "Reservation"
              UNION ALL SELECT 'K', "id", "status", '' FROM "Token"
              UNION ALL SELECT 'O', "id", "status", COALESCE("tableId", '') FROM "Order"
              UNION ALL SELECT 'KT', "id", "status", '' FROM "KitchenTicket"
              ORDER BY 1, 2
            `)
          );

        // 1. Tenant A reads its own tables; payment/private gateway data not exposed
        setClerk("clk_owner_a", "org_a");
        const tA = await tablesRoute.GET(mk("/api/tables"));
        assert.equal(tA.status, 200);
        const tAJson = await tA.json();
        const tAIds = tAJson.map((t: any) => t.id).sort();
        assert.ok(tAIds.every((id: string) => id.startsWith("tbl_a")), "Owner A sees only Tenant A tables");
        assert.ok(tAIds.includes("tbl_a2") && tAIds.includes("tbl_a1"), "Owner A sees both outlets");
        const t1 = tAJson.find((t: any) => t.id === "tbl_a1");
        assert.equal(t1.activeOrder?.id, "ord_a1", "Active order attached");
        const serializedTables = JSON.stringify(tAJson);
        assert.ok(!serializedTables.includes("pay_rzp_secret"), "razorpayPaymentId not exposed");
        assert.ok(!serializedTables.includes("guest@upi"), "UPI VPA not exposed");
        pass("Tenant A reads own tables (no gateway/payment identifiers exposed)");

        // 2. Tenant A cannot read Tenant B tables
        const tACross = await tablesRoute.GET(mk("/api/tables?tenantId=tenant_b"));
        assert.equal(tACross.status, 403);
        setClerk("clk_owner_b", "org_b");
        const tB = await tablesRoute.GET(mk("/api/tables"));
        assert.deepEqual((await tB.json()).map((t: any) => t.id), ["tbl_b1"]);
        pass("Tenant A cannot read Tenant B tables; Tenant B sees only its own");

        // 3. Outlet-restricted staff cannot access unauthorized outlets
        setClerk("clk_mgr_a1", "org_a");
        const mgrTables = await (await tablesRoute.GET(mk("/api/tables"))).json();
        assert.ok(mgrTables.every((t: any) => t.outletId === "outlet_a1"), "Manager A1 sees only outlet_a1");
        assert.equal((await tablesRoute.GET(mk("/api/tables?outletId=outlet_a2"))).status, 403);
        const mgrPatchA2 = await tablesRoute.PATCH(mk("/api/tables", "PATCH", { tableId: "tbl_a2", status: "CLEANING" }));
        assert.ok([403, 404].includes(mgrPatchA2.status), `mgr cross-outlet ${mgrPatchA2.status}`);
        assert.equal((await reservationsRoute.GET(mk("/api/reservations?outletId=outlet_a2"))).status, 403);
        const mgrRes = await (await reservationsRoute.GET(mk("/api/reservations"))).json();
        assert.ok(mgrRes.every((r: any) => r.outletId === "outlet_a1"));
        const mgrTok = await (await tokensRoute.GET(mk("/api/tokens"))).json();
        assert.ok(mgrTok.every((r: any) => r.outletId === "outlet_a1"));
        pass("Outlet-restricted staff blocked from unauthorized outlet (tables/reservations/tokens)");

        // 4. Cross-tenant MOVE_ORDER rejected, state unchanged
        let before = await snapshot();
        setClerk("clk_owner_a", "org_a");
        const moveCross = await tablesRoute.PATCH(
          mk("/api/tables", "PATCH", { tableId: "tbl_a1", action: "MOVE_ORDER", targetTableId: "tbl_b1" })
        );
        assert.equal(moveCross.status, 404);
        setClerk("clk_owner_b", "org_b");
        const moveCrossB = await tablesRoute.PATCH(
          mk("/api/tables", "PATCH", { tableId: "tbl_a1", action: "MOVE_ORDER", targetTableId: "tbl_b1" })
        );
        assert.equal(moveCrossB.status, 404);
        assert.equal(await snapshot(), before, "Cross-tenant MOVE_ORDER left state unchanged");
        pass("Cross-tenant MOVE_ORDER rejected (404) with no state change");

        // 5. Cross-outlet MERGE_TABLES rejected
        setClerk("clk_owner_a", "org_a");
        const mergeCross = await tablesRoute.PATCH(
          mk("/api/tables", "PATCH", { tableId: "tbl_a1", action: "MERGE_TABLES", targetTableId: "tbl_a2" })
        );
        assert.ok([403, 404].includes(mergeCross.status), `mergeCross ${mergeCross.status}`);
        assert.equal(await snapshot(), before);
        setClerk("clk_cash_a1", "org_a");
        const cashMove = await tablesRoute.PATCH(
          mk("/api/tables", "PATCH", { tableId: "tbl_a1", action: "MOVE_ORDER", targetTableId: "tbl_a1b" })
        );
        assert.equal(cashMove.status, 403, "Cashier lacks tables.transfer");
        pass("Cross-outlet MERGE_TABLES rejected (403); MOVE requires tables.transfer");

        // 6. Valid MOVE_ORDER and occupied-target protection
        setClerk("clk_waiter_a1", "org_a");
        const moveOk = await tablesRoute.PATCH(
          mk("/api/tables", "PATCH", { tableId: "tbl_a1", action: "MOVE_ORDER", targetTableId: "tbl_a1b" })
        );
        assert.equal(moveOk.status, 200, `valid move ${moveOk.status}`);
        const [movedOrder] = await rows(`SELECT "tableId" FROM "Order" WHERE "id" = 'ord_a1'`);
        assert.equal(movedOrder.tableId, "tbl_a1b");
        const movedTables = await rows(
          `SELECT "id", "status", "currentOrderId" FROM "Table" WHERE "id" IN ('tbl_a1','tbl_a1b') ORDER BY "id"`
        );
        assert.deepEqual(movedTables.map((t) => [t.id, t.status, t.currentOrderId]), [
          ["tbl_a1", "AVAILABLE", null],
          ["tbl_a1b", "OCCUPIED", "ord_a1"],
        ]);
        setClerk("clk_owner_a", "org_a");
        const moveOntoOccupied = await tablesRoute.PATCH(
          mk("/api/tables", "PATCH", { tableId: "tbl_a1", action: "MOVE_ORDER", targetTableId: "tbl_a1b" })
        );
        assert.equal(moveOntoOccupied.status, 409);
        pass("Valid same-outlet MOVE_ORDER succeeds atomically; occupied target rejected (409)");

        // 7. Reservation seating cannot use a foreign table
        before = await snapshot();
        const seatForeign = await reservationsRoute.PATCH(
          mk("/api/reservations", "PATCH", { reservationId: "res_a1", action: "SEAT_RESERVATION", tableId: "tbl_b1" })
        );
        assert.equal(seatForeign.status, 404);
        const seatOtherOutlet = await reservationsRoute.PATCH(
          mk("/api/reservations", "PATCH", { reservationId: "res_a1", action: "SEAT_RESERVATION", tableId: "tbl_a2" })
        );
        assert.ok([403, 404].includes(seatOtherOutlet.status), `seatOtherOutlet ${seatOtherOutlet.status}`);
        setClerk("clk_owner_b", "org_b");
        const seatCrossTenant = await reservationsRoute.PATCH(
          mk("/api/reservations", "PATCH", { reservationId: "res_a1", action: "SEAT_RESERVATION", tableId: "tbl_b1" })
        );
        assert.equal(seatCrossTenant.status, 404);
        assert.equal(await snapshot(), before);
        pass("Reservation seating rejects foreign-tenant (404) and other-outlet (403) tables");

        // 8. Concurrent seating cannot assign the same table twice
        setClerk("clk_owner_a", "org_a");
        const seatRace = await Promise.all([
          reservationsRoute.PATCH(
            mk("/api/reservations", "PATCH", { reservationId: "res_a1", action: "SEAT_RESERVATION", tableId: "tbl_a1c" })
          ),
          reservationsRoute.PATCH(
            mk("/api/reservations", "PATCH", { reservationId: "res_a1b", action: "SEAT_RESERVATION", tableId: "tbl_a1c" })
          ),
        ]);
        const seatStatuses = seatRace.map((r) => r.status).sort();
        assert.deepEqual(seatStatuses, [200, 409], `seat race statuses ${seatStatuses}`);
        const seatedRes = await rows(`SELECT "id", "status" FROM "Reservation" WHERE "id" IN ('res_a1','res_a1b') ORDER BY "id"`);
        assert.equal(seatedRes.filter((r) => r.status === "SEATED").length, 1, "Exactly one reservation seated");
        assert.equal(seatedRes.filter((r) => r.status === "BOOKED").length, 1, "Losing reservation rolled back to BOOKED");
        const [tblC] = await rows(`SELECT "status" FROM "Table" WHERE "id" = 'tbl_a1c'`);
        assert.equal(tblC.status, "OCCUPIED");
        const seatedAgain = await reservationsRoute.PATCH(
          mk("/api/reservations", "PATCH", {
            reservationId: seatedRes.find((r) => r.status === "SEATED").id,
            action: "SEAT_RESERVATION",
            tableId: "tbl_a1",
          })
        );
        assert.equal(seatedAgain.status, 409, "Already-seated reservation cannot be seated twice");
        pass("Concurrent seating: exactly one 200 + one 409; loser fully rolled back");

        // 9. Cancelled reservations cannot be seated; invalid transitions rejected
        const seatCancelled = await reservationsRoute.PATCH(
          mk("/api/reservations", "PATCH", { reservationId: "res_a1c", action: "SEAT_RESERVATION", tableId: "tbl_a1" })
        );
        assert.equal(seatCancelled.status, 409);
        const revive = await reservationsRoute.PATCH(
          mk("/api/reservations", "PATCH", { reservationId: "res_a1c", status: "BOOKED" })
        );
        assert.equal(revive.status, 409, "CANCELLED -> BOOKED rejected");
        const statusSeat = await reservationsRoute.PATCH(
          mk("/api/reservations", "PATCH", { reservationId: "res_a2", status: "SEATED" })
        );
        assert.equal(statusSeat.status, 400, "SEATED only via SEAT_RESERVATION");
        pass("Cancelled reservation cannot be seated; invalid reservation transitions rejected");

        // 10. Cross-tenant customer references rejected
        const resForeignCust = await reservationsRoute.POST(
          mk("/api/reservations", "POST", { outletId: "outlet_a1", customerId: "cust_b1", partySize: 2 })
        );
        assert.equal(resForeignCust.status, 403);
        const resOwnCust = await reservationsRoute.POST(
          mk("/api/reservations", "POST", { outletId: "outlet_a1", customerId: "cust_a1", partySize: 3 })
        );
        assert.equal(resOwnCust.status, 200);
        assert.equal((await resOwnCust.json()).reservation.name, "Alpha Guest");
        const resForeignOutlet = await reservationsRoute.POST(
          mk("/api/reservations", "POST", { outletId: "outlet_b1", partySize: 2 })
        );
        assert.equal(resForeignOutlet.status, 403);
        pass("Cross-tenant customer (403) and outlet (403) references rejected on reservation create");

        // 11. Token seating validates tenant/outlet/table ownership; duplicate seating rejected
        before = await snapshot();
        const tokForeign = await tokensRoute.PATCH(
          mk("/api/tokens", "PATCH", { tokenId: "tok_a1", action: "SEAT_TOKEN", tableId: "tbl_b1" })
        );
        assert.equal(tokForeign.status, 404);
        const tokOtherOutlet = await tokensRoute.PATCH(
          mk("/api/tokens", "PATCH", { tokenId: "tok_a1", action: "SEAT_TOKEN", tableId: "tbl_a2" })
        );
        assert.ok([403, 404].includes(tokOtherOutlet.status), `tokOtherOutlet ${tokOtherOutlet.status}`);
        setClerk("clk_owner_b", "org_b");
        const tokCrossTenant = await tokensRoute.PATCH(
          mk("/api/tokens", "PATCH", { tokenId: "tok_a1", action: "SEAT_TOKEN", tableId: "tbl_b1" })
        );
        assert.equal(tokCrossTenant.status, 404);
        assert.equal(await snapshot(), before);
        setClerk("clk_owner_a", "org_a");
        const tokRace = await Promise.all([
          tokensRoute.PATCH(mk("/api/tokens", "PATCH", { tokenId: "tok_a1", action: "SEAT_TOKEN", tableId: "tbl_a1" })),
          tokensRoute.PATCH(mk("/api/tokens", "PATCH", { tokenId: "tok_a1", action: "SEAT_TOKEN", tableId: "tbl_a1" })),
        ]);
        assert.deepEqual(tokRace.map((r) => r.status).sort(), [200, 409]);
        const tokTableRace = await tokensRoute.PATCH(
          mk("/api/tokens", "PATCH", { tokenId: "tok_a1b", action: "SEAT_TOKEN", tableId: "tbl_a1" })
        );
        assert.equal(tokTableRace.status, 409, "Token cannot be seated on an occupied table");
        const [tokA1b] = await rows(`SELECT "status" FROM "Token" WHERE "id" = 'tok_a1b'`);
        assert.equal(tokA1b.status, "WAITING", "Failed seat rolled token back to WAITING");
        pass("Token seating validates ownership; duplicate seating 200+409; occupied table rejected with rollback");

        // 12. Token cancellation idempotency and numbering under concurrency
        const cancel1 = await tokensRoute.PATCH(mk("/api/tokens", "PATCH", { tokenId: "tok_a1b", status: "CANCELLED" }));
        assert.equal(cancel1.status, 200);
        const cancel2 = await tokensRoute.PATCH(mk("/api/tokens", "PATCH", { tokenId: "tok_a1b", status: "CANCELLED" }));
        assert.equal(cancel2.status, 409, "Duplicate cancellation rejected");
        const issued = await Promise.all(
          [1, 2, 3].map(() => tokensRoute.POST(mk("/api/tokens", "POST", { outletId: "outlet_a1" })))
        );
        const nums = (await Promise.all(issued.map((r) => r.json()))).map((j: any) => j.token.tokenNo).sort();
        assert.equal(new Set(nums).size, 3, `Unique token numbers ${nums}`);
        pass("Duplicate token cancellation rejected (409); concurrent token issue yields unique numbers");

        // 13. Kitchen staff see only authorized outlet tickets
        setClerk("clk_kitchen_a1", "org_a");
        const kdsK = await kdsRoute.GET(mk("/api/kds"));
        assert.equal(kdsK.status, 200);
        const kdsKJson = await kdsK.json();
        assert.deepEqual(kdsKJson.map((t: any) => t.id), ["kt_a1"]);
        assert.ok(!JSON.stringify(kdsKJson).includes("pay_rzp_secret"), "KDS hides gateway identifiers");
        assert.equal((await kdsRoute.GET(mk("/api/kds?outletId=outlet_a2"))).status, 403);
        assert.equal((await kdsRoute.GET(mk("/api/kds?ticketId=kt_a2"))).status, 404);
        setClerk("clk_owner_a", "org_a");
        const kdsOwner = await (await kdsRoute.GET(mk("/api/kds"))).json();
        assert.deepEqual(kdsOwner.map((t: any) => t.id).sort(), ["kt_a1", "kt_a2"]);
        setClerk("clk_cash_a1", "org_a");
        assert.equal((await kdsRoute.GET(mk("/api/kds"))).status, 403, "Cashier lacks kitchen.view");
        pass("KDS: kitchen staff see only outlet_a1 tickets; cashier denied; owner sees tenant tickets only");

        // 14. Cross-outlet / cross-tenant KDS updates rejected (incl. client-supplied tenantId)
        before = await snapshot();
        setClerk("clk_kitchen_a1", "org_a");
        assert.ok([403, 404].includes((await kdsRoute.PATCH(mk("/api/kds", "PATCH", { ticketId: "kt_a2", status: "PREPARING" }))).status));
        assert.equal((await kdsRoute.PATCH(mk("/api/kds", "PATCH", { ticketId: "kt_b1", status: "PREPARING" }))).status, 404);
        assert.equal(
          (await kdsRoute.PATCH(mk("/api/kds", "PATCH", { ticketId: "kt_b1", tenantId: "tenant_b", status: "PREPARING" }))).status,
          403
        );
        setClerk("clk_waiter_a1", "org_a");
        assert.equal((await kdsRoute.PATCH(mk("/api/kds", "PATCH", { ticketId: "kt_a1", status: "PREPARING" }))).status, 403);
        assert.equal(await snapshot(), before);
        pass("Cross-outlet (403), cross-tenant (404), spoofed tenantId (403), waiter (403) KDS updates rejected");

        // 15. Invalid kitchen state transitions rejected; valid ones sync the order
        setClerk("clk_kitchen_a1", "org_a");
        const badTransition = await kdsRoute.PATCH(mk("/api/kds", "PATCH", { ticketId: "kt_a1", status: "COMPLETED" }));
        assert.equal(badTransition.status, 409);
        const bogus = await kdsRoute.PATCH(mk("/api/kds", "PATCH", { ticketId: "kt_a1", status: "CANCELLED" }));
        assert.equal(bogus.status, 409);
        const ack = await kdsRoute.PATCH(mk("/api/kds", "PATCH", { ticketId: "kt_a1", action: "ACK" }));
        assert.equal(ack.status, 200);
        assert.equal((await ack.json()).status, "ACCEPTED");
        const prep = await kdsRoute.PATCH(mk("/api/kds", "PATCH", { ticketId: "kt_a1", status: "PREPARING" }));
        assert.equal(prep.status, 200);
        const [ordAfterPrep] = await rows(`SELECT "status", "kotStatus" FROM "Order" WHERE "id" = 'ord_a1'`);
        assert.deepEqual([ordAfterPrep.status, ordAfterPrep.kotStatus], ["PREPARING", "PREPARING"]);
        const reprint = await kdsRoute.PATCH(mk("/api/kds", "PATCH", { ticketId: "kt_a1", action: "REPRINT_KOT" }));
        assert.equal(reprint.status, 200);
        const [pj] = await rows(`SELECT COUNT(*)::int AS c FROM "PrintJob" WHERE "orderId" = 'ord_a1' AND "outletId" = 'outlet_a1'`);
        assert.equal(pj.c, 1, "Reprint job created in ticket outlet");
        pass("Invalid KDS transitions rejected (409); ACK/PREPARING/REPRINT valid and order synced");

        // 15b. The kitchen never settles a bill, and never brings a cancelled order back
        const kitchen = async (status: string) =>
          (await kdsRoute.PATCH(mk("/api/kds", "PATCH", { ticketId: "kt_a1", status }))).status;
        const orderNow = async () => (await rows(`SELECT "status", "isPaid" FROM "Order" WHERE "id" = 'ord_a1'`))[0];
        assert.deepEqual([await kitchen("READY"), await kitchen("COMPLETED")], [200, 200]);
        assert.deepEqual(await orderNow(), { status: "SERVED", isPaid: false }, "Unpaid order stays open after the bump");
        await adminPool.query(`UPDATE "Order" SET "status" = 'BILLED', "isPaid" = true WHERE "id" = 'ord_a1'`);
        assert.deepEqual([await kitchen("PREPARING"), (await orderNow()).status], [200, "BILLED"], "Cooking keeps a paid bill closed");
        assert.deepEqual([await kitchen("READY"), await kitchen("COMPLETED"), (await orderNow()).status], [200, 200, "BILLED"]);
        await adminPool.query(`UPDATE "Order" SET "status" = 'CANCELLED' WHERE "id" = 'ord_a1'`);
        assert.deepEqual([await kitchen("PREPARING"), (await orderNow()).status], [409, "CANCELLED"], "Cancelled order stays cancelled");
        await adminPool.query(`UPDATE "Order" SET "status" = 'PREPARING', "isPaid" = false WHERE "id" = 'ord_a1'`);
        await adminPool.query(`UPDATE "KitchenTicket" SET "status" = 'PREPARING' WHERE "id" = 'kt_a1'`);
        pass("Kitchen bump leaves unpaid orders open, paid bills closed and cancelled orders cancelled");

        // 16. Suspended memberships fail closed
        setClerk("clk_susp_a", "org_a");
        assert.equal((await tablesRoute.GET(mk("/api/tables"))).status, 403);
        assert.equal((await reservationsRoute.GET(mk("/api/reservations"))).status, 403);
        assert.equal((await tokensRoute.GET(mk("/api/tokens"))).status, 403);
        assert.equal((await kdsRoute.GET(mk("/api/kds"))).status, 403);
        assert.equal((await kdsRoute.PATCH(mk("/api/kds", "PATCH", { ticketId: "kt_a1", status: "READY" }))).status, 403);
        pass("Suspended membership fails closed on all four APIs");

        // 17. Missing tenant context returns no records
        const noTenant = await withRlsTransaction({ userId: "u_owner_a", accessMode: "tenant_member" }, async (tx) => [
          await tx.table.count(),
          await tx.reservation.count(),
          await tx.token.count(),
          await tx.kitchenTicket.count(),
          await tx.order.count(),
        ]);
        assert.deepEqual(noTenant, [0, 0, 0, 0, 0]);
        const bare = await rawAppPrisma.$queryRaw<Array<{ c: number }>>`
          SELECT ((SELECT COUNT(*) FROM "Table") + (SELECT COUNT(*) FROM "Reservation") + (SELECT COUNT(*) FROM "Token") + (SELECT COUNT(*) FROM "KitchenTicket"))::int AS c
        `;
        assert.equal(bare[0].c, 0);
        const wrongTenant = await withRlsTransaction(
          { userId: "u_owner_a", tenantId: "tenant_b", accessMode: "tenant_member" },
          (tx) => tx.table.count()
        );
        assert.equal(wrongTenant, 0, "Non-member tenant context sees nothing");
        pass("Missing/foreign tenant context returns zero rows");

        // 18. Rollback leaves table/reservation/token/order state unchanged; GUCs reset after COMMIT and ROLLBACK
        before = await snapshot();
        await assert.rejects(
          withRlsTransaction(
            { userId: "u_owner_a", tenantId: "tenant_a", outletId: "outlet_a1", accessMode: "tenant_member" },
            async (tx) => {
              await tx.table.updateMany({ where: { tenantId: "tenant_a", outletId: "outlet_a1" }, data: { status: "CLEANING" } });
              await tx.reservation.updateMany({ where: { tenantId: "tenant_a", outletId: "outlet_a1" }, data: { status: "CANCELLED" } });
              await tx.token.updateMany({ where: { tenantId: "tenant_a", outletId: "outlet_a1" }, data: { status: "CANCELLED" } });
              await tx.order.updateMany({ where: { tenantId: "tenant_a", outletId: "outlet_a1" }, data: { status: "CANCELLED" } });
              throw new Error("forced rollback");
            }
          ),
          /forced rollback/
        );
        assert.equal(await snapshot(), before, "Rollback restored all floor state");
        const afterRollback = await rawAppPrisma.$queryRaw<Array<{ tid: string | null; mode: string | null; oid: string | null }>>`
          SELECT current_setting('app.current_tenant_id', true) AS tid, current_setting('app.access_mode', true) AS mode, current_setting('app.current_outlet_id', true) AS oid
        `;
        assert.deepEqual([afterRollback[0].tid || "", afterRollback[0].mode || "", afterRollback[0].oid || ""], ["", "", ""]);
        setClerk("clk_owner_a", "org_a");
        assert.equal((await tablesRoute.PATCH(mk("/api/tables", "PATCH", { tableId: "tbl_a2", waiterName: "Ravi" }))).status, 200);
        const afterCommit = await rawAppPrisma.$queryRaw<Array<{ tid: string | null; mode: string | null }>>`
          SELECT current_setting('app.current_tenant_id', true) AS tid, current_setting('app.access_mode', true) AS mode
        `;
        assert.deepEqual([afterCommit[0].tid || "", afterCommit[0].mode || ""], ["", ""]);
        // A failing handler (409) also rolls back: the reservation flip was undone when the table claim failed in scenario 8.
        pass("ROLLBACK restores table/reservation/token/order state; GUCs empty after COMMIT and ROLLBACK");

        // 19. QR public/private boundaries
        setClerk("clk_mgr_a1", "org_a");
        assert.ok([403, 404].includes((await tablesRoute.PATCH(mk("/api/tables", "PATCH", { tableId: "tbl_a2", action: "ROTATE_QR" }))).status));
        setClerk("clk_owner_b", "org_b");
        assert.equal((await tablesRoute.PATCH(mk("/api/tables", "PATCH", { tableId: "tbl_a2", action: "ROTATE_QR" }))).status, 404);
        setClerk("clk_waiter_a1", "org_a");
        assert.equal((await tablesRoute.PATCH(mk("/api/tables", "PATCH", { tableId: "tbl_a1", action: "ROTATE_QR" }))).status, 403);
        await adminPool.query(`UPDATE "Table" SET "qrToken" = NULL WHERE "id" = 'tbl_a1d'`);
        const waiterTables = await (await tablesRoute.GET(mk("/api/tables"))).json();
        const noQr = waiterTables.find((t: any) => t.id === "tbl_a1d");
        assert.equal(noQr.qrToken, null, "View-only staff cannot mint missing QR tokens");
        const [a1dDb] = await rows(`SELECT "qrToken" FROM "Table" WHERE "id" = 'tbl_a1d'`);
        assert.equal(a1dDb.qrToken, null, "No QR token persisted by view-only GET");
        setClerk("clk_owner_a", "org_a");
        const rotate = await tablesRoute.PATCH(mk("/api/tables", "PATCH", { tableId: "tbl_a2", action: "ROTATE_QR" }));
        assert.equal(rotate.status, 200);
        const newToken = (await rotate.json()).table.qrToken as string;
        assert.ok(/^tbl_[0-9a-f]{32}$/.test(newToken) && newToken !== "qr_a2_secret");
        const [sess] = await rows(`SELECT "status" FROM "QrOrderingSession" WHERE "id" = 'qrs_a2'`);
        assert.equal(sess.status, "CLOSED", "Rotation closes open QR sessions");
        const publicCount = (token: string) =>
          withRlsTransaction({ accessMode: "public_qr", qrToken: token }, (tx) => tx.table.count());
        assert.equal(await publicCount("qr_a2_secret"), 0, "Old QR token no longer resolves");
        assert.equal(await publicCount(newToken), 1, "New QR token resolves exactly its table");
        const publicReservations = await withRlsTransaction({ accessMode: "public_qr", qrToken: newToken }, async (tx) => [
          await tx.reservation.count(),
          await tx.token.count(),
        ]);
        assert.deepEqual(publicReservations, [0, 0], "QR context cannot read reservations/tokens");
        pass("QR rotation protected (403/404 for unauthorized); public QR context scoped to one table");

        // 20. KDS simulation is dev/test-only or permission protected
        const prevEnv = process.env.NODE_ENV;
        (process.env as any).NODE_ENV = "production";
        delete process.env.ENABLE_KDS_SIMULATION;
        const simProd = await simulateRoute.POST(mk("/api/kds/simulate", "POST", { outletId: "outlet_a1" }));
        assert.equal(simProd.status, 404, "Simulation disabled in production");
        (process.env as any).NODE_ENV = prevEnv ?? "test";
        setClerk("clk_kitchen_a1", "org_a");
        assert.equal((await simulateRoute.POST(mk("/api/kds/simulate", "POST", { outletId: "outlet_a1" }))).status, 403);
        setClerk("clk_mgr_a1", "org_a");
        assert.equal((await simulateRoute.POST(mk("/api/kds/simulate", "POST", { outletId: "outlet_a2" }))).status, 403);
        const sim = await simulateRoute.POST(mk("/api/kds/simulate", "POST", { outletId: "outlet_a1", source: "POS" }));
        assert.equal(sim.status, 200);
        const simJson = await sim.json();
        assert.equal(simJson.ok, true, `simulate ok: ${JSON.stringify(simJson)}`);
        const [simTicket] = await rows(`SELECT "tenantId", "outletId" FROM "KitchenTicket" WHERE "id" = '${simJson.ticketId}'`);
        assert.deepEqual([simTicket.tenantId, simTicket.outletId], ["tenant_a", "outlet_a1"]);
        const simCancel = await simulateRoute.POST(mk("/api/kds/simulate", "POST", { outletId: "outlet_a1", action: "CANCEL_LATEST" }));
        assert.equal((await simCancel.json()).ok, true);
        const [kb1] = await rows(`SELECT "status" FROM "KitchenTicket" WHERE "id" = 'kt_b1'`);
        assert.equal(kb1.status, "RECEIVED", "Tenant B ticket untouched by Tenant A simulation");
        pass("KDS simulation: 404 in production, role+permission+outlet enforced, RLS-scoped ingest/cancel");

        // 21. Table DELETE protections
        setClerk("clk_owner_a", "org_a");
        assert.equal((await tablesRoute.DELETE(mk("/api/tables?tableId=tbl_a1c", "DELETE"))).status, 400);
        setClerk("clk_owner_b", "org_b");
        assert.equal((await tablesRoute.DELETE(mk("/api/tables?tableId=tbl_a1d", "DELETE"))).status, 404);
        setClerk("clk_mgr_a1", "org_a");
        assert.equal((await tablesRoute.DELETE(mk("/api/tables?tableId=tbl_a1d", "DELETE"))).status, 403);
        setClerk("clk_owner_a", "org_a");
        assert.equal((await tablesRoute.DELETE(mk("/api/tables?tableId=tbl_a1d", "DELETE"))).status, 200);
        pass("Table DELETE: owner-only, tenant-scoped, occupied tables protected");

        // 22. Concurrency burst under PG_POOL_MAX=1 completes without deadlock
        const burstStart = Date.now();
        const burst = await Promise.all([
          tablesRoute.GET(mk("/api/tables?outletId=outlet_a2")),
          reservationsRoute.GET(mk("/api/reservations")),
          tokensRoute.GET(mk("/api/tokens")),
          kdsRoute.GET(mk("/api/kds?station=MAIN")),
          tokensRoute.POST(mk("/api/tokens", "POST", { outletId: "outlet_a2" })),
          reservationsRoute.POST(mk("/api/reservations", "POST", { outletId: "outlet_a2", name: "Burst", partySize: 2 })),
          tablesRoute.PATCH(mk("/api/tables", "PATCH", { tableId: "tbl_a2", waiterName: "Burst" })),
          kdsRoute.PATCH(mk("/api/kds", "PATCH", { ticketId: "kt_a2", action: "ACK" })),
        ]);
        for (const r of burst) assert.equal(r.status, 200, `burst status ${r.status}`);
        const burstMs = Date.now() - burstStart;
        assert.equal(maxConcurrentTxSeen >= 1, true);
        pass(`PG_POOL_MAX=1 burst of 8 mixed requests completed in ${burstMs}ms without deadlock`);

        // Reservations for a date cover the restaurant's own day.
        setClerk("clk_owner_a", "org_a");
        const { getTimeZoneDayBoundsUtc } = await import("../src/lib/timezone");
        for (const timeZone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kolkata"]) {
          await adminPool.query(`UPDATE "Tenant" SET "timeZone" = $1 WHERE id = 'tenant_a'`, [timeZone]);
          const day = getTimeZoneDayBoundsUtc("2027-01-10", timeZone);
          for (const [id, ms] of [
            ["day_before", day.startOfDay.getTime() - 60_000],
            ["day_first", day.startOfDay.getTime() + 60_000],
            ["day_last", day.endOfDay.getTime() - 60_000],
            ["day_after", day.endOfDay.getTime() + 60_000],
          ] as [string, number][]) {
            await adminPool.query(
              `INSERT INTO "Reservation" ("id", "tenantId", "outletId", "name", "phone", "partySize", "date", "status")
               VALUES ($1, 'tenant_a', 'outlet_a1', $1, '9000000009', 2, $2, 'BOOKED')
               ON CONFLICT ("id") DO UPDATE SET "date" = EXCLUDED."date"`,
              [id, new Date(ms).toISOString().slice(0, 19)]
            );
          }
          const booked = await (await reservationsRoute.GET(mk("/api/reservations?date=2027-01-10"))).json();
          assert.deepEqual(booked.map((r: any) => r.name).sort(), ["day_first", "day_last"], timeZone);
        }
        pass("Reservations for a date cover the restaurant's own day");

        assert.equal(unexpectedErrors.length, 0, `Unexpected async/runtime errors: ${unexpectedErrors.join("; ")}`);

        console.log("FLOOR_KDS_RLS_INTEGRATION_SUITE_PASSED", {
          postgresqlVersion: roleInfo.rows[0].ver,
          roleTested: "restronex_app (NOBYPASSRLS)",
          pgPoolMax: appPool.options.max,
          backendPid: pidBefore,
          nestedTransactionsDetected: 0,
          scenariosPassed: Object.keys(results).length,
          unexpectedErrors: unexpectedErrors.length,
        });
      } finally {
        await rawAppPrisma.$disconnect();
        if (!(appPool as unknown as { ending?: boolean; ended?: boolean }).ending && !(appPool as unknown as { ended?: boolean }).ended) {
          await appPool.end();
        }
      }
    } finally {
      if (!(adminPool as unknown as { ending?: boolean; ended?: boolean }).ending && !(adminPool as unknown as { ended?: boolean }).ended) {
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
  console.error("FLOOR_KDS_RLS_INTEGRATION_FAILED:", err);
  process.exit(1);
});
