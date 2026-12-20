/**
 * Phase 59 — Inventory Consolidation, Transfers, Partial PO, Low-Stock & RLS Tests (Ephemeral PG17).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import Module, { registerHooks } from "node:module";
import path from "node:path";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { NextRequest } from "next/server";

const PORT = 55479;
const PG_BIN = "/opt/homebrew/bin";
const ROOT_DIR = path.resolve(__dirname, "..");
const MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261202000001_comprehensive_rls_and_app_role.sql"
);

function findPgBin(tool: string): string {
  const p = path.join(PG_BIN, tool);
  return fs.existsSync(p) ? p : tool;
}

const clerkState = { userId: "clk_59_owner_a" as string | null, orgId: "org_59_a" as string | null };
const clerkMock = {
  auth: async () => ({ userId: clerkState.userId, orgId: clerkState.orgId, sessionId: "sess_59" }),
  currentUser: async () => null,
  verifyToken: async () => null,
  clerkClient: async () => ({
    organizations: { getOrganization: async () => ({ name: "Org 59 A", slug: "org-59-a" }) },
  }),
};
(globalThis as any).__mockClerk59 = clerkMock;

registerHooks({
  resolve(s, c, n) {
    if (s === "@clerk/nextjs/server") return { url: "mock://clerk-59", shortCircuit: true };
    return n(s, c);
  },
  load(u, c, n) {
    if (u === "mock://clerk-59") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const m = globalThis.__mockClerk59;
          export const auth = (...a) => m.auth(...a);
          export const currentUser = (...a) => m.currentUser(...a);
          export const verifyToken = (...a) => m.verifyToken(...a);
          export const clerkClient = (...a) => m.clerkClient(...a);
        `,
      };
    }
    return n(u, c);
  },
});

const originalLoad = (Module as any)._load;
(Module as any)._load = function patchedLoad(request: string, parent: any, isMain: boolean) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
      headers: async () => new Headers({ "x-forwarded-proto": "https", host: "test.restronex.local" }),
    };
  }
  if (request === "@clerk/nextjs/server") return clerkMock;
  return originalLoad.call(this, request, parent, isMain);
};

let passed = 0;
function pass(label: string) {
  passed += 1;
  console.log(`  [PASS ${passed}/10] ${label}`);
}

async function main() {
  const dataDir = `/tmp/restronex_phase59_pg_${process.pid}`;
  if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });

  let adminPool: pg.Pool | null = null;
  let appPool: pg.Pool | null = null;
  let appPrisma: PrismaClient | null = null;

  try {
    execFileSync(findPgBin("initdb"), ["-D", dataDir, "-U", "postgres", "-A", "trust", "--encoding=UTF8"], {
      stdio: "pipe",
    });
    execFileSync(
      findPgBin("pg_ctl"),
      ["-D", dataDir, "-l", `${dataDir}/pg.log`, "-o", `-p ${PORT} -h 127.0.0.1 -k ${dataDir}`, "-w", "start"],
      { stdio: "pipe" }
    );
    execFileSync(findPgBin("createdb"), ["-h", "127.0.0.1", "-p", String(PORT), "-U", "postgres", "testdb"], {
      stdio: "pipe",
    });

    const adminUrl = `postgresql://postgres@127.0.0.1:${PORT}/testdb`;
    const appUrl = `postgresql://restronex_app:p59_pw@127.0.0.1:${PORT}/testdb`;
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 4 });
    const schemaSql = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, env: { ...process.env, DATABASE_URL: adminUrl }, maxBuffer: 10 * 1024 * 1024 }
    ).toString("utf8");

    await adminPool.query(`CREATE ROLE restronex_app LOGIN PASSWORD 'p59_pw' NOSUPERUSER NOBYPASSRLS;`);
    await adminPool.query(schemaSql);
    await adminPool.query(fs.readFileSync(MIGRATION_PATH, "utf8"));

    // Paying tenants: wholesale/bulk sales require an active subscription (FRD-SUB-01).
    await adminPool.query(`
      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "featuresJson", "maxOutlets", "maxUsers")
      VALUES ('plan_59_growth', 'Growth', 'growth-59', 199900, 1999000, '["pos","kds","inventory"]', 5, 50);
    `);
    await adminPool.query(`
      INSERT INTO "Tenant" ("id", "clerkOrgId", "name", "slug", "businessType", "email", "phone", "status", "updatedAt")
      VALUES
        ('ten_59_a', 'org_59_a', 'Tenant 59 A', 'ten-59-a', 'Cafe', 'a@59.test', '+919000000001', 'ACTIVE', now()),
        ('ten_59_b', 'org_59_b', 'Tenant 59 B', 'ten-59-b', 'Cafe', 'b@59.test', '+919000000002', 'ACTIVE', now());
      INSERT INTO "Subscription" ("id", "tenantId", "planId", "status", "currentPeriodStart", "currentPeriodEnd")
      VALUES
        ('sub_59_a', 'ten_59_a', 'plan_59_growth', 'ACTIVE', now() - interval '5 days', now() + interval '30 days'),
        ('sub_59_b', 'ten_59_b', 'plan_59_growth', 'ACTIVE', now() - interval '5 days', now() + interval '30 days');
      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "address", "city", "phone", "status", "updatedAt")
      VALUES
        ('out_59_a1', 'ten_59_a', 'Main A1', 'a1', 'Addr', 'BLR', '900001', 'ACTIVE', now()),
        ('out_59_a2', 'ten_59_a', 'Branch A2', 'a2', 'Addr', 'BLR', '900002', 'ACTIVE', now()),
        ('out_59_b1', 'ten_59_b', 'Main B1', 'b1', 'Addr', 'BLR', '900003', 'ACTIVE', now());
      INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "updatedAt")
      VALUES
        ('usr_59_a', 'clk_59_owner_a', 'a@59.test', 'Owner A', 'OWNER', now()),
        ('usr_59_b', 'clk_59_owner_b', 'b@59.test', 'Owner B', 'OWNER', now());
      INSERT INTO "Membership" ("id", "userId", "tenantId", "role", "status", "updatedAt")
      VALUES
        ('mem_59_a', 'usr_59_a', 'ten_59_a', 'OWNER', 'ACTIVE', now()),
        ('mem_59_b', 'usr_59_b', 'ten_59_b', 'OWNER', 'ACTIVE', now());
      INSERT INTO "Supplier" ("id", "tenantId", "name")
      VALUES ('sup_59_a', 'ten_59_a', 'Dairy Co');
      INSERT INTO "InventoryItem" ("id", "tenantId", "outletId", "name", "sku", "unit", "currentStock", "lowStockThreshold", "reorderLevel", "costPerUnitPaise")
      VALUES
        ('inv_59_a1', 'ten_59_a', 'out_59_a1', 'Butter', 'BUT-01', 'KG', 20, 5, 8, 50000),
        ('inv_59_pcs', 'ten_59_a', 'out_59_a1', 'Cup', 'CUP-01', 'PCS', 50, 10, 15, 200),
        ('inv_59_low', 'ten_59_a', 'out_59_a1', 'Sugar', 'SUG-01', 'KG', 7, 3, 10, 4000);
    `);

    process.env.DATABASE_URL = appUrl;
    process.env.JWT_SECRET = "phase59-isolated-jwt-secret-32chars!!";
    appPool = new pg.Pool({ connectionString: appUrl, max: 1 });
    appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });
    (globalThis as any).prisma = appPrisma;

    const invRoute = await import("../src/app/api/inventory/route");
    const trfRoute = await import("../src/app/api/inventory/transfers/route");
    const poRoute = await import("../src/app/api/purchases/route");
    const bulkRoute = await import("../src/app/api/inventory/bulk-sales/route");
    const { convertToBaseUnit, UnitConversionError } = await import("../src/lib/inventory/unit-conversion");

    // 1. Stock IN/OUT + SUPPLIER_RETURN + idempotency + non-negative guard
    let res = await invRoute.PATCH(
      new NextRequest("http://localhost/api/inventory", {
        method: "PATCH",
        body: JSON.stringify({
          itemId: "inv_59_a1",
          action: "SUPPLIER_RETURN",
          quantity: 4,
          idempotencyKey: "k_59_sr_1",
        }),
      })
    );
    assert.equal(res.status, 200);
    // Duplicate idempotent retry
    res = await invRoute.PATCH(
      new NextRequest("http://localhost/api/inventory", {
        method: "PATCH",
        body: JSON.stringify({
          itemId: "inv_59_a1",
          action: "SUPPLIER_RETURN",
          quantity: 4,
          idempotencyKey: "k_59_sr_1",
        }),
      })
    );
    assert.equal(res.status, 200);
    const s1 = await adminPool.query(`SELECT "currentStock" FROM "InventoryItem" WHERE id = 'inv_59_a1'`);
    assert.equal(Number(s1.rows[0].currentStock), 16);
    pass("SUPPLIER_RETURN + idempotency key deduplicates retries");

    // 2. Mobile { id } compatibility + legacy TRANSFER rejection
    res = await invRoute.PATCH(
      new NextRequest("http://localhost/api/inventory", {
        method: "PATCH",
        body: JSON.stringify({ id: "inv_59_a1", action: "RESTOCK", quantity: 4 }),
      })
    );
    assert.equal(res.status, 200);
    const s2 = await adminPool.query(`SELECT "currentStock" FROM "InventoryItem" WHERE id = 'inv_59_a1'`);
    assert.equal(Number(s2.rows[0].currentStock), 20);
    const badTrf = await invRoute.PATCH(
      new NextRequest("http://localhost/api/inventory", {
        method: "PATCH",
        body: JSON.stringify({ itemId: "inv_59_a1", action: "TRANSFER", quantity: 2, targetOutletId: "out_59_a2" }),
      })
    );
    assert.equal(badTrf.status, 400);
    pass("Mobile { id } accepted and legacy net-zero TRANSFER rejected (400)");

    // 3. Strict UnitConversionError for incompatible packaging units
    assert.throws(
      () => convertToBaseUnit(2, "BOX", { unit: "PCS", baseUnit: "PCS" }),
      UnitConversionError
    );
    pass("UnitConversionError thrown for BOX -> PCS without conversionRatio");

    // 4. Full Transfer Lifecycle with partial receiving into destination outlet
    const createTrf = await trfRoute.POST(
      new NextRequest("http://localhost/api/inventory/transfers", {
        method: "POST",
        body: JSON.stringify({
          fromOutletId: "out_59_a1",
          toOutletId: "out_59_a2",
          items: [{ inventoryItemId: "inv_59_a1", quantity: 6, unit: "KG" }],
        }),
      })
    );
    assert.equal(createTrf.status, 200);
    const trfId = (await createTrf.json()).transfer.id;
    assert.equal(
      (await trfRoute.PATCH(
        new NextRequest("http://localhost/api/inventory/transfers", {
          method: "PATCH",
          body: JSON.stringify({ transferId: trfId, action: "DISPATCH" }),
        })
      )).status,
      200
    );
    // Duplicate dispatch -> 409
    assert.equal(
      (await trfRoute.PATCH(
        new NextRequest("http://localhost/api/inventory/transfers", {
          method: "PATCH",
          body: JSON.stringify({ transferId: trfId, action: "DISPATCH" }),
        })
      )).status,
      409
    );
    // Partial receive 2 of 6
    const partRecv = await trfRoute.PATCH(
      new NextRequest("http://localhost/api/inventory/transfers", {
        method: "PATCH",
        body: JSON.stringify({
          transferId: trfId,
          action: "RECEIVE",
          receivedItems: [{ inventoryItemId: "inv_59_a1", receivedQty: 2 }],
        }),
      })
    );
    assert.equal(partRecv.status, 200);
    assert.equal((await partRecv.json()).transfer.status, "PARTIALLY_RECEIVED");
    // Remaining receive 4 of 6 -> RECEIVED
    const fullRecv = await trfRoute.PATCH(
      new NextRequest("http://localhost/api/inventory/transfers", {
        method: "PATCH",
        body: JSON.stringify({ transferId: trfId, action: "RECEIVE" }),
      })
    );
    assert.equal(fullRecv.status, 200);
    assert.equal((await fullRecv.json()).transfer.status, "RECEIVED");
    const srcAfter = await adminPool.query(`SELECT "currentStock" FROM "InventoryItem" WHERE id = 'inv_59_a1'`);
    const dstAfter = await adminPool.query(
      `SELECT "currentStock" FROM "InventoryItem" WHERE "tenantId" = 'ten_59_a' AND "outletId" = 'out_59_a2' AND sku = 'BUT-01'`
    );
    assert.equal(Number(srcAfter.rows[0].currentStock), 14);
    assert.equal(Number(dstAfter.rows[0].currentStock), 6);
    pass("Outlet transfer DISPATCH -> PARTIALLY_RECEIVED -> RECEIVED updates both outlets");

    // 5. Cross-tenant transfer rejected
    clerkState.userId = "clk_59_owner_b";
    clerkState.orgId = "org_59_b";
    const crossTrf = await trfRoute.PATCH(
      new NextRequest("http://localhost/api/inventory/transfers", {
        method: "PATCH",
        body: JSON.stringify({ transferId: trfId, action: "CANCEL" }),
      })
    );
    assert.equal(crossTrf.status, 404);
    clerkState.userId = "clk_59_owner_a";
    clerkState.orgId = "org_59_a";
    pass("Cross-tenant transfer access blocked (404)");

    // 6. Purchase Order pricing compatibility, partial receiving & mobile { purchaseId }
    const poCreate = await poRoute.POST(
      new NextRequest("http://localhost/api/purchases", {
        method: "POST",
        body: JSON.stringify({
          supplierId: "sup_59_a",
          outletId: "out_59_a1",
          totalPaise: 10000,
          items: [{ inventoryItemId: "inv_59_low", name: "Sugar", unit: "KG", quantity: 10, unitPricePaise: 1000, subtotalPaise: 10000 }],
        }),
      })
    );
    assert.equal(poCreate.status, 200);
    const poCreateJson = await poCreate.json();
    const poId = poCreateJson.purchaseOrder?.id || poCreateJson.id;
    assert.ok(poId, `poId missing: ${JSON.stringify(poCreateJson)}`);
    // Partial receive 4
    const poPart = await poRoute.PATCH(
      new NextRequest("http://localhost/api/purchases", {
        method: "PATCH",
        body: JSON.stringify({
          purchaseId: poId,
          action: "RECEIVE_PO",
          receivedItems: [{ inventoryItemId: "inv_59_low", quantity: 4 }],
        }),
      })
    );
    const poPartBody = await poPart.json();
    assert.equal(poPart.status, 200, `poPart failed: ${JSON.stringify(poPartBody)}`);
    const poRow1 = await adminPool.query(`SELECT status FROM "PurchaseOrder" WHERE id = $1`, [poId]);
    assert.equal(poRow1.rows[0].status, "PARTIALLY_RECEIVED");
    // Over-receive 7 (> 6 remaining) -> 400
    const poOver = await poRoute.PATCH(
      new NextRequest("http://localhost/api/purchases", {
        method: "PATCH",
        body: JSON.stringify({
          poId,
          action: "RECEIVE_PO",
          receivedItems: [{ inventoryItemId: "inv_59_low", quantity: 7 }],
        }),
      })
    );
    assert.equal(poOver.status, 400);
    // Receive remaining 6 -> RECEIVED
    const poFull = await poRoute.PATCH(
      new NextRequest("http://localhost/api/purchases", {
        method: "PATCH",
        body: JSON.stringify({ poId, action: "RECEIVE_PO" }),
      })
    );
    const poFullBody = await poFull.json();
    assert.equal(poFull.status, 200, `poFull failed: ${JSON.stringify(poFullBody)}`);
    const poRow2 = await adminPool.query(`SELECT status FROM "PurchaseOrder" WHERE id = $1`, [poId]);
    assert.equal(poRow2.rows[0].status, "RECEIVED");
    pass("PO partial receive -> PARTIALLY_RECEIVED -> RECEIVED & over-receive 400");

    // 7. Reorder level & suggestedReorderQty in GET /api/inventory
    const invGet = await invRoute.GET(new NextRequest("http://localhost/api/inventory?outletId=out_59_a1"));
    assert.equal(invGet.status, 200);
    const invJson = await invGet.json();
    const butter = invJson.items.find((i: any) => i.id === "inv_59_a1");
    assert.equal(butter.effectiveThreshold, 8);
    assert.equal(butter.suggestedReorderQty, 0); // 14 > 8
    pass("GET /api/inventory computes reorderLevel & suggestedReorderQty");

    // 8. Bulk Sale create + cancel + UPDATE_PAYMENT guard (409)
    const bsCreate = await bulkRoute.POST(
      new NextRequest("http://localhost/api/inventory/bulk-sales", {
        method: "POST",
        body: JSON.stringify({
          outletId: "out_59_a1",
          idempotencyKey: "bs_59_1",
          items: [{ inventoryItemId: "inv_59_pcs", quantity: 5, sellingUnit: "PCS", unitPricePaise: 300 }],
        }),
      })
    );
    assert.equal(bsCreate.status, 200);
    const bsId = (await bsCreate.json()).bulkSale.id;
    assert.equal(
      (await bulkRoute.PATCH(
        new NextRequest("http://localhost/api/inventory/bulk-sales", {
          method: "PATCH",
          body: JSON.stringify({ bulkSaleId: bsId, action: "CANCEL", reason: "Test" }),
        })
      )).status,
      200
    );
    const bsPay = await bulkRoute.PATCH(
      new NextRequest("http://localhost/api/inventory/bulk-sales", {
        method: "PATCH",
        body: JSON.stringify({ bulkSaleId: bsId, action: "UPDATE_PAYMENT", paymentStatus: "PAID" }),
      })
    );
    assert.equal(bsPay.status, 409);
    pass("Bulk sale UPDATE_PAYMENT blocked on CANCELLED (409)");

    // 9. StockMovement immutability under restronex_app
    await assert.rejects(
      () => appPrisma!.stockMovement.deleteMany({ where: { tenantId: "ten_59_a" } }),
      /permission denied/i
    );
    pass("StockMovement remains immutable (DELETE denied for restronex_app)");

    // 10. Status bypass on PO PATCH blocked
    const poBypass = await poRoute.PATCH(
      new NextRequest("http://localhost/api/purchases", {
        method: "PATCH",
        body: JSON.stringify({ poId, status: "RECEIVED" }),
      })
    );
    assert.equal(poBypass.status, 400);
    pass("PO status bypass to RECEIVED rejected (400)");

    console.log("PHASE59_INVENTORY_RLS_PASSED", JSON.stringify({ passed, total: 10 }));
  } finally {
    if (appPrisma) await appPrisma.$disconnect().catch(() => {});
    if (appPool) await appPool.end().catch(() => {});
    if (adminPool) await adminPool.end().catch(() => {});
    try {
      execFileSync(findPgBin("pg_ctl"), ["-D", dataDir, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
    } catch {}
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("PHASE59_INVENTORY_RLS_FAILED:", err);
  process.exit(1);
});
