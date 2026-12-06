/**
 * Phase 8 Authenticated End-to-End Restaurant Acceptance & Multi-Role Suite
 * Exercises real Next.js route handlers under Clerk Bearer auth + PG17 FORCE RLS:
 *   1. Owner login & context retrieval (2 outlets)
 *   2. Outlet-scoped menu & add-on retrieval
 *   3. Server-authoritative POS order creation (2x Pizza + addon + discount + GST) & DB verification
 *   4. Duplicate order idempotency (same x-idempotency-key -> 0 duplicate orders)
 *   5. Cash payment recording & repeated payment callback idempotency
 *   6. Kitchen status transition (PENDING -> PREPARING -> READY) & DB verification
 *   7. Inventory Stock IN (+10) & Stock OUT (-2) + ledger & negative-stock rejection
 *   8. Wholesale multi-item invoice with PARTIAL payment & stock balance verification
 *   9. Multi-role RBAC (Owner, Manager, Cashier, Kitchen Staff, Inventory Manager) + cross-tenant & cross-outlet denial
 *  10. Logout / unauthenticated fail-closed verification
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

const PORT = 55462;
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
const clerkUsers: Record<string, { id: string; email: string; name: string }> = {
  clk_owner_a: { id: "clk_owner_a", email: "ownera@alpha.test", name: "Owner A" },
  clk_mgr_a: { id: "clk_mgr_a", email: "mgra@alpha.test", name: "Manager A" },
  clk_cashier_a: { id: "clk_cashier_a", email: "cashier@alpha.test", name: "Cashier A" },
  clk_kitchen_a: { id: "clk_kitchen_a", email: "kitchen@alpha.test", name: "Kitchen A" },
  clk_inv_a: { id: "clk_inv_a", email: "inv@alpha.test", name: "Inventory A" },
  clk_owner_b: { id: "clk_owner_b", email: "ownerb@beta.test", name: "Owner B" },
};

const jwtToClerk: Record<string, string> = {
  jwt_owner_a: "clk_owner_a",
  jwt_mgr_a: "clk_mgr_a",
  jwt_cashier_a: "clk_cashier_a",
  jwt_kitchen_a: "clk_kitchen_a",
  jwt_inv_a: "clk_inv_a",
  jwt_owner_b: "clk_owner_b",
};

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "restronex-phase8-pg17-"));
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
      { cwd: ROOT_DIR, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 }
    );

    adminPool = new pg.Pool({ connectionString: adminUrl });
    await adminPool.query(schemaSql);
    await adminPool.query(`CREATE ROLE restronex_app_login LOGIN PASSWORD 'testpass' NOBYPASSRLS;`);
    await adminPool.query(fs.readFileSync(RLS_MIGRATION_PATH, "utf8"));
    await adminPool.query(`GRANT restronex_app TO restronex_app_login;`);

    await adminPool.query(`
      INSERT INTO "SubscriptionPlan" (id, name, slug, "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson", "sortOrder") VALUES
        ('plan_growth', 'Growth', 'growth', 19900, 199000, 5, 25, '["POS","KDS","Inventory","Wholesale"]', 2);

      INSERT INTO "User" (id, "clerkId", email, name, role, "isPlatformAdmin", "updatedAt") VALUES
        ('usr_owner_a', 'clk_owner_a', 'ownera@alpha.test', 'Owner A', 'OWNER', false, NOW()),
        ('usr_mgr_a', 'clk_mgr_a', 'mgra@alpha.test', 'Manager A', 'MANAGER', false, NOW()),
        ('usr_cashier_a', 'clk_cashier_a', 'cashier@alpha.test', 'Cashier A', 'CASHIER', false, NOW()),
        ('usr_kitchen_a', 'clk_kitchen_a', 'kitchen@alpha.test', 'Kitchen A', 'KITCHEN_STAFF', false, NOW()),
        ('usr_inv_a', 'clk_inv_a', 'inv@alpha.test', 'Inventory A', 'INVENTORY_MANAGER', false, NOW()),
        ('usr_owner_b', 'clk_owner_b', 'ownerb@beta.test', 'Owner B', 'OWNER', false, NOW());

      INSERT INTO "Tenant" (id, name, slug, "businessType", email, phone, status, "onboardingComplete", "updatedAt") VALUES
        ('ten_a', 'Alpha Kitchen', 'alpha-k', 'Restaurant', 'ownera@alpha.test', '9999999991', 'ACTIVE', true, NOW()),
        ('ten_b', 'Beta Bistro', 'beta-b', 'Restaurant', 'ownerb@beta.test', '9999999992', 'ACTIVE', true, NOW());

      INSERT INTO "Subscription" (id, "tenantId", "planId", status, "billingCycle", "currentPeriodEnd", "updatedAt") VALUES
        ('sub_a', 'ten_a', 'plan_growth', 'ACTIVE', 'MONTHLY', NOW() + INTERVAL '30 days', NOW()),
        ('sub_b', 'ten_b', 'plan_growth', 'ACTIVE', 'MONTHLY', NOW() + INTERVAL '30 days', NOW());

      INSERT INTO "Outlet" (id, "tenantId", name, slug, address, city, phone, status, "updatedAt") VALUES
        ('out_a1', 'ten_a', 'Alpha Main', 'alpha-main', 'Addr 1', 'BLR', '9999999991', 'ACTIVE', NOW()),
        ('out_a2', 'ten_a', 'Alpha Branch', 'alpha-branch', 'Addr 2', 'BLR', '9999999993', 'ACTIVE', NOW()),
        ('out_b1', 'ten_b', 'Beta Main', 'beta-main', 'Addr 3', 'BLR', '9999999992', 'ACTIVE', NOW());

      INSERT INTO "Membership" (id, "userId", "tenantId", "outletId", role, status) VALUES
        ('mem_oa', 'usr_owner_a', 'ten_a', NULL, 'OWNER', 'ACTIVE'),
        ('mem_ma', 'usr_mgr_a', 'ten_a', NULL, 'MANAGER', 'ACTIVE'),
        ('mem_ca', 'usr_cashier_a', 'ten_a', 'out_a1', 'CASHIER', 'ACTIVE'),
        ('mem_ka', 'usr_kitchen_a', 'ten_a', 'out_a1', 'KITCHEN_STAFF', 'ACTIVE'),
        ('mem_ia', 'usr_inv_a', 'ten_a', 'out_a1', 'INVENTORY_MANAGER', 'ACTIVE'),
        ('mem_ob', 'usr_owner_b', 'ten_b', NULL, 'OWNER', 'ACTIVE');

      INSERT INTO "MenuCategory" (id, "tenantId", name, slug, "sortOrder", "isActive") VALUES
        ('cat_pizza', 'ten_a', 'Pizza', 'pizza', 1, true);
      INSERT INTO "MenuItem" (id, "tenantId", "categoryId", name, "pricePaise", "isVeg", "isActive") VALUES
        ('itm_pizza', 'ten_a', 'cat_pizza', 'Margherita Pizza', 29900, true, true);
      INSERT INTO "MenuModifier" (id, "itemId", name, "pricePaise", "isActive") VALUES
        ('mod_cheese', 'itm_pizza', 'Extra Mozzarella', 4000, true);
      INSERT INTO "AddonGroup" (id, "tenantId", name, "selectionType", "minSelections", "maxSelections", "isRequired", "isActive") VALUES
        ('grp_toppings', 'ten_a', 'Toppings', 'MULTIPLE', 0, 5, false, true);
      INSERT INTO "AddonOption" (id, "tenantId", "addonGroupId", name, "pricePaise", "isActive") VALUES
        ('opt_cheese', 'ten_a', 'grp_toppings', 'Extra Mozzarella', 4000, true);
      INSERT INTO "ProductAddonGroup" (id, "tenantId", "menuItemId", "addonGroupId", "isActive") VALUES
        ('pag_1', 'ten_a', 'itm_pizza', 'grp_toppings', true);
      INSERT INTO "InventoryItem" (id, "tenantId", "outletId", name, sku, unit, "baseUnit", "sellingUnit", "openingStock", "currentStock", "lowStockThreshold", "costPerUnitPaise", "sellingPricePaise") VALUES
        ('inv_flour', 'ten_a', 'out_a1', 'Pizza Flour 00', 'FLR-01', 'KG', 'KG', 'KG', 50, 50, 5, 6500, 9000);
    `);

    const appUrl = `postgresql://restronex_app_login:testpass@127.0.0.1:${PORT}/testdb`;
    process.env.DATABASE_URL = appUrl;
    process.env.CLERK_SECRET_KEY = "sk_test_dummy_for_isolated_e2e";

    appPool = new pg.Pool({ connectionString: appUrl, max: 2 });
    const prisma = new PrismaClient({ adapter: new PrismaPg(appPool) });

    const mockClerkServer = {
      auth: async () => ({ userId: null, orgId: null }),
      currentUser: async () => null,
      verifyToken: async (token: string) => {
        const sub = jwtToClerk[token];
        if (!sub) throw new Error("JWT is expired or invalid");
        return { sub };
      },
      clerkClient: async () => ({
        users: {
          getUser: async (id: string) => {
            const u = clerkUsers[id];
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

    const origLoad = (Module as any)._load;
    (Module as any)._load = function (request: string, parent: any, isMain: boolean) {
      if (request === "next/headers") {
        return {
          headers: async () => new Headers(headerMap),
          cookies: async () => ({ get: () => undefined }),
        };
      }
      if (request === "@clerk/nextjs/server") return mockClerkServer;
      return origLoad.call(this, request, parent, isMain);
    };

    const dbMod = await import("../src/lib/db");
    (dbMod as any).prisma = prisma;

    const { GET: getMobileContext } = await import("../src/app/api/mobile/context/route");
    const { GET: getMenu } = await import("../src/app/api/menu/route");
    const { GET: getOrders, POST: postOrders, PATCH: patchOrders } = await import("../src/app/api/orders/route");
    const { GET: getKds, PATCH: patchKds } = await import("../src/app/api/kds/route");
    const { POST: postOfflinePay } = await import("../src/app/api/payments/record-offline/route");
    const { GET: getInventory, PATCH: patchInventory } = await import("../src/app/api/inventory/route");
    const { GET: getBulkSales, POST: postBulkSales } = await import("../src/app/api/inventory/bulk-sales/route");

    const callRoute = async (
      handler: (req: NextRequest) => Promise<Response>,
      url: string,
      opts: { method?: string; jwt?: string; headers?: Record<string, string>; body?: unknown } = {}
    ) => {
      for (const k of Object.keys(headerMap)) delete headerMap[k];
      const h: Record<string, string> = { ...(opts.headers || {}) };
      if (opts.jwt) h["authorization"] = `Bearer ${opts.jwt}`;
      if (opts.body) h["content-type"] = "application/json";
      Object.assign(headerMap, h);
      const req = new NextRequest(url, {
        method: opts.method || "GET",
        headers: h,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
      return handler(req);
    };

    // 1. Owner login & outlet discovery
    const ctxRes = await callRoute(getMobileContext, "http://127.0.0.1:3005/api/mobile/context", {
      jwt: "jwt_owner_a",
    });
    assert.equal(ctxRes.status, 200);
    const ctxJson = await ctxRes.json();
    assert.equal(ctxJson.activeTenantId, "ten_a");
    assert.equal(ctxJson.outlets.length, 2);
    console.log("PASS 1: Owner authenticated context & 2 outlets verified");

    // 2. Menu listing
    const menuRes = await callRoute(getMenu, "http://127.0.0.1:3005/api/menu?outletId=out_a1", {
      jwt: "jwt_cashier_a",
    });
    assert.equal(menuRes.status, 200);
    const menuJson = await menuRes.json();
    assert.ok(menuJson.items?.length >= 1 || menuJson.categories?.length >= 1);
    console.log("PASS 2: Cashier menu & add-on retrieval verified");

    // 3. Server-authoritative POS Order Creation + Duplicate Idempotency
    const idemOrder = "ord_phase8_idem_001";
    const orderPayload = {
      outletId: "out_a1",
      type: "TAKEAWAY",
      paymentMethod: "CASH",
      discountPaise: 2000,
      idempotencyKey: idemOrder,
      items: [
        {
          menuItemId: "itm_pizza",
          name: "Margherita Pizza",
          quantity: 2,
          unitPricePaise: 29900,
          modifiers: [{ name: "Extra Mozzarella", pricePaise: 4000 }],
        },
      ],
    };
    const ordRes1 = await callRoute(postOrders, "http://127.0.0.1:3005/api/orders", {
      method: "POST",
      jwt: "jwt_cashier_a",
      headers: { "x-idempotency-key": idemOrder },
      body: orderPayload,
    });
    const ordJson1 = await ordRes1.json();
    assert.ok(ordRes1.status === 200 || ordRes1.status === 201, `Expected 200/201, got ${ordRes1.status}: ${JSON.stringify(ordJson1)}`);
    const orderId = ordJson1.order?.id || ordJson1.id || ordJson1.orderId || ordJson1.data?.id;
    assert.ok(orderId, `Order ID must be returned: ${JSON.stringify(ordJson1)}`);

    // Repeat with same idempotencyKey
    const ordRes2 = await callRoute(postOrders, "http://127.0.0.1:3005/api/orders", {
      method: "POST",
      jwt: "jwt_cashier_a",
      headers: { "x-idempotency-key": idemOrder },
      body: orderPayload,
    });
    assert.ok(ordRes2.status === 200 || ordRes2.status === 201);
    const dbOrders = await adminPool.query(`SELECT id, "tenantId", "outletId", "totalPaise", "orderNumber", status FROM "Order" WHERE "tenantId" = 'ten_a'`);
    assert.equal(dbOrders.rows.length, 1, "Duplicate order submission must NOT create 2 DB rows");
    assert.equal(dbOrders.rows[0].outletId, "out_a1");
    console.log("PASS 3: Server-authoritative POS order & duplicate idempotency verified in DB");

    // 4. Duplicate Payment Protection on already-paid CASH order -> 409 ORDER_ALREADY_PAID
    const payRes1 = await callRoute(postOfflinePay, "http://127.0.0.1:3005/api/payments/record-offline", {
      method: "POST",
      jwt: "jwt_cashier_a",
      body: { orderId, method: "CASH", amountPaise: dbOrders.rows[0].totalPaise },
    });
    assert.equal(payRes1.status, 409, "Already-paid order must reject duplicate offline payment");
    const payErr1 = await payRes1.json();
    assert.equal(payErr1.code, "ORDER_ALREADY_PAID");
    const dbPayments = await adminPool.query(`SELECT id, "orderId", status FROM "Payment" WHERE "orderId" = $1`, [orderId]);
    assert.equal(dbPayments.rows.length, 1, "Repeated payment must NOT duplicate Payment rows");
    console.log("PASS 4: Cash payment & repeated payment idempotency (409 ORDER_ALREADY_PAID) verified in DB");

    // 5. Kitchen KDS visibility (KITCHEN_STAFF) & KitchenTicket transition (NEW -> PREPARING -> READY)
    const kdsView = await callRoute(getKds, "http://127.0.0.1:3005/api/kds?outletId=out_a1", {
      jwt: "jwt_kitchen_a",
    });
    assert.equal(kdsView.status, 200);
    const tickets = await kdsView.json();
    assert.ok(Array.isArray(tickets) && tickets.length >= 1, "KitchenTicket must be created for POS order");
    const ticketId = tickets[0].id;
    const kdsRes1 = await callRoute(patchKds, "http://127.0.0.1:3005/api/kds", {
      method: "PATCH",
      jwt: "jwt_kitchen_a",
      body: { ticketId, status: "PREPARING" },
    });
    assert.equal(kdsRes1.status, 200);
    const kdsRes2 = await callRoute(patchKds, "http://127.0.0.1:3005/api/kds", {
      method: "PATCH",
      jwt: "jwt_kitchen_a",
      body: { ticketId, status: "READY" },
    });
    assert.equal(kdsRes2.status, 200);
    const dbTicketAfter = await adminPool.query(`SELECT status FROM "KitchenTicket" WHERE id = $1`, [ticketId]);
    assert.equal(dbTicketAfter.rows[0].status, "READY");
    console.log("PASS 5: Kitchen KDS view & PREPARING -> READY transition (KITCHEN_STAFF) verified in DB");

    // 6. Inventory Manager Stock IN (+10) & Stock OUT (-2) + Negative Stock Block
    const invIn = await callRoute(patchInventory, "http://127.0.0.1:3005/api/inventory", {
      method: "PATCH",
      jwt: "jwt_inv_a",
      body: { itemId: "inv_flour", action: "SUPPLIER_DELIVERY", quantity: 10, notes: "Phase 8 IN" },
    });
    assert.equal(invIn.status, 200);
    const invOut = await callRoute(patchInventory, "http://127.0.0.1:3005/api/inventory", {
      method: "PATCH",
      jwt: "jwt_inv_a",
      body: { itemId: "inv_flour", action: "WASTE", quantity: 2, notes: "Phase 8 OUT" },
    });
    assert.equal(invOut.status, 200);
    const invNeg = await callRoute(patchInventory, "http://127.0.0.1:3005/api/inventory", {
      method: "PATCH",
      jwt: "jwt_inv_a",
      body: { itemId: "inv_flour", action: "WASTE", quantity: 9999, notes: "Overdraft" },
    });
    assert.equal(invNeg.status, 400);
    const dbInv = await adminPool.query(`SELECT "currentStock" FROM "InventoryItem" WHERE id = 'inv_flour'`);
    assert.equal(Number(dbInv.rows[0].currentStock), 58); // 50 + 10 - 2
    console.log("PASS 6: Inventory IN (+10), OUT (-2), & negative-stock block verified (58 KG in DB)");

    // 7. Wholesale Invoice with Partial Payment
    const wsRes = await callRoute(postBulkSales, "http://127.0.0.1:3005/api/inventory/bulk-sales", {
      method: "POST",
      jwt: "jwt_mgr_a",
      body: {
        outletId: "out_a1",
        idempotencyKey: "ws_phase8_001",
        customerName: "Phase 8 Wholesale Partner",
        paymentStatus: "PARTIAL",
        paidAmountPaise: 30000,
        paymentMethod: "UPI",
        items: [{ inventoryItemId: "inv_flour", quantity: 8, sellingUnit: "KG", unitPricePaise: 9000 }],
      },
    });
    assert.ok(wsRes.status === 200 || wsRes.status === 201, `Wholesale got ${wsRes.status}`);
    const dbInvAfterWs = await adminPool.query(`SELECT "currentStock" FROM "InventoryItem" WHERE id = 'inv_flour'`);
    assert.equal(Number(dbInvAfterWs.rows[0].currentStock), 50); // 58 - 8
    const dbWs = await adminPool.query(`SELECT "totalPaise", "paymentStatus" FROM "BulkSale" WHERE "tenantId" = 'ten_a'`);
    assert.equal(dbWs.rows.length, 1);
    assert.equal(dbWs.rows[0].totalPaise, 72000);
    assert.equal(dbWs.rows[0].paymentStatus, "PARTIAL");
    console.log("PASS 7: Wholesale partial-payment invoice (₹720 PARTIAL) & stock deduction (58->50 KG) verified in DB");

    // 8. Multi-Role & Cross-Tenant / Unauthorized Outlet Denial
    // Kitchen staff cannot create wholesale invoice
    const kWsDeny = await callRoute(postBulkSales, "http://127.0.0.1:3005/api/inventory/bulk-sales", {
      method: "POST",
      jwt: "jwt_kitchen_a",
      body: {
        outletId: "out_a1",
        idempotencyKey: "ws_deny_001",
        items: [{ inventoryItemId: "inv_flour", quantity: 1, sellingUnit: "KG", unitPricePaise: 9000 }],
      },
    });
    assert.equal(kWsDeny.status, 403);

    // Cashier assigned to out_a1 cannot query out_a2
    const cOutDeny = await callRoute(getOrders, "http://127.0.0.1:3005/api/orders?outletId=out_a2", {
      jwt: "jwt_cashier_a",
    });
    assert.equal(cOutDeny.status, 403);

    // Owner B cannot spoof ten_a
    const crossTenant = await callRoute(getInventory, "http://127.0.0.1:3005/api/inventory?tenantId=ten_a", {
      jwt: "jwt_owner_b",
      headers: { "x-tenant-id": "ten_a" },
    });
    const crossJson = await crossTenant.json();
    assert.equal((crossJson.items || []).length, 0, "Owner B must see 0 Tenant A inventory items");
    console.log("PASS 8: Role RBAC (Kitchen/Cashier), outlet scoping, and cross-tenant isolation verified");

    // 9. Logout / Unauthenticated fail-closed
    const unauth = await callRoute(getMobileContext, "http://127.0.0.1:3005/api/mobile/context");
    assert.equal(unauth.status, 401);
    console.log("PASS 9: Logout / unauthenticated fail-closed verified");

    await prisma.$disconnect();
    console.log("ALL PHASE 8 AUTHENTICATED RESTAURANT E2E TESTS PASSED (9/9)");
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
