/**
 * Isolated Menu & Inventory PostgreSQL 17 RLS Integration Test Suite (Phase 2C-2B)
 * Exercises REAL Next.js API handlers for:
 * - /api/menu, /api/menu/addons, /api/tax
 * - /api/inventory, /api/inventory/barcode, /api/inventory/bulk-sales, /api/inventory/transfers
 * - /api/recipes, /api/purchases, /api/suppliers, /api/supplier-prices
 * - /api/orders (recipe consumption + variant/addon pricing integration)
 * against ephemeral PostgreSQL 17 running strictly as `restronex_app` (`NOBYPASSRLS`) with `PG_POOL_MAX = 1`.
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

const PORT = 55435;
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
  clk_inv_a1: { email: "inva1@alpha.test", name: "Inventory Mgr A1" },
  clk_susp_a: { email: "susp@alpha.test", name: "Suspended A" },
  clk_owner_b: { email: "ownerb@beta.test", name: "Owner B" },
};

const orgDirectory: Record<string, { name: string; slug: string }> = {
  org_a: { name: "Alpha Kitchen", slug: "alpha" },
  org_b: { name: "Beta Bistro", slug: "beta" },
};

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
  const dataDir = `/tmp/restronex_menu_inv_pg_${process.pid}`;
  const logFile = `/tmp/restronex_menu_inv_pg_${process.pid}.log`;

  if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });

  const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/restronex_menu_inv_rls_test`;
  const appUrl = `postgresql://restronex_app:isolated_rls_pass@127.0.0.1:${PORT}/restronex_menu_inv_rls_test`;

  process.env.DATABASE_URL = appUrl;
  process.env.DIRECT_URL = adminUrl;
  process.env.PG_POOL_MAX = "1";
  process.env.JWT_SECRET = "test-jwt-secret-isolated-menu-inv-32chars!!";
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
      "restronex_menu_inv_rls_test",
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
          ('u_owner_a', 'clk_owner_a', 'ownera@alpha.test', 'Owner A',         'OWNER',             false, NOW()),
          ('u_mgr_a1',  'clk_mgr_a1',  'mgra1@alpha.test',  'Manager A1',      'MANAGER',           false, NOW()),
          ('u_cash_a1', 'clk_cash_a1', 'casha1@alpha.test', 'Cashier A1',      'CASHIER',           false, NOW()),
          ('u_inv_a1',  'clk_inv_a1',  'inva1@alpha.test',  'Inventory Mgr',   'INVENTORY_MANAGER', false, NOW()),
          ('u_susp_a',  'clk_susp_a',  'susp@alpha.test',   'Suspended A',     'CASHIER',           false, NOW()),
          ('u_owner_b', 'clk_owner_b', 'ownerb@beta.test',  'Owner B',         'OWNER',             false, NOW());

        INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "featuresJson", "maxOutlets", "maxUsers") VALUES
          ('plan_growth', 'Growth', 'growth', 199900, 1999000, '["pos","kds","inventory","crm"]', 5, 50);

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
          ('m_owner_a', 'u_owner_a', 'tenant_a', 'OWNER',             'ACTIVE',    NULL,        NOW()),
          ('m_mgr_a1',  'u_mgr_a1',  'tenant_a', 'MANAGER',           'ACTIVE',    'outlet_a1', NOW()),
          ('m_cash_a1', 'u_cash_a1', 'tenant_a', 'CASHIER',           'ACTIVE',    'outlet_a1', NOW()),
          ('m_inv_a1',  'u_inv_a1',  'tenant_a', 'INVENTORY_MANAGER', 'ACTIVE',    'outlet_a1', NOW()),
          ('m_susp_a',  'u_susp_a',  'tenant_a', 'CASHIER',           'SUSPENDED', 'outlet_a1', NOW()),
          ('m_owner_b', 'u_owner_b', 'tenant_b', 'OWNER',             'ACTIVE',    NULL,        NOW());

        INSERT INTO "TaxConfig" ("id", "tenantId", "name", "rateBps", "isActive") VALUES
          ('tax_a', 'tenant_a', 'GST 5%', 500, true),
          ('tax_b', 'tenant_b', 'GST B',  500, true);

        INSERT INTO "MenuCategory" ("id", "tenantId", "name", "slug") VALUES
          ('cat_a', 'tenant_a', 'Waffles', 'waffles'),
          ('cat_b', 'tenant_b', 'Burgers', 'burgers');

        INSERT INTO "MenuItem" ("id", "tenantId", "categoryId", "name", "pricePaise", "taxConfigId", "isActive", "isSoldOut") VALUES
          ('mi_a1', 'tenant_a', 'cat_a', 'Belgian Waffle', 20000, 'tax_a', true, false),
          ('mi_b1', 'tenant_b', 'cat_b', 'Beta Burger',    25000, 'tax_b', true, false);

        INSERT INTO "AddonGroup" ("id", "tenantId", "name", "selectionType") VALUES
          ('ag_a', 'tenant_a', 'Toppings A', 'MULTIPLE'),
          ('ag_b', 'tenant_b', 'Toppings B', 'MULTIPLE');

        INSERT INTO "AddonOption" ("id", "tenantId", "addonGroupId", "name", "pricePaise") VALUES
          ('ao_a1', 'tenant_a', 'ag_a', 'Nutella', 4000),
          ('ao_b1', 'tenant_b', 'ag_b', 'Bacon',   6000);

        INSERT INTO "Supplier" ("id", "tenantId", "name", "phone") VALUES
          ('sup_a', 'tenant_a', 'Alpha Dairy',  '9000011111'),
          ('sup_b', 'tenant_b', 'Beta Meats',   '9000022222');

        INSERT INTO "InventoryItem" ("id", "tenantId", "outletId", "supplierId", "name", "unit", "currentStock", "costPerUnitPaise", "barcode", "sku") VALUES
          ('inv_a1', 'tenant_a', 'outlet_a1', 'sup_a', 'Waffle Batter A1', 'KG', 20, 10000, 'BAR-A1', 'SKU-A1'),
          ('inv_a2', 'tenant_a', 'outlet_a2', 'sup_a', 'Syrup A2',         'L',  15, 12000, 'BAR-A2', 'SKU-A2'),
          ('inv_b1', 'tenant_b', 'outlet_b1', 'sup_b', 'Burger Bun B1',    'PCS',30,  5000, 'BAR-B1', 'SKU-B1');

        INSERT INTO "Table" ("id", "tenantId", "outletId", "number", "qrToken", "qrOrderingEnabled") VALUES
          ('tbl_a1', 'tenant_a', 'outlet_a1', 'T1', 'qr_a1_sec', true);
      `);

      const appPool = new pg.Pool({
        connectionString: appUrl,
        max: 1,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
      });
      assert.equal(appPool.options.max, 1, "Isolated pool must enforce PG_POOL_MAX = 1");

      const rawAppPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });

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
        assert.equal(dbMod.prisma, appPrisma);

        const { withRlsTransaction } = await import("../src/lib/rls-context");
        const menuRoute = await import("../src/app/api/menu/route");
        const addonsRoute = await import("../src/app/api/menu/addons/route");
        const taxRoute = await import("../src/app/api/tax/route");
        const invRoute = await import("../src/app/api/inventory/route");
        const barcodeRoute = await import("../src/app/api/inventory/barcode/route");
        const bulkSalesRoute = await import("../src/app/api/inventory/bulk-sales/route");
        const transfersRoute = await import("../src/app/api/inventory/transfers/route");
        const recipesRoute = await import("../src/app/api/recipes/route");
        const purchasesRoute = await import("../src/app/api/purchases/route");
        const suppliersRoute = await import("../src/app/api/suppliers/route");
        const supplierPricesRoute = await import("../src/app/api/supplier-prices/route");
        const ordersRoute = await import("../src/app/api/orders/route");

        const roleInfo = await adminPool.query(`SELECT current_setting('server_version') AS ver`);

        const clerkToUser: Record<string, string> = {
          clk_owner_a: "u_owner_a",
          clk_mgr_a1: "u_mgr_a1",
          clk_cash_a1: "u_cash_a1",
          clk_inv_a1: "u_inv_a1",
          clk_susp_a: "u_susp_a",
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

        // Confirm NOBYPASSRLS role
        await withRlsTransaction(
          { userId: "u_owner_a", tenantId: "tenant_a", accessMode: "tenant_member" },
          async (tx) => {
            const rows: any[] = await tx.$queryRaw`
              SELECT current_user AS role_name, r.rolbypassrls FROM pg_roles r WHERE r.rolname = current_user
            `;
            assert.equal(rows[0].role_name, "restronex_app");
            assert.equal(rows[0].rolbypassrls, false);
          }
        );

        // SCENARIO 14: Unauthenticated fail closed
        setClerk(null);
        assert.equal((await menuRoute.GET(new NextRequest("http://localhost/api/menu"))).status, 401);
        assert.equal((await invRoute.GET(new NextRequest("http://localhost/api/inventory"))).status, 401);
        assert.equal((await purchasesRoute.GET(new NextRequest("http://localhost/api/purchases"))).status, 401);

        // SCENARIO 13: Suspended memberships fail closed across Menu & Inventory
        setClerk("clk_susp_a", "org_a");
        assert.equal((await menuRoute.GET(new NextRequest("http://localhost/api/menu?tenantId=tenant_a"))).status, 403);
        assert.equal((await invRoute.GET(new NextRequest("http://localhost/api/inventory?tenantId=tenant_a"))).status, 403);

        // SCENARIO 1 & 2: Tenant A manages its own menu & cannot touch Tenant B items
        setClerk("clk_owner_a", "org_a");
        const createdCatRes = await menuRoute.POST(
          new NextRequest("http://localhost/api/menu", {
            method: "POST",
            body: JSON.stringify({ type: "category", name: "Shakes" }),
          })
        );
        assert.equal(createdCatRes.status, 200);
        const createdCat = await createdCatRes.json();

        const createdItemRes = await menuRoute.POST(
          new NextRequest("http://localhost/api/menu", {
            method: "POST",
            body: JSON.stringify({
              type: "item",
              categoryId: createdCat.id,
              name: "Chocolate Shake",
              pricePaise: 15000,
              taxConfigId: "tax_a",
              addonGroupIds: ["ag_a"],
              variants: [
                { name: "Regular", pricePaise: 15000 },
                { name: "Large", pricePaise: 22000 },
              ],
            }),
          })
        );
        assert.equal(createdItemRes.status, 200);
        const createdItem = await createdItemRes.json();
        assert.equal(createdItem.variants.length, 2);
        assert.equal(createdItem.addonLinks.length, 1);

        const bulkPriceRes = await menuRoute.PATCH(
          new NextRequest("http://localhost/api/menu", {
            method: "PATCH",
            body: JSON.stringify({
              action: "bulk_price",
              itemIds: [createdItem.id],
              flatAmountPaise: 1000,
            }),
          })
        );
        assert.equal(bulkPriceRes.status, 200);

        const menuGetA = await (
          await menuRoute.GET(new NextRequest("http://localhost/api/menu?tenantId=tenant_a"))
        ).json();
        assert.ok(menuGetA.items.every((i: any) => i.tenantId === "tenant_a"));
        assert.equal(menuGetA.items.some((i: any) => i.id === "mi_b1"), false);

        // Cross-tenant PUT / DELETE on mi_b1 blocked
        assert.equal(
          (
            await menuRoute.PUT(
              new NextRequest("http://localhost/api/menu", {
                method: "PUT",
                body: JSON.stringify({ id: "mi_b1", name: "Hacked" }),
              })
            )
          ).status,
          404
        );
        assert.equal(
          (
            await menuRoute.DELETE(
              new NextRequest("http://localhost/api/menu?id=mi_b1&type=item", { method: "DELETE" })
            )
          ).status,
          404
        );

        // SCENARIO 3: Cross-tenant addon, category, tax references rejected 403
        for (const payload of [
          { type: "item", categoryId: "cat_b", name: "X", pricePaise: 1000 },
          { type: "item", categoryId: "cat_a", taxConfigId: "tax_b", name: "X", pricePaise: 1000 },
          { type: "item", categoryId: "cat_a", addonGroupIds: ["ag_b"], name: "X", pricePaise: 1000 },
        ]) {
          assert.equal(
            (
              await menuRoute.POST(
                new NextRequest("http://localhost/api/menu", {
                  method: "POST",
                  body: JSON.stringify(payload),
                })
              )
            ).status,
            403
          );
        }
        assert.equal(
          (
            await addonsRoute.POST(
              new NextRequest("http://localhost/api/menu/addons", {
                method: "POST",
                body: JSON.stringify({
                  action: "link_product",
                  menuItemId: "mi_b1",
                  addonGroupId: "ag_a",
                }),
              })
            )
          ).status,
          403
        );
        assert.equal(
          (
            await taxRoute.POST(
              new NextRequest("http://localhost/api/tax", {
                method: "POST",
                body: JSON.stringify({ id: "tax_b", name: "Hijack", rateBps: 0 }),
              })
            )
          ).status,
          404
        );

        // SCENARIO 4: Unauthorized staff (CASHIER) cannot modify menu configuration
        setClerk("clk_cash_a1", "org_a");
        assert.equal(
          (
            await menuRoute.POST(
              new NextRequest("http://localhost/api/menu", {
                method: "POST",
                body: JSON.stringify({ type: "category", name: "Blocked Cat" }),
              })
            )
          ).status,
          403
        );
        assert.equal(
          (
            await addonsRoute.POST(
              new NextRequest("http://localhost/api/menu/addons", {
                method: "POST",
                body: JSON.stringify({ action: "create_group", name: "Blocked Addon" }),
              })
            )
          ).status,
          403
        );

        // SCENARIO 5: Outlet-restricted inventory visibility
        setClerk("clk_inv_a1", "org_a");
        const invListInvMgr = await (
          await invRoute.GET(new NextRequest("http://localhost/api/inventory?tenantId=tenant_a"))
        ).json();
        assert.ok(invListInvMgr.items.some((i: any) => i.id === "inv_a1"));
        assert.equal(invListInvMgr.items.some((i: any) => i.id === "inv_a2"), false, "Restricted to outlet_a1");
        assert.equal(invListInvMgr.items.some((i: any) => i.id === "inv_b1"), false, "No Tenant B inventory");

        // SCENARIO 6: Cross-tenant ingredient, supplier, and barcode references rejected
        setClerk("clk_owner_a", "org_a");
        assert.equal(
          (
            await recipesRoute.POST(
              new NextRequest("http://localhost/api/recipes", {
                method: "POST",
                body: JSON.stringify({
                  menuItemId: "mi_a1",
                  yieldQty: 1,
                  ingredients: [{ inventoryItemId: "inv_b1", quantity: 1 }],
                }),
              })
            )
          ).status,
          403
        );
        assert.equal(
          (
            await invRoute.POST(
              new NextRequest("http://localhost/api/inventory", {
                method: "POST",
                body: JSON.stringify({ name: "Bad Supplier Item", supplierId: "sup_b" }),
              })
            )
          ).status,
          403
        );
        assert.equal(
          (
            await supplierPricesRoute.POST(
              new NextRequest("http://localhost/api/supplier-prices", {
                method: "POST",
                body: JSON.stringify({ inventoryItemId: "inv_a1", supplierId: "sup_b", pricePaise: 5000 }),
              })
            )
          ).status,
          403
        );
        assert.equal(
          (
            await barcodeRoute.GET(
              new NextRequest("http://localhost/api/inventory/barcode?code=BAR-B1")
            )
          ).status,
          404
        );
        assert.equal(
          (
            await suppliersRoute.PATCH(
              new NextRequest("http://localhost/api/suppliers", {
                method: "PATCH",
                body: JSON.stringify({ supplierId: "sup_b", name: "Hacked" }),
              })
            )
          ).status,
          404
        );

        // SCENARIO 7 & 8: Cross-outlet stock transfer authorization, balance & duplicate guard
        assert.equal(
          (
            await transfersRoute.POST(
              new NextRequest("http://localhost/api/inventory/transfers", {
                method: "POST",
                body: JSON.stringify({
                  fromOutletId: "outlet_a1",
                  toOutletId: "outlet_b1",
                  items: [{ inventoryItemId: "inv_a1", quantity: 2, unit: "KG" }],
                }),
              })
            )
          ).status,
          403,
          "Foreign destination outlet rejected"
        );

        const transferPost = await transfersRoute.POST(
          new NextRequest("http://localhost/api/inventory/transfers", {
            method: "POST",
            body: JSON.stringify({
              fromOutletId: "outlet_a1",
              toOutletId: "outlet_a2",
              items: [{ inventoryItemId: "inv_a1", quantity: 5, unit: "KG" }],
            }),
          })
        );
        assert.equal(transferPost.status, 200);
        const transferId = (await transferPost.json()).transfer.id;

        // Dispatch concurrent race -> only ONE succeeds (200), duplicate fails 409
        const [disp1, disp2] = await Promise.all([
          transfersRoute.PATCH(
            new NextRequest("http://localhost/api/inventory/transfers", {
              method: "PATCH",
              body: JSON.stringify({ transferId, action: "DISPATCH" }),
            })
          ),
          transfersRoute.PATCH(
            new NextRequest("http://localhost/api/inventory/transfers", {
              method: "PATCH",
              body: JSON.stringify({ transferId, action: "DISPATCH" }),
            })
          ),
        ]);
        assert.deepEqual([disp1.status, disp2.status].sort(), [200, 409]);

        // Restricted outlet_a1 manager cannot RECEIVE at outlet_a2
        setClerk("clk_inv_a1", "org_a");
        assert.equal(
          (
            await transfersRoute.PATCH(
              new NextRequest("http://localhost/api/inventory/transfers", {
                method: "PATCH",
                body: JSON.stringify({ transferId, action: "RECEIVE" }),
              })
            )
          ).status,
          403
        );

        // Owner A receives at outlet_a2 -> source inv_a1 is 15, destination outlet_a2 item is 5
        setClerk("clk_owner_a", "org_a");
        const recRes = await transfersRoute.PATCH(
          new NextRequest("http://localhost/api/inventory/transfers", {
            method: "PATCH",
            body: JSON.stringify({ transferId, action: "RECEIVE" }),
          })
        );
        assert.equal(recRes.status, 200);
        const stockAfterTransfer = await adminPool.query(
          `SELECT "currentStock" FROM "InventoryItem" WHERE "id" = 'inv_a1'`
        );
        assert.equal(Number(stockAfterTransfer.rows[0].currentStock), 15);
        const destAfterTransfer = await adminPool.query(
          `SELECT "currentStock" FROM "InventoryItem" WHERE "tenantId" = 'tenant_a' AND "outletId" = 'outlet_a2'`
        );
        assert.equal(Number(destAfterTransfer.rows[0]?.currentStock), 5);
        // Restore inv_a1 to 20 before Scenario 9 concurrency burst
        await adminPool.query(`UPDATE "InventoryItem" SET "currentStock" = 20 WHERE "id" = 'inv_a1'`);

        // SCENARIO 9: Concurrent inventory adjustments preserve exact balance & prevent negative stock
        const [adj1, adj2, adj3] = await Promise.all([
          invRoute.PATCH(
            new NextRequest("http://localhost/api/inventory", {
              method: "PATCH",
              body: JSON.stringify({ itemId: "inv_a1", action: "WASTE", quantity: 8 }),
            })
          ),
          invRoute.PATCH(
            new NextRequest("http://localhost/api/inventory", {
              method: "PATCH",
              body: JSON.stringify({ itemId: "inv_a1", action: "WASTE", quantity: 8 }),
            })
          ),
          invRoute.PATCH(
            new NextRequest("http://localhost/api/inventory", {
              method: "PATCH",
              body: JSON.stringify({ itemId: "inv_a1", action: "WASTE", quantity: 8 }),
            })
          ),
        ]);
        // Starting stock = 20 -> two 8kg deductions succeed (20 -> 12 -> 4), third fails 400 (insufficient stock)
        assert.deepEqual([adj1.status, adj2.status, adj3.status].sort(), [200, 200, 400]);
        const stockAfterAdj = await adminPool.query(
          `SELECT "currentStock" FROM "InventoryItem" WHERE "id" = 'inv_a1'`
        );
        assert.equal(Number(stockAfterAdj.rows[0].currentStock), 4);

        // SCENARIO 10: Bulk sale retries (POST idempotencyKey + concurrent CONFIRM_DRAFT) never double-deduct
        const bsRes1 = await bulkSalesRoute.POST(
          new NextRequest("http://localhost/api/inventory/bulk-sales", {
            method: "POST",
            body: JSON.stringify({
              outletId: "outlet_a1",
              idempotencyKey: "retry-bs-key-1",
              items: [{ inventoryItemId: "inv_a1", quantity: 2, sellingUnit: "KG", unitPricePaise: 15000 }],
            }),
          })
        );
        const bsRes2 = await bulkSalesRoute.POST(
          new NextRequest("http://localhost/api/inventory/bulk-sales", {
            method: "POST",
            body: JSON.stringify({
              outletId: "outlet_a1",
              idempotencyKey: "retry-bs-key-1",
              items: [{ inventoryItemId: "inv_a1", quantity: 2, sellingUnit: "KG", unitPricePaise: 15000 }],
            }),
          })
        );
        assert.equal(bsRes1.status, 200);
        assert.equal(bsRes2.status, 200);
        assert.equal((await bsRes1.json()).invoiceNumber, (await bsRes2.json()).invoiceNumber);
        const stockAfterBsRetry = await adminPool.query(
          `SELECT "currentStock" FROM "InventoryItem" WHERE "id" = 'inv_a1'`
        );
        assert.equal(Number(stockAfterBsRetry.rows[0].currentStock), 2, "Retry did not double-deduct stock");

        const draftBs = await (
          await bulkSalesRoute.POST(
            new NextRequest("http://localhost/api/inventory/bulk-sales", {
              method: "POST",
              body: JSON.stringify({
                outletId: "outlet_a1",
                isDraft: true,
                items: [{ inventoryItemId: "inv_a1", quantity: 1, sellingUnit: "KG", unitPricePaise: 15000 }],
              }),
            })
          )
        ).json();
        const [conf1, conf2] = await Promise.all([
          bulkSalesRoute.PATCH(
            new NextRequest("http://localhost/api/inventory/bulk-sales", {
              method: "PATCH",
              body: JSON.stringify({ bulkSaleId: draftBs.bulkSale.id, action: "CONFIRM_DRAFT" }),
            })
          ),
          bulkSalesRoute.PATCH(
            new NextRequest("http://localhost/api/inventory/bulk-sales", {
              method: "PATCH",
              body: JSON.stringify({ bulkSaleId: draftBs.bulkSale.id, action: "CONFIRM_DRAFT" }),
            })
          ),
        ]);
        assert.deepEqual([conf1.status, conf2.status].sort(), [200, 409]);

        // SCENARIO 12: Failed multi-item bulk sale rolls back all stock & movements
        const movCountBeforeRollback = await adminPool.query(
          `SELECT COUNT(*)::int AS cnt FROM "StockMovement" WHERE "tenantId" = 'tenant_a'`
        );
        const failBs = await bulkSalesRoute.POST(
          new NextRequest("http://localhost/api/inventory/bulk-sales", {
            method: "POST",
            body: JSON.stringify({
              outletId: "outlet_a1",
              items: [
                { inventoryItemId: "inv_a1", quantity: 1, sellingUnit: "KG", unitPricePaise: 10000 },
                { inventoryItemId: "inv_a1", quantity: 50, sellingUnit: "KG", unitPricePaise: 10000 },
              ],
            }),
          })
        );
        assert.equal(failBs.status, 400);
        const movCountAfterRollback = await adminPool.query(
          `SELECT COUNT(*)::int AS cnt FROM "StockMovement" WHERE "tenantId" = 'tenant_a'`
        );
        assert.equal(movCountAfterRollback.rows[0].cnt, movCountBeforeRollback.rows[0].cnt);

        // SCENARIO 11: Purchase orders tenant-scoped & RECEIVE_PO concurrent replay protection
        const poCreate = await purchasesRoute.POST(
          new NextRequest("http://localhost/api/purchases", {
            method: "POST",
            body: JSON.stringify({
              supplierId: "sup_a",
              outletId: "outlet_a1",
              items: [{ inventoryItemId: "inv_a1", quantity: 10, unit: "KG", unitCostPaise: 9000 }],
            }),
          })
        );
        assert.equal(poCreate.status, 200);
        const poId = (await poCreate.json()).purchaseOrder.id;

        const [poRec1, poRec2] = await Promise.all([
          purchasesRoute.PATCH(
            new NextRequest("http://localhost/api/purchases", {
              method: "PATCH",
              body: JSON.stringify({ poId, action: "RECEIVE_PO" }),
            })
          ),
          purchasesRoute.PATCH(
            new NextRequest("http://localhost/api/purchases", {
              method: "PATCH",
              body: JSON.stringify({ poId, action: "RECEIVE_PO" }),
            })
          ),
        ]);
        assert.deepEqual([poRec1.status, poRec2.status].sort(), [200, 400]);

        setClerk("clk_owner_b", "org_b");
        assert.equal(
          (
            await purchasesRoute.PATCH(
              new NextRequest("http://localhost/api/purchases", {
                method: "PATCH",
                body: JSON.stringify({ poId, notes: "Hijacked" }),
              })
            )
          ).status,
          404
        );

        // SCENARIO 16: Menu variant + addon pricing + recipe consumption consistency with Orders
        setClerk("clk_owner_a", "org_a");
        const recipeSave = await recipesRoute.POST(
          new NextRequest("http://localhost/api/recipes", {
            method: "POST",
            body: JSON.stringify({
              menuItemId: "mi_a1",
              yieldQty: 1,
              ingredients: [{ inventoryItemId: "inv_a1", quantity: 2 }],
            }),
          })
        );
        assert.equal(recipeSave.status, 200);

        // Link addon group ag_a to mi_a1 and save recipe before placing order
        const linkAddonRes = await addonsRoute.POST(
          new NextRequest("http://localhost/api/menu/addons", {
            method: "POST",
            body: JSON.stringify({
              action: "link_product",
              menuItemId: "mi_a1",
              addonGroupId: "ag_a",
            }),
          })
        );
        assert.equal(linkAddonRes.status, 200);

        const stockBeforeOrder = Number(
          (await adminPool.query(`SELECT "currentStock" FROM "InventoryItem" WHERE "id" = 'inv_a1'`)).rows[0]
            .currentStock
        );
        const orderRes = await ordersRoute.POST(
          new NextRequest("http://localhost/api/orders", {
            method: "POST",
            body: JSON.stringify({
              outletId: "outlet_a1",
              tableId: "tbl_a1",
              type: "DINE_IN",
              items: [
                {
                  menuItemId: "mi_a1",
                  name: "Belgian Waffle",
                  quantity: 2,
                  unitPricePaise: 20000,
                  modifiers: [{ groupId: "ag_a", optionId: "ao_a1", name: "Nutella", pricePaise: 1 }],
                },
              ],
            }),
          })
        );
        assert.equal(orderRes.status, 200);
        const orderJson = await orderRes.json();
        // (20000 + 4000) * 2 = 48000 subtotal; verify authoritative addon pricing applied
        assert.equal(orderJson.totals.subtotal, 48000);
        const stockAfterOrder = Number(
          (await adminPool.query(`SELECT "currentStock" FROM "InventoryItem" WHERE "id" = 'inv_a1'`)).rows[0]
            .currentStock
        );
        assert.equal(stockAfterOrder, stockBeforeOrder - 4, "2 orders * 2kg ingredient = 4kg consumed");

        // SCENARIO 15: Rollback GUC reset & PG_POOL_MAX=1 concurrent burst
        let rolledBack = false;
        try {
          await withRlsTransaction(
            { userId: "u_owner_a", tenantId: "tenant_a", accessMode: "tenant_member" },
            async () => {
              throw new Error("Simulated rollback");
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
              NULLIF(current_setting('app.current_tenant_id', true), '') AS tid
          `;
          assert.equal(settings[0].uid, null);
          assert.equal(settings[0].tid, null);
        });

        const burst = await Promise.all([
          menuRoute.GET(new NextRequest("http://localhost/api/menu?tenantId=tenant_a")),
          addonsRoute.GET(new NextRequest("http://localhost/api/menu/addons?tenantId=tenant_a")),
          taxRoute.GET(new NextRequest("http://localhost/api/tax?tenantId=tenant_a")),
          invRoute.GET(new NextRequest("http://localhost/api/inventory?tenantId=tenant_a")),
          recipesRoute.GET(new NextRequest("http://localhost/api/recipes?tenantId=tenant_a")),
          purchasesRoute.GET(new NextRequest("http://localhost/api/purchases?tenantId=tenant_a")),
          suppliersRoute.GET(new NextRequest("http://localhost/api/suppliers?tenantId=tenant_a")),
        ]);
        for (const r of burst) {
          assert.equal(r.status, 200);
        }

        // "Today", expiry and wholesale dates follow the restaurant's own day.
        setClerk("clk_owner_a", "org_a");
        const { addDaysToDateString, getTimeZoneDayBoundsUtc } = await import("../src/lib/timezone");
        const readStock = async () => {
          const res = await invRoute.GET(new NextRequest("http://localhost/api/inventory?tenantId=tenant_a&movementLimit=500"));
          assert.equal(res.status, 200);
          const text = JSON.stringify(await res.json());
          const read = (key: string) => Number(text.match(new RegExp(`"${key}":(\\d+)`))![1]);
          return { wasted: read("todayWastagePaise"), expiring: read("expiringCount") };
        };
        await adminPool.query(`UPDATE "InventoryItem" SET "expiryDate" = NULL WHERE "tenantId" = 'tenant_a'`);
        await adminPool.query(`DELETE FROM "StockMovement" WHERE "tenantId" = 'tenant_a'`);
        const cost = Number((await adminPool.query(`SELECT "costPerUnitPaise" AS c FROM "InventoryItem" WHERE id = 'inv_a1'`)).rows[0].c);
        for (const timeZone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kolkata"]) {
          await adminPool.query(`UPDATE "Tenant" SET "timeZone" = $1 WHERE id = 'tenant_a'`, [timeZone]);
          const today = getTimeZoneDayBoundsUtc(null, timeZone);
          for (const [id, ms, quantity] of [
            ["waste_yesterday", today.startOfDay.getTime() - 60_000, 5],
            ["waste_today", today.startOfDay.getTime() + 1_000, 2],
          ] as [string, number, number][]) {
            await adminPool.query(
              `INSERT INTO "StockMovement" ("id", "tenantId", "outletId", "inventoryItemId", "type", "quantity", "createdAt")
               VALUES ($1, 'tenant_a', 'outlet_a1', 'inv_a1', 'WASTE', $2, $3)
               ON CONFLICT ("id") DO UPDATE SET "createdAt" = EXCLUDED."createdAt"`,
              [id, quantity, new Date(ms).toISOString().slice(0, 19)]
            );
          }
          assert.equal((await readStock()).wasted, 2 * cost, `${timeZone}: only today's waste counts`);

          for (const [days, expected] of [[-1, 0], [0, 1], [30, 1], [31, 0]]) {
            await adminPool.query(`UPDATE "InventoryItem" SET "expiryDate" = $1 WHERE id = 'inv_a1'`, [
              `${addDaysToDateString(today.date, days)}T00:00:00`,
            ]);
            assert.equal((await readStock()).expiring, expected, `${timeZone}: expiry ${days} days from today`);
          }

          const day = getTimeZoneDayBoundsUtc("2026-12-23", timeZone);
          for (const [id, ms] of [
            ["bs_before", day.startOfDay.getTime() - 60_000],
            ["bs_first", day.startOfDay.getTime() + 60_000],
            ["bs_last", day.endOfDay.getTime() - 60_000],
            ["bs_after", day.endOfDay.getTime() + 60_000],
          ] as [string, number][]) {
            await adminPool.query(
              `INSERT INTO "BulkSale" ("id", "tenantId", "outletId", "invoiceNumber", "saleDate", "updatedAt")
               VALUES ($1, 'tenant_a', 'outlet_a1', $1, $2, NOW())
               ON CONFLICT ("id") DO UPDATE SET "saleDate" = EXCLUDED."saleDate"`,
              [id, new Date(ms).toISOString().slice(0, 19)]
            );
          }
          const wholesale = await bulkSalesRoute.GET(
            new NextRequest("http://localhost/api/inventory/bulk-sales?search=bs_&startDate=2026-12-23&endDate=2026-12-23")
          );
          assert.equal(wholesale.status, 200);
          const numbers = [...new Set(JSON.stringify(await wholesale.json()).match(/bs_(?:before|first|last|after)/g) ?? [])].sort();
          assert.deepEqual(numbers, ["bs_first", "bs_last"], timeZone);
        }
        console.log("  ✓ waste today, expiry and wholesale dates follow the restaurant's own day");

        assert.equal(unexpectedErrors.length, 0, `Unexpected errors: ${unexpectedErrors.join("; ")}`);

        console.log("MENU_INVENTORY_RLS_INTEGRATION_SUITE_PASSED", {
          postgresqlVersion: roleInfo.rows[0].ver,
          roleTested: "restronex_app (NOBYPASSRLS)",
          pgPoolMax: appPool.options.max,
          nestedTransactionsDetected: 0,
          arrayTransactionsDetected: 0,
          scenariosPassed: 16,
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
  console.error("MENU_INVENTORY_RLS_INTEGRATION_FAILED:", err);
  process.exit(1);
});
