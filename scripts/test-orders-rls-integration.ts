/**
 * Isolated Orders API PostgreSQL 17 RLS Integration Test Suite (Phase 2C-1)
 * Exercises the REAL Next.js `/api/orders` handlers (`GET`, `POST`, `PATCH`, `DELETE`)
 * and real `src/lib/auth.ts`, `src/lib/server-auth.ts`, `src/lib/rls-context.ts`,
 * `src/lib/addon-pricing.ts`, `src/lib/entitlements.ts`, `src/lib/invoice-storage.ts`,
 * `src/lib/messaging/*`, and `src/lib/thermal-printer.ts` modules against an
 * ephemeral local PostgreSQL 17 cluster connected strictly as the `NOBYPASSRLS`
 * `restronex_app` role with `PG_POOL_MAX = 1`.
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

const PORT = 55433;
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
  const dataDir = `/tmp/restronex_orders_pg_${process.pid}`;
  const logFile = `/tmp/restronex_orders_pg_${process.pid}.log`;

  if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });

  const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/restronex_orders_rls_test`;
  const appUrl = `postgresql://restronex_app:isolated_rls_pass@127.0.0.1:${PORT}/restronex_orders_rls_test`;

  // Guarantee complete isolation from live .env / Supabase and enforce PG_POOL_MAX=1
  process.env.DATABASE_URL = appUrl;
  process.env.DIRECT_URL = adminUrl;
  process.env.PG_POOL_MAX = "1";
  process.env.JWT_SECRET = "test-jwt-secret-isolated-orders-rls-32chars!!";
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
      "restronex_orders_rls_test",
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

        const ordersRoute = await import("../src/app/api/orders/route");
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

        // 1. Owner A reads Tenant A orders (sees ord_a1 + ord_a2 only, plus timeline)
        setClerk("clk_owner_a", "org_a");
        const ownerAGet = await ordersRoute.GET(new NextRequest("http://localhost/api/orders"));
        assert.equal(ownerAGet.status, 200);
        const ownerAOrders = await ownerAGet.json();
        assert.deepEqual(
          ownerAOrders.map((o: any) => o.id).sort(),
          ["ord_a1", "ord_a2"],
          "Owner A sees all Tenant A orders and zero Tenant B orders"
        );
        const ownerASingle = await ordersRoute.GET(new NextRequest("http://localhost/api/orders?orderId=ord_a1"));
        assert.equal(ownerASingle.status, 200);
        const singleJson = await ownerASingle.json();
        assert.equal(singleJson.timeline.length, 1, "Order timeline AuditLog loads inside RLS transaction");

        // 2. Owner A cannot read Tenant B orders
        const ownerACrossGet = await ordersRoute.GET(
          new NextRequest("http://localhost/api/orders?tenantId=tenant_b")
        );
        assert.equal(ownerACrossGet.status, 403, "Owner A explicitly requesting tenant_b rejected 403");

        // 3. Staff A1 (outlet_a1 only) cannot access unauthorized outlet_a2
        setClerk("clk_mgr_a1", "org_a");
        const mgrA1Get = await ordersRoute.GET(new NextRequest("http://localhost/api/orders"));
        assert.equal(mgrA1Get.status, 200);
        const mgrA1Orders = await mgrA1Get.json();
        assert.deepEqual(mgrA1Orders.map((o: any) => o.id), ["ord_a1"], "Manager A1 sees ONLY outlet_a1 orders");

        const mgrA1CrossOutletGet = await ordersRoute.GET(
          new NextRequest("http://localhost/api/orders?outletId=outlet_a2")
        );
        assert.equal(mgrA1CrossOutletGet.status, 403, "Manager A1 requesting outlet_a2 rejected 403");

        const mgrA1CrossOutletPatch = await ordersRoute.PATCH(
          new NextRequest("http://localhost/api/orders", {
            method: "PATCH",
            body: JSON.stringify({ orderId: "ord_a2", status: "ACCEPTED" }),
          })
        );
        assert.ok(
          [403, 404].includes(mgrA1CrossOutletPatch.status),
          "Manager A1 mutating unauthorized outlet_a2 order fails closed"
        );

        // 4. POST cannot create an order against another tenant's table, customer, or menuItem
        setClerk("clk_owner_a", "org_a");
        const badTablePost = await ordersRoute.POST(
          new NextRequest("http://localhost/api/orders", {
            method: "POST",
            body: JSON.stringify({
              outletId: "outlet_a1",
              type: "DINE_IN",
              tableId: "tbl_b1",
              items: [{ menuItemId: "mi_a1", name: "Belgian Waffle", quantity: 1, unitPricePaise: 20000 }],
            }),
          })
        );
        assert.equal(badTablePost.status, 403, "POST against Tenant B table rejected 403");

        const badCustomerPost = await ordersRoute.POST(
          new NextRequest("http://localhost/api/orders", {
            method: "POST",
            body: JSON.stringify({
              outletId: "outlet_a1",
              type: "TAKEAWAY",
              customerId: "cust_b1",
              items: [{ menuItemId: "mi_a1", name: "Belgian Waffle", quantity: 1, unitPricePaise: 20000 }],
            }),
          })
        );
        assert.equal(badCustomerPost.status, 403, "POST against Tenant B customerId rejected 403");

        const badMenuPost = await ordersRoute.POST(
          new NextRequest("http://localhost/api/orders", {
            method: "POST",
            body: JSON.stringify({
              outletId: "outlet_a1",
              type: "TAKEAWAY",
              items: [{ menuItemId: "mi_b1", name: "Beta Burger", quantity: 1, unitPricePaise: 25000 }],
            }),
          })
        );
        assert.equal(badMenuPost.status, 400, "POST against Tenant B menuItemId rejected 400");

        // 5. POST creates full order + BOM inventory + Payment + Invoice + AuditLog & verifies server pricing integrity (Test 12)
        // Client sends tampered unitPricePaise: 1; server MUST calculate 20000 * 2 = 40000 + 18% tax = 47200!
        setClerk("clk_mgr_a1", "org_a");
        const validOnlinePost = await ordersRoute.POST(
          new NextRequest("http://localhost/api/orders", {
            method: "POST",
            body: JSON.stringify({
              outletId: "outlet_a1",
              type: "DINE_IN",
              tableId: "tbl_a1",
              paymentMethod: "RAZORPAY_ONLINE",
              idempotencyKey: "idem_pos_rls_1",
              items: [{ menuItemId: "mi_a1", name: "Belgian Waffle", quantity: 2, unitPricePaise: 1 }],
            }),
          })
        );
        assert.equal(validOnlinePost.status, 200, "Authorized Manager A1 POST /api/orders succeeds under restronex_app");
        const postJson = await validOnlinePost.json();
        assert.equal(postJson.totals.subtotal, 40000, "Client tampered unitPricePaise ignored; authoritative DB price used");
        assert.equal(postJson.totals.tax, 7200);
        assert.equal(postJson.totals.total, 47200);

        const createdOrderCheck = await adminPool.query(
          `SELECT "status", "isPaid", "totalPaise" FROM "Order" WHERE "id" = $1`,
          [postJson.orderId]
        );
        assert.equal(createdOrderCheck.rows[0].status, "PLACED", "RAZORPAY_ONLINE starts PLACED");
        assert.equal(createdOrderCheck.rows[0].isPaid, false, "RAZORPAY_ONLINE starts unpaid");
        const createdPaymentCheck = await adminPool.query(
          `SELECT "status", "isGatewayConfirmed", "amountPaise" FROM "Payment" WHERE "orderId" = $1`,
          [postJson.orderId]
        );
        assert.equal(createdPaymentCheck.rows[0].status, "PENDING");
        assert.equal(createdPaymentCheck.rows[0].isGatewayConfirmed, false);

        const stockAfterPost = await adminPool.query(
          `SELECT "currentStock" FROM "InventoryItem" WHERE "id" = 'inv_batter_a1'`
        );
        assert.equal(Number(stockAfterPost.rows[0].currentStock), 96, "BOM inventory deducted atomically (100 - 2*2 = 96)");

        // Idempotency replay test on POST inside RLS transaction
        const replayPost = await ordersRoute.POST(
          new NextRequest("http://localhost/api/orders", {
            method: "POST",
            body: JSON.stringify({
              outletId: "outlet_a1",
              type: "DINE_IN",
              tableId: "tbl_a1",
              paymentMethod: "RAZORPAY_ONLINE",
              idempotencyKey: "idem_pos_rls_1",
              items: [{ menuItemId: "mi_a1", name: "Belgian Waffle", quantity: 2, unitPricePaise: 1 }],
            }),
          })
        );
        assert.equal(replayPost.status, 200);
        const replayJson = await replayPost.json();
        assert.equal(replayJson.replayed, true, "Idempotency replay succeeds inside RLS transaction");
        assert.equal(replayJson.orderId, postJson.orderId);

        // PATCH cannot modify another tenant's order
        setClerk("clk_owner_a", "org_a");
        const crossPatch = await ordersRoute.PATCH(
          new NextRequest("http://localhost/api/orders", {
            method: "PATCH",
            body: JSON.stringify({ orderId: "ord_b1", status: "CANCELLED" }),
          })
        );
        assert.ok([403, 404].includes(crossPatch.status), "Owner A cannot PATCH Tenant B ord_b1");
        const checkOrdB = await adminPool.query(`SELECT "status" FROM "Order" WHERE "id" = 'ord_b1'`);
        assert.equal(checkOrdB.rows[0].status, "PLACED", "Tenant B ord_b1 remains untouched");

        // CASHIER without orders.cancel / orders.delete rejected 403 on PATCH CANCEL & DELETE
        setClerk("clk_cash_a1", "org_a");
        const cashierCancelPatch = await ordersRoute.PATCH(
          new NextRequest("http://localhost/api/orders", {
            method: "PATCH",
            body: JSON.stringify({ orderId: "ord_a1", status: "CANCELLED" }),
          })
        );
        assert.equal(cashierCancelPatch.status, 403, "CASHIER cannot cancel order via PATCH");
        const cashierDelete = await ordersRoute.DELETE(
          new NextRequest(`http://localhost/api/orders?orderId=ord_a1`, { method: "DELETE" })
        );
        assert.equal(cashierDelete.status, 403, "CASHIER cannot cancel order via DELETE");

        // Manager A1 cancels newly created order via PATCH -> restores BOM inventory (96 -> 100), cancels PaymentAttempt, frees tbl_a1
        setClerk("clk_mgr_a1", "org_a");
        const cancelCreated = await ordersRoute.PATCH(
          new NextRequest("http://localhost/api/orders", {
            method: "PATCH",
            body: JSON.stringify({ orderId: postJson.orderId, status: "CANCELLED", cancelReason: "Guest changed mind" }),
          })
        );
        assert.equal(cancelCreated.status, 200, "Manager A1 cancels outlet_a1 order cleanly");
        const stockAfterCancel = await adminPool.query(
          `SELECT "currentStock" FROM "InventoryItem" WHERE "id" = 'inv_batter_a1'`
        );
        assert.equal(Number(stockAfterCancel.rows[0].currentStock), 100, "Cancel restored BOM inventory back to 100");

        // The till showed another total (a price or GST change): nothing may be saved
        setClerk("clk_mgr_a1", "org_a");
        const tillTotal = (expectedTotalPaise: number, idempotencyKey: string) =>
          ordersRoute.POST(
            new NextRequest("http://localhost/api/orders", {
              method: "POST",
              body: JSON.stringify({
                outletId: "outlet_a1",
                type: "TAKEAWAY",
                paymentMethod: "CASH",
                expectedTotalPaise,
                idempotencyKey,
                items: [{ menuItemId: "mi_a1", name: "Belgian Waffle", quantity: 1, unitPricePaise: 15000 }],
              }),
            })
          );
        const staleTotal = await tillTotal(17700, "idem_stale_total");
        assert.equal(staleTotal.status, 409, "A bill with another total than the till's is refused");
        const staleSaved = await adminPool.query(`SELECT 1 FROM "Order" WHERE "idempotencyKey" = 'idem_stale_total'`);
        assert.equal(staleSaved.rowCount, 0, "The refused bill was not saved");
        const rightTotal = await tillTotal(23600, "idem_right_total");
        assert.equal(rightTotal.status, 200, "The same bill with the right total is saved");

        // Cancelling closes its kitchen ticket, so the kitchen cannot finish it into a sale
        const toCancel = (await rightTotal.json()).orderId;
        setClerk("clk_owner_a", "org_a");
        const cancelOwn = await ordersRoute.PATCH(
          new NextRequest("http://localhost/api/orders", {
            method: "PATCH",
            body: JSON.stringify({ orderId: toCancel, status: "CANCELLED" }),
          })
        );
        assert.equal(cancelOwn.status, 200);
        const cancelledTicket = await adminPool.query(`SELECT "status" FROM "KitchenTicket" WHERE "orderId" = $1`, [toCancel]);
        assert.deepEqual(cancelledTicket.rows.map((r) => r.status), ["CANCELLED"]);


        // Owner A cancels ord_a1 via DELETE -> restores PaymentAttempt pa_a1 to CANCELLED & frees tbl_a1
        setClerk("clk_owner_a", "org_a");
        const ownerDeleteCancel = await ordersRoute.DELETE(
          new NextRequest(`http://localhost/api/orders?orderId=ord_a1`, { method: "DELETE" })
        );
        assert.equal(ownerDeleteCancel.status, 200);
        const paCheck = await adminPool.query(`SELECT "status" FROM "PaymentAttempt" WHERE "id" = 'pa_a1'`);
        assert.equal(paCheck.rows[0].status, "CANCELLED", "DELETE/cancel cancels open PaymentAttempt atomically");

        // 6. Missing tenant context fails closed (no memberships -> 403; bare Prisma outside tx -> 0 rows)
        setClerk("clk_nomem", null);
        const noTenantRes = await ordersRoute.GET(new NextRequest("http://localhost/api/orders"));
        assert.equal(noTenantRes.status, 403, "Authenticated user with no active tenant membership fails closed 403");
        const bareRows = await rawAppPrisma.order.findMany({ select: { id: true } });
        assert.equal(bareRows.length, 0, "Bare Prisma query outside RLS transaction fails closed with 0 rows");

        // 7. Missing user identity fails closed (401 across all HTTP verbs)
        setClerk(null, null);
        assert.equal((await ordersRoute.GET(new NextRequest("http://localhost/api/orders"))).status, 401);
        assert.equal(
          (
            await ordersRoute.POST(
              new NextRequest("http://localhost/api/orders", {
                method: "POST",
                body: JSON.stringify({ outletId: "outlet_a1", type: "DINE_IN", items: [{ menuItemId: "mi_a1", name: "W", quantity: 1, unitPricePaise: 20000 }] }),
              })
            )
          ).status,
          401
        );
        assert.equal(
          (
            await ordersRoute.PATCH(
              new NextRequest("http://localhost/api/orders", {
                method: "PATCH",
                body: JSON.stringify({ orderId: "ord_a1", status: "ACCEPTED" }),
              })
            )
          ).status,
          401
        );
        assert.equal(
          (await ordersRoute.DELETE(new NextRequest("http://localhost/api/orders?orderId=ord_a1", { method: "DELETE" }))).status,
          401
        );

        // 8. Suspended membership rejected 403
        setClerk("clk_susp_a", "org_a");
        const suspGet = await ordersRoute.GET(new NextRequest("http://localhost/api/orders"));
        assert.equal(suspGet.status, 403, "Suspended membership rejected 403 on GET");

        // 9. Transaction rollback leaves zero partial Order / Payment / Invoice / Customer / Inventory writes
        const beforeCounts = await adminPool.query(`
          SELECT
            (SELECT count(*)::int FROM "Order") AS orders,
            (SELECT count(*)::int FROM "Payment") AS payments,
            (SELECT count(*)::int FROM "InvoiceRecord") AS invoices,
            (SELECT count(*)::int FROM "StockMovement") AS movements,
            (SELECT "loyaltyPoints"::int FROM "Customer" WHERE "id" = 'cust_a1') AS cust_pts,
            (SELECT "currentStock"::int FROM "InventoryItem" WHERE "id" = 'inv_batter_a1') AS inv_stock
        `);

        let rollbackCaught = false;
        try {
          await withRlsTransaction(
            { userId: "u_owner_a", tenantId: "tenant_a", outletId: "outlet_a1", accessMode: "tenant_member" },
            async (tx) => {
              await tx.order.create({
                data: {
                  id: "ord_rollback_probe",
                  tenantId: "tenant_a",
                  outletId: "outlet_a1",
                  orderNumber: "ORD-RB-1",
                  type: "TAKEAWAY",
                  serviceMode: "TAKEAWAY",
                  totalPaise: 20000,
                },
              });
              await tx.payment.create({
                data: {
                  orderId: "ord_rollback_probe",
                  tenantId: "tenant_a",
                  outletId: "outlet_a1",
                  method: "CASH",
                  amountPaise: 20000,
                  status: "COMPLETED",
                },
              });
              await tx.inventoryItem.updateMany({
                where: { id: "inv_batter_a1", tenantId: "tenant_a" },
                data: { currentStock: { decrement: 10 } },
              });
              // Force cross-tenant violation mid-transaction so PostgreSQL aborts & rolls back everything
              await tx.order.create({
                data: {
                  tenantId: "tenant_b",
                  outletId: "outlet_b1",
                  orderNumber: "ORD-EVIL-RB",
                  type: "TAKEAWAY",
                  serviceMode: "TAKEAWAY",
                  totalPaise: 100,
                },
              });
            }
          );
        } catch {
          rollbackCaught = true;
        }
        assert.equal(rollbackCaught, true, "Cross-tenant mid-tx failure triggers atomic rollback");

        const afterCounts = await adminPool.query(`
          SELECT
            (SELECT count(*)::int FROM "Order") AS orders,
            (SELECT count(*)::int FROM "Payment") AS payments,
            (SELECT count(*)::int FROM "InvoiceRecord") AS invoices,
            (SELECT count(*)::int FROM "StockMovement") AS movements,
            (SELECT "loyaltyPoints"::int FROM "Customer" WHERE "id" = 'cust_a1') AS cust_pts,
            (SELECT "currentStock"::int FROM "InventoryItem" WHERE "id" = 'inv_batter_a1') AS inv_stock
        `);
        assert.deepEqual(afterCounts.rows[0], beforeCounts.rows[0], "Rollback left zero partial writes across all tables");

        // 10. Connection reuse (max: 1) does NOT leak tenant context between requests
        setClerk("clk_owner_a", "org_a");
        const reuseOwnerAGet = await ordersRoute.GET(new NextRequest("http://localhost/api/orders"));
        assert.equal(reuseOwnerAGet.status, 200);
        const pidAfterA = await rawAppPrisma.$queryRaw<Array<{ pid: number; tid: string | null }>>`
          SELECT pg_backend_pid() AS pid, current_setting('app.current_tenant_id', true) AS tid
        `;
        assert.equal(pidAfterA[0].tid || "", "", "No tenant GUC retained after Owner A request");

        setClerk("clk_owner_b", "org_b");
        const ownerBGet = await ordersRoute.GET(new NextRequest("http://localhost/api/orders"));
        assert.equal(ownerBGet.status, 200);
        const ownerBOrders = await ownerBGet.json();
        assert.deepEqual(ownerBOrders.map((o: any) => o.id), ["ord_b1"], "After Owner A requests, Owner B on same max:1 pool sees ONLY Tenant B");

        const reuseCheck = await rawAppPrisma.$queryRaw<Array<{ pid: number; tid: string | null }>>`
          SELECT pg_backend_pid() AS pid, current_setting('app.current_tenant_id', true) AS tid
        `;
        assert.equal(reuseCheck[0].pid, pidAfterA[0].pid, "Single pooled backend connection reused identically");
        assert.equal(reuseCheck[0].tid || "", "", "No tenant GUC retained on pooled connection after Owner B request");

        // 11. Concurrency burst under PG_POOL_MAX=1 completes with zero deadlocks
        setClerk("clk_owner_a", "org_a");
        const burstResults = await Promise.all([
          ordersRoute.GET(new NextRequest("http://localhost/api/orders")),
          ordersRoute.GET(new NextRequest("http://localhost/api/orders?orderId=ord_a2")),
          ordersRoute.PATCH(
            new NextRequest("http://localhost/api/orders", {
              method: "PATCH",
              body: JSON.stringify({ orderId: "ord_a2", status: "ACCEPTED" }),
            })
          ),
        ]);
        for (const r of burstResults) {
          assert.equal(r.status, 200, "Concurrent burst on PG_POOL_MAX=1 resolved without deadlock");
        }

        // 13. FRD-SUB-01: an expired subscription (past the 7-day grace) cannot create new sales
        // through the API (web POS, Android app or direct calls); an active tenant still can.
        await adminPool.query(
          `UPDATE "Subscription" SET "status" = 'ACTIVE', "currentPeriodEnd" = NOW() - interval '30 days',
             "gracePeriodEndsAt" = NOW() - interval '23 days' WHERE "tenantId" = 'tenant_b'`
        );
        setClerk("clk_owner_b", "org_b");
        const expiredPost = await ordersRoute.POST(
          new NextRequest("http://localhost/api/orders", {
            method: "POST",
            body: JSON.stringify({
              outletId: "outlet_b1",
              type: "TAKEAWAY",
              paymentMethod: "CASH",
              idempotencyKey: "idem_expired_sub_b",
              items: [{ menuItemId: "mi_b1", name: "Beta Burger", quantity: 1, unitPricePaise: 25000 }],
            }),
          })
        );
        assert.equal(expiredPost.status, 402, "Expired subscription: POST /api/orders refused with 402");
        const expiredRows = await adminPool.query(`SELECT 1 FROM "Order" WHERE "idempotencyKey" = 'idem_expired_sub_b'`);
        assert.equal(expiredRows.rowCount, 0, "No order row created for an expired subscription");
        const expiredGet = await ordersRoute.GET(new NextRequest("http://localhost/api/orders"));
        assert.equal(expiredGet.status, 200, "Expired tenant can still read its orders (to reconcile and renew)");
        setClerk("clk_owner_a", "org_a");
        const activePost = await ordersRoute.POST(
          new NextRequest("http://localhost/api/orders", {
            method: "POST",
            body: JSON.stringify({
              outletId: "outlet_a1",
              type: "TAKEAWAY",
              paymentMethod: "CASH",
              idempotencyKey: "idem_active_sub_a",
              items: [{ menuItemId: "mi_a1", name: "Belgian Waffle", quantity: 1, unitPricePaise: 20000 }],
            }),
          })
        );
        assert.equal(activePost.status, 200, "Active subscription: POST /api/orders still succeeds");
        console.log("  ✓ FRD-SUB-01: expired subscription -> 402, no order row, reads allowed; active tenant unaffected");

        // A date filter covers the restaurant's own day, from its midnight to its midnight.
        const { getTimeZoneDayBoundsUtc } = await import("../src/lib/timezone");
        for (const timeZone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kolkata"]) {
          await adminPool.query(`UPDATE "Tenant" SET "timeZone" = $1 WHERE id = 'tenant_a'`, [timeZone]);
          const day = getTimeZoneDayBoundsUtc("2026-12-23", timeZone);
          const at = (ms: number) => new Date(ms).toISOString().slice(0, 19);
          for (const [id, when] of [
            ["day_before", at(day.startOfDay.getTime() - 60_000)],
            ["day_first", at(day.startOfDay.getTime() + 60_000)],
            ["day_last", at(day.endOfDay.getTime() - 60_000)],
            ["day_after", at(day.endOfDay.getTime() + 60_000)],
          ]) {
            await adminPool.query(
              `INSERT INTO "Order" ("id", "tenantId", "outletId", "orderNumber", "type", "serviceMode", "status", "totalPaise", "isPaid", "createdAt", "updatedAt")
               VALUES ($1, 'tenant_a', 'outlet_a1', $1, 'TAKEAWAY', 'TAKEAWAY', 'BILLED', 100, true, $2, NOW())
               ON CONFLICT ("id") DO UPDATE SET "createdAt" = EXCLUDED."createdAt"`,
              [id, when]
            );
          }
          const list = async (query: string) => {
            const res = await ordersRoute.GET(new NextRequest(`http://localhost/api/orders?limit=100&search=day_&${query}`));
            assert.equal(res.status, 200);
            return ((await res.json()) as any[]).map((o) => o.orderNumber).sort();
          };
          assert.deepEqual(await list("startDate=2026-12-23&endDate=2026-12-23"), ["day_first", "day_last"], timeZone);
          assert.deepEqual(await list("startDate=2026-12-23"), ["day_after", "day_first", "day_last"], timeZone);
          assert.deepEqual(await list(`startDate=${day.startOfDay.toISOString()}&endDate=${day.startOfDay.toISOString()}`), ["day_first", "day_last"], timeZone);
        }
        // The staff home page counts the restaurant's own day, not the server's.
        const staffHome = await import("../src/app/staff/(portal)/dashboard/page");
        const { renderToStaticMarkup } = await import("react-dom/server");
        const savedTimes = (await adminPool.query(`SELECT "id", "createdAt"::text AS at FROM "Order" WHERE "tenantId" = 'tenant_a'`)).rows;
        for (const timeZone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kolkata"]) {
          await adminPool.query(`UPDATE "Tenant" SET "timeZone" = $1 WHERE id = 'tenant_a'`, [timeZone]);
          const start = getTimeZoneDayBoundsUtc(null, timeZone).startOfDay.getTime();
          const at = (ms: number) => new Date(ms).toISOString().slice(0, 19);
          // Two orders just after midnight, everything else just before it.
          await adminPool.query(`UPDATE "Order" SET "createdAt" = $1 WHERE "tenantId" = 'tenant_a'`, [at(start - 60_000)]);
          await adminPool.query(`UPDATE "Order" SET "createdAt" = $1 WHERE id IN ('day_first', 'day_last')`, [at(start + 1_000)]);
          const html = renderToStaticMarkup(await staffHome.default());
          const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
          assert.match(text, /Orders 2 Total placed today/, `${timeZone}: ${text.slice(0, 400)}`);
        }
        for (const row of savedTimes) {
          await adminPool.query(`UPDATE "Order" SET "createdAt" = $2 WHERE id = $1`, [row.id, row.at]);
        }
        console.log("  ✓ staff home counts the restaurant's own day");
        const badDate = await ordersRoute.GET(new NextRequest("http://localhost/api/orders?startDate=2026-99-99"));
        assert.equal(badDate.status, 400, "an unreadable date is refused");
        console.log("  ✓ order date filters cover the restaurant's own day");

        // Bill numbers carry the restaurant's own date. At any moment at least one of these two
        // zones (UTC+14 and UTC-11) is on a different day from UTC.
        for (const timeZone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kolkata"]) {
          await adminPool.query(`UPDATE "Tenant" SET "timeZone" = $1 WHERE id = 'tenant_a'`, [timeZone]);
          const day = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date()).replace(/-/g, "");
          const res = await ordersRoute.POST(
            new NextRequest("http://localhost/api/orders", {
              method: "POST",
              body: JSON.stringify({
                outletId: "outlet_a1",
                type: "TAKEAWAY",
                paymentMethod: "CASH",
                idempotencyKey: `idem_zone_${timeZone}`,
                items: [{ menuItemId: "mi_a1", name: "Belgian Waffle", quantity: 1, unitPricePaise: 20000 }],
              }),
            })
          );
          const bill = await res.json();
          assert.equal(res.status, 200, JSON.stringify(bill));
          assert.ok(bill.orderNumber.startsWith(`ORD-${day}-`), `${timeZone}: ${bill.orderNumber}`);
          assert.ok(bill.invoiceNumber.startsWith(`INV-${day}-`), `${timeZone}: ${bill.invoiceNumber}`);
        }
        console.log("  ✓ order and invoice numbers carry the restaurant's own date");

        // Offers: the server works the discount out itself, and counts each paid use once
        const offersRoute = await import("../src/app/api/customers/offers/route");
        const offersApi = async (body?: object) => {
          const url = "http://localhost/api/customers/offers";
          const res = body
            ? await offersRoute.POST(new NextRequest(url, { method: "POST", body: JSON.stringify(body) }))
            : await offersRoute.GET(new NextRequest(url));
          const json = await res.json();
          assert.equal(res.status, 200, JSON.stringify(json));
          return json;
        };
        const uses = async (code: string) =>
          (await offersApi()).coupons.find((c: { code: string }) => c.code === code)?.usedCount;
        const orderCount = async () =>
          Number((await adminPool.query(`SELECT count(*) AS n FROM "Order"`)).rows[0].n);
        const sell = async (key: string, quantity: number, extra: object) => {
          const res = await ordersRoute.POST(
            new NextRequest("http://localhost/api/orders", {
              method: "POST",
              body: JSON.stringify({
                outletId: "outlet_a1",
                type: "TAKEAWAY",
                paymentMethod: "CASH",
                idempotencyKey: `idem_offer_${key}`,
                items: [{ menuItemId: "mi_a1", name: "Belgian Waffle", quantity, unitPricePaise: 20000 }],
                ...extra,
              }),
            })
          );
          return { status: res.status, body: await res.json() };
        };
        const refused = async (key: string, quantity: number, extra: object, status: number, message: RegExp) => {
          const before = await orderCount();
          const res = await sell(key, quantity, extra);
          assert.equal(res.status, status, `${key}: ${JSON.stringify(res.body)}`);
          assert.match(res.body.error, message, key);
          assert.equal(await orderCount(), before, `${key} must not leave a bill behind`);
        };

        setClerk("clk_owner_a", "org_a");
        assert.deepEqual((await offersApi()).coupons, [], "a new restaurant starts with no offers");

        // Saving any offer used to store the three samples as well. Only an edited one is the owner's own.
        const stored = (id: string, code: string, title: string, terms: object) => ({
          id, code, title, usageLimitPerCustomer: 1, applicableSegments: ["ALL"], outletIds: [], isActive: true,
          allowStackingWithLoyalty: false, validFrom: "2026-01-01", validUntil: "2099-01-01", ...terms,
        });
        await adminPool.query(
          `INSERT INTO "IntegrationConfig" ("id", "tenantId", "provider", "status", "configJson")
           VALUES ('ic_offers_a', 'tenant_a', 'crm_offers_coupons', 'CONNECTED', $1)`,
          [
            JSON.stringify({
              coupons: [
                stored("c-welcome", "WELCOME100", "Welcome Flat ₹100 Off", {
                  discountType: "FLAT", discountValue: 100, minOrderValuePaise: 50000, maxDiscountPaise: 10000,
                  usageLimitTotal: 1000, usedCount: 38,
                }),
                stored("c-vip20", "ROYAL20", "20% Exclusive Off for VIP Guests", {
                  discountType: "PERCENT", discountValue: 25, minOrderValuePaise: 120000, maxDiscountPaise: 50000,
                  usageLimitTotal: 250, usedCount: 19,
                }),
              ],
            }),
          ]
        );
        assert.deepEqual(
          (await offersApi()).coupons.map((c: any) => [c.code, c.discountValue, c.usedCount]),
          [["ROYAL20", 25, 0]],
          "the untouched sample goes; the edited one stays, without its made-up count"
        );

        const make = (code: string, terms: object) =>
          offersApi({
            action: "SAVE_COUPON",
            coupon: { code, title: code, discountType: "FLAT", discountValue: 50, validFrom: "2026-01-01", validUntil: "2099-01-01", ...terms },
          });
        await make("TENOFF", { discountType: "PERCENT", discountValue: 10, minOrderValuePaise: 30000, maxDiscountPaise: 3000, usageLimitTotal: 2 });
        await make("VIPONLY", { applicableSegments: ["VIP"] });
        await make("FIRSTVISIT", { applicableSegments: ["NEW"] });
        await make("WITHPOINTS", { allowStackingWithLoyalty: true });
        await make("OTHEROUTLET", { outletIds: ["outlet_a2"] });
        await make("OLDOFFER", { validUntil: "2026-01-02" });

        // A cashier's bill: 10% of ₹400 is ₹40, capped at ₹30; tax is on what is left
        setClerk("clk_cash_a1", "org_a");
        const plain = await sell("plain", 2, {});
        const first = await sell("first", 2, { couponCode: "tenoff", discountPaise: 3000 });
        assert.equal(first.status, 200, JSON.stringify(first.body));
        assert.equal(first.body.discountPaise, 3000);
        assert.equal(first.body.totals.subtotal, 40000);
        assert.equal(first.body.totals.afterDiscount, 37000);
        assert.equal(first.body.totals.tax, Math.round((plain.body.totals.tax * 37000) / 40000));
        assert.equal(first.body.totals.total, 37000 + first.body.totals.tax);
        const saved = await adminPool.query(
          `SELECT o."discountPaise", o."totalPaise", p."amountPaise", i."discountPaise" AS "invoiceDiscount", a."metadataJson"
           FROM "Order" o JOIN "Payment" p ON p."orderId" = o.id JOIN "InvoiceRecord" i ON i."orderId" = o.id
           JOIN "AuditLog" a ON a."entityId" = o.id AND a.action = 'ORDER_CREATED_AND_BILLED' WHERE o.id = $1`,
          [first.body.orderId]
        );
        assert.equal(saved.rows.length, 1);
        assert.equal(saved.rows[0].discountPaise, 3000);
        assert.equal(saved.rows[0].invoiceDiscount, 3000);
        assert.equal(saved.rows[0].amountPaise, first.body.totals.total);
        assert.equal(saved.rows[0].totalPaise, first.body.totals.total);
        const audit = JSON.parse(saved.rows[0].metadataJson);
        assert.deepEqual([audit.offerCode, audit.offerDiscountPaise], ["TENOFF", 3000]);
        assert.equal(await uses("TENOFF"), 1);

        const again = await sell("first", 2, { couponCode: "TENOFF", discountPaise: 3000 });
        assert.equal(again.body.replayed, true);
        assert.equal(await uses("TENOFF"), 1, "sending the same bill twice is one use");

        await refused("too_much", 2, { couponCode: "TENOFF", discountPaise: 20000 }, 409, /have changed/);
        await refused("too_little", 2, { couponCode: "TENOFF", discountPaise: 0 }, 409, /have changed/);
        await refused("minimum", 1, { couponCode: "TENOFF", discountPaise: 2000 }, 409, /Minimum order/);
        await refused("unknown", 2, { couponCode: "FLAT50", discountPaise: 5000 }, 409, /Invalid promo/);
        await refused("expired", 2, { couponCode: "OLDOFFER", discountPaise: 5000 }, 409, /expired/);
        await refused("outlet", 2, { couponCode: "OTHEROUTLET", discountPaise: 5000 }, 409, /not valid at this/);
        await refused("vip_nobody", 2, { couponCode: "VIPONLY", discountPaise: 5000 }, 409, /phone number/);
        await refused("vip_guest", 2, { couponCode: "VIPONLY", discountPaise: 5000, customerPhone: "9990001111" }, 409, /not for this customer/);
        await refused(
          "failed_split", 2,
          { couponCode: "TENOFF", discountPaise: 3000, paymentMethod: "SPLIT", splitPayments: [{ method: "CASH", amountPaise: 1 }] },
          400, /Split payments/
        );
        assert.equal(await uses("TENOFF"), 1, "a refused bill is not a use");

        assert.equal((await sell("second", 2, { couponCode: "TENOFF", discountPaise: 3000 })).status, 200);
        await refused("third", 2, { couponCode: "TENOFF", discountPaise: 3000 }, 409, /limit reached/);
        assert.equal(await uses("TENOFF"), 2);

        // Loyalty points and customer groups
        const guest = "9990001111";
        await refused(
          "points_no", 2, { couponCode: "FIRSTVISIT", discountPaise: 6000, loyaltyPointsRedeemed: 10, customerPhone: guest },
          409, /together with loyalty/
        );
        const withPoints = await sell("points", 2, {
          couponCode: "WITHPOINTS", discountPaise: 6000, loyaltyPointsRedeemed: 10, customerPhone: guest,
        });
        assert.equal(withPoints.status, 200, JSON.stringify(withPoints.body));
        assert.equal(withPoints.body.totals.afterDiscount, 34000);
        await refused("not_first", 2, { couponCode: "FIRSTVISIT", discountPaise: 5000, customerPhone: guest }, 409, /not for this customer/);
        assert.equal((await sell("new_guest", 2, { couponCode: "FIRSTVISIT", discountPaise: 5000, customerPhone: "9990007777" })).status, 200);
        await adminPool.query(`UPDATE "Customer" SET "visitCount" = 9 WHERE phone = $1`, [guest]);
        assert.equal((await sell("vip", 2, { couponCode: "VIPONLY", discountPaise: 5000, customerPhone: guest })).status, 200);

        // Two tills cannot use the last one together: a bill waits while another is being counted
        const otherTill = await adminPool.connect();
        try {
          await otherTill.query("BEGIN");
          await otherTill.query(`SELECT pg_advisory_xact_lock(hashtext('crm_offers:tenant_a'))`);
          let finished = false;
          const waiting = sell("waits", 2, { couponCode: "WITHPOINTS", discountPaise: 5000 }).then((r) => {
            finished = true;
            return r;
          });
          await new Promise((resolve) => setTimeout(resolve, 1500));
          assert.equal(finished, false, "the bill must wait for the other till");
          await otherTill.query("COMMIT");
          assert.equal((await waiting).status, 200);
        } finally {
          otherTill.release();
        }
        assert.equal(await uses("WITHPOINTS"), 2);

        // Offers need the discount permission, and belong to one restaurant
        await adminPool.query(`UPDATE "Membership" SET role = 'WAITER' WHERE id = 'm_cash_a1'`);
        await refused("waiter", 2, { couponCode: "WITHPOINTS", discountPaise: 5000 }, 403, /./);
        await adminPool.query(`UPDATE "Membership" SET role = 'CASHIER' WHERE id = 'm_cash_a1'`);
        await adminPool.query(
          `UPDATE "Subscription" SET status = 'ACTIVE', "currentPeriodEnd" = NOW() + interval '30 days' WHERE "tenantId" = 'tenant_b'`
        );
        setClerk("clk_owner_b", "org_b");
        await refused(
          "other_restaurant", 1,
          { outletId: "outlet_b1", items: [{ menuItemId: "mi_b1", name: "Beta Burger", quantity: 2, unitPricePaise: 25000 }], couponCode: "WITHPOINTS", discountPaise: 5000 },
          409, /Invalid promo/
        );
        console.log("  ✓ offers: server-side amount, limits, groups, points, one use per bill, waits for other tills");

        // Reports take refunds off net sales
        setClerk("clk_owner_a", "org_a");
        const { computeEnterpriseReport } = await import("../src/lib/enterprise-reporting");
        const report = (outletId: string | null) =>
          computeEnterpriseReport(
            { tenantId: "tenant_a", outletId, allowedOutletIds: ["outlet_a1", "outlet_a2"], rangePreset: "TODAY" },
            { rlsContext: { userId: "u_owner_a", tenantId: "tenant_a", accessMode: "tenant_member" } }
          );
        const beforeRefund = await report(null);
        assert.equal(beforeRefund.executiveSummary.totalRefundsPaise, 0);
        const refundable = plain.body; // two waffles: ₹400 plus tax
        const half = refundable.totals.total / 2;
        const refund = (id: string, orderId: string, amount: number, status: string) =>
          adminPool.query(
            `INSERT INTO "PaymentRefund" ("id", "tenantId", "paymentId", "orderId", "amountPaise", "status", "createdAt", "updatedAt")
             SELECT $1, 'tenant_a', p.id, $2, $3, $4, p."createdAt", p."createdAt" FROM "Payment" p WHERE p."orderId" = $2`,
            [id, orderId, amount, status]
          );
        await refund("rf_half", refundable.orderId, half, "PROCESSED");
        await refund("rf_failed", first.body.orderId, 1000, "FAILED");
        const afterRefund = await report(null);
        assert.equal(afterRefund.executiveSummary.totalRefundsPaise, half);
        assert.equal(beforeRefund.executiveSummary.netSalesPaise - afterRefund.executiveSummary.netSalesPaise, 20000);
        assert.equal(afterRefund.executiveSummary.grossSalesPaise, beforeRefund.executiveSummary.grossSalesPaise);
        assert.equal(
          afterRefund.gstTaxAnalytics.taxableSalesPaise,
          beforeRefund.gstTaxAnalytics.taxableSalesPaise,
          "GST stays as billed"
        );
        const income = afterRefund.financialAccounting.incomeStatement;
        assert.equal(income.grossRevenuePaise - income.discountsPaise - income.refundsPaise, income.netRevenuePaise);
        const add = (rows: any[], key: string) => rows.reduce((sum, row) => sum + row[key], 0);
        const net = afterRefund.executiveSummary.netSalesPaise;
        assert.equal(add(afterRefund.salesAnalytics.salesByDay, "netPaise"), net, "the days add up to net sales");
        assert.equal(add(afterRefund.outletPerformance.outlets, "netSalesPaise"), net, "the outlets add up to net sales");
        assert.equal(
          add(afterRefund.gstTaxAnalytics.outletTaxSummary, "taxablePaise"),
          afterRefund.gstTaxAnalytics.taxableSalesPaise,
          "the outlets add up to taxable sales"
        );
        assert.equal((await report("outlet_a2")).executiveSummary.totalRefundsPaise, 0, "another outlet's refunds stay out");
        console.log("  ✓ reports take refunds off net sales, per outlet, without failed refunds");

        assert.equal(unexpectedErrors.length, 0, `Unexpected async/runtime errors: ${unexpectedErrors.join("; ")}`);

        console.log("ORDERS_RLS_INTEGRATION_SUITE_PASSED", {
          postgresqlVersion: roleInfo.rows[0].ver,
          roleTested: "restronex_app (NOBYPASSRLS)",
          pgPoolMax: appPool.options.max,
          nestedTransactionsDetected: 0,
          scenariosPassed: 15,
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
  console.error("ORDERS_RLS_INTEGRATION_FAILED:", err);
  process.exit(1);
});
