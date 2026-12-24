/**
 * Phase 59F — Targeted Inventory Remediation & PG17 Concurrency Tests (Ephemeral PG17).
 *
 * Tests all four Phase 59E High/Medium remediations:
 *   Fix 1: Transfer source outlet selection ("ALL" vs specific outlet) & API validation
 *   Fix 2: Reorder-level & lowStockThreshold validation (0 preserved, negative/invalid rejected)
 *   Fix 3: Partial purchase order receiving & over-receive prevention
 *   Fix 4: Concurrent RECEIVE into nonexistent destination SKU under advisory lock (no duplicate InventoryItem)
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

const PORT = 55480;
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

const clerkState = { userId: "clk_59f_owner_a" as string | null, orgId: "org_59f_a" as string | null };
const clerkMock = {
  auth: async () => ({ userId: clerkState.userId, orgId: clerkState.orgId, sessionId: "sess_59f" }),
  currentUser: async () => null,
  verifyToken: async () => null,
  clerkClient: async () => ({
    organizations: { getOrganization: async () => ({ name: "Org 59F A", slug: "org-59f-a" }) },
  }),
};
(globalThis as any).__mockClerk59f = clerkMock;

registerHooks({
  resolve(s, c, n) {
    if (s === "@clerk/nextjs/server") return { url: "mock://clerk-59f", shortCircuit: true };
    return n(s, c);
  },
  load(u, c, n) {
    if (u === "mock://clerk-59f") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const m = globalThis.__mockClerk59f;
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
const TOTAL_CHECKS = 11;
function pass(label: string) {
  passed += 1;
  console.log(`  [PASS ${passed}/${TOTAL_CHECKS}] ${label}`);
}

async function main() {
  const dataDir = `/tmp/restronex_phase59f_pg_${process.pid}`;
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
    const appUrl = `postgresql://restronex_app:p59f_pw@127.0.0.1:${PORT}/testdb`;
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 4 });

    const schemaSql = execFileSync(
      path.join(ROOT_DIR, "node_modules/.bin/prisma"),
      ["migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
      { cwd: ROOT_DIR, env: { ...process.env, DATABASE_URL: adminUrl }, maxBuffer: 10 * 1024 * 1024 }
    ).toString("utf8");

    await adminPool.query(`CREATE ROLE restronex_app LOGIN PASSWORD 'p59f_pw' NOSUPERUSER NOBYPASSRLS;`);
    await adminPool.query(schemaSql);
    await adminPool.query(fs.readFileSync(MIGRATION_PATH, "utf8"));

    await adminPool.query(`
      INSERT INTO "Tenant" ("id", "clerkOrgId", "name", "slug", "businessType", "email", "phone", "status", "updatedAt")
      VALUES
        ('ten_59f_a', 'org_59f_a', 'Tenant 59F A', 'ten-59f-a', 'Cafe', 'a@59f.test', '+919000000101', 'ACTIVE', now()),
        ('ten_59f_b', 'org_59f_b', 'Tenant 59F B', 'ten-59f-b', 'Cafe', 'b@59f.test', '+919000000102', 'ACTIVE', now());
      INSERT INTO "SubscriptionPlan" ("id", "name", "slug", "priceMonthlyPaise", "priceAnnualPaise", "maxOutlets", "maxUsers", "featuresJson")
      VALUES ('plan_59f', 'Growth', 'growth', 19900, 199000, 9, 50, '[]');
      INSERT INTO "Subscription" ("id","tenantId","planId","status","billingCycle","currentPeriodStart","currentPeriodEnd","updatedAt") VALUES
        ('sub_fix_a','ten_59f_a','plan_59f','ACTIVE','MONTHLY',(NOW() AT TIME ZONE 'UTC') - interval '5 days',(NOW() AT TIME ZONE 'UTC') + interval '25 days',(NOW() AT TIME ZONE 'UTC')),
        ('sub_fix_b','ten_59f_b','plan_59f','ACTIVE','MONTHLY',(NOW() AT TIME ZONE 'UTC') - interval '5 days',(NOW() AT TIME ZONE 'UTC') + interval '25 days',(NOW() AT TIME ZONE 'UTC'));
      INSERT INTO "Outlet" ("id", "tenantId", "name", "slug", "address", "city", "phone", "status", "updatedAt")
      VALUES
        ('out_59f_a1', 'ten_59f_a', 'Main A1', 'a1', 'Addr', 'BLR', '900101', 'ACTIVE', now()),
        ('out_59f_a2', 'ten_59f_a', 'Branch A2', 'a2', 'Addr', 'BLR', '900102', 'ACTIVE', now()),
        ('out_59f_a3', 'ten_59f_a', 'Dest A3', 'a3', 'Addr', 'BLR', '900103', 'ACTIVE', now()),
        ('out_59f_b1', 'ten_59f_b', 'Main B1', 'b1', 'Addr', 'BLR', '900104', 'ACTIVE', now());
      INSERT INTO "User" ("id", "clerkId", "email", "name", "role", "updatedAt")
      VALUES
        ('usr_59f_a', 'clk_59f_owner_a', 'a@59f.test', 'Owner A', 'OWNER', now()),
        ('usr_59f_b', 'clk_59f_owner_b', 'b@59f.test', 'Owner B', 'OWNER', now());
      INSERT INTO "Membership" ("id", "userId", "tenantId", "role", "status", "updatedAt")
      VALUES
        ('mem_59f_a', 'usr_59f_a', 'ten_59f_a', 'OWNER', 'ACTIVE', now()),
        ('mem_59f_b', 'usr_59f_b', 'ten_59f_b', 'OWNER', 'ACTIVE', now());
      INSERT INTO "Supplier" ("id", "tenantId", "name")
      VALUES ('sup_59f_a', 'ten_59f_a', 'Fresh Farms');
      INSERT INTO "InventoryItem" ("id", "tenantId", "outletId", "name", "sku", "unit", "currentStock", "lowStockThreshold", "reorderLevel", "costPerUnitPaise")
      VALUES
        ('inv_59f_a1', 'ten_59f_a', 'out_59f_a1', 'Paneer', 'SKU-CONC-59F', 'KG', 50, 5, 10, 30000),
        ('inv_59f_a2', 'ten_59f_a', 'out_59f_a2', 'Paneer', 'SKU-CONC-59F', 'KG', 40, 5, 10, 30000);
    `);

    process.env.DATABASE_URL = appUrl;
    process.env.JWT_SECRET = "phase59f-isolated-jwt-secret-32chars!!";
    // Use max: 4 so concurrent Promise.all transactions run genuinely in parallel on PostgreSQL
    appPool = new pg.Pool({ connectionString: appUrl, max: 4 });
    appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });
    (globalThis as any).prisma = appPrisma;

    const invRoute = await import("../src/app/api/inventory/route");
    const trfRoute = await import("../src/app/api/inventory/transfers/route");
    const poRoute = await import("../src/app/api/purchases/route");

    // -----------------------------------------------------------------------
    // FIX 1: Transfer source outlet validation ("ALL" vs specific outlet)
    // -----------------------------------------------------------------------
    const badAllRes = await trfRoute.POST(
      new NextRequest("http://localhost/api/inventory/transfers", {
        method: "POST",
        body: JSON.stringify({
          fromOutletId: "ALL",
          toOutletId: "out_59f_a3",
          items: [{ inventoryItemId: "inv_59f_a1", quantity: 2, unit: "KG" }],
        }),
      })
    );
    assert.ok([400, 403].includes(badAllRes.status));
    pass("Fix 1: POST /api/inventory/transfers rejects 'ALL' as fromOutletId (400/403)");

    const sameOutletRes = await trfRoute.POST(
      new NextRequest("http://localhost/api/inventory/transfers", {
        method: "POST",
        body: JSON.stringify({
          fromOutletId: "out_59f_a1",
          toOutletId: "out_59f_a1",
          items: [{ inventoryItemId: "inv_59f_a1", quantity: 2, unit: "KG" }],
        }),
      })
    );
    assert.equal(sameOutletRes.status, 400);
    pass("Fix 1: POST /api/inventory/transfers rejects identical source and destination outlets (400)");

    // Verify source file contract in StockTransferModal & InventoryClient
    const modalSrc = fs.readFileSync(path.join(ROOT_DIR, "src/components/app/inventory/StockTransferModal.tsx"), "utf8");
    const clientSrc = fs.readFileSync(path.join(ROOT_DIR, "src/components/app/inventory/InventoryClient.tsx"), "utf8");
    assert.ok(modalSrc.includes('currentOutletId && currentOutletId !== "ALL" ? currentOutletId : ""'));
    assert.ok(modalSrc.includes("fromOutletId: sourceOutletId"));
    assert.ok(clientSrc.includes('payload.fromOutletId'));
    assert.ok(clientSrc.includes('fromOutletId === "ALL"'));
    pass("Fix 1: StockTransferModal & InventoryClient enforce explicit source outlet when currentOutlet is ALL");

    // -----------------------------------------------------------------------
    // FIX 2: Reorder-level & lowStockThreshold validation
    // -----------------------------------------------------------------------
    // 2a. Preserve numeric 0 for reorderLevel
    let res = await invRoute.PATCH(
      new NextRequest("http://localhost/api/inventory", {
        method: "PATCH",
        body: JSON.stringify({ itemId: "inv_59f_a1", action: "UPDATE", reorderLevel: 0 }),
      })
    );
    assert.equal(res.status, 200);
    let row = await adminPool.query(`SELECT "reorderLevel" FROM "InventoryItem" WHERE id = 'inv_59f_a1'`);
    assert.strictEqual(Number(row.rows[0].reorderLevel), 0);
    assert.notStrictEqual(row.rows[0].reorderLevel, null);
    pass("Fix 2: PATCH /api/inventory preserves reorderLevel = 0 (not converted to null)");

    // 2b. Positive reorderLevel
    res = await invRoute.PATCH(
      new NextRequest("http://localhost/api/inventory", {
        method: "PATCH",
        body: JSON.stringify({ itemId: "inv_59f_a1", action: "UPDATE", reorderLevel: 12 }),
      })
    );
    assert.equal(res.status, 200);
    row = await adminPool.query(`SELECT "reorderLevel" FROM "InventoryItem" WHERE id = 'inv_59f_a1'`);
    assert.strictEqual(Number(row.rows[0].reorderLevel), 12);

    // 2c. Clear reorderLevel with null and ""
    res = await invRoute.PATCH(
      new NextRequest("http://localhost/api/inventory", {
        method: "PATCH",
        body: JSON.stringify({ itemId: "inv_59f_a1", action: "UPDATE", reorderLevel: null }),
      })
    );
    assert.equal(res.status, 200);
    row = await adminPool.query(`SELECT "reorderLevel" FROM "InventoryItem" WHERE id = 'inv_59f_a1'`);
    assert.strictEqual(row.rows[0].reorderLevel, null);

    res = await invRoute.PATCH(
      new NextRequest("http://localhost/api/inventory", {
        method: "PATCH",
        body: JSON.stringify({ itemId: "inv_59f_a1", action: "UPDATE", reorderLevel: 5 }),
      })
    );
    assert.equal(res.status, 200);
    res = await invRoute.PATCH(
      new NextRequest("http://localhost/api/inventory", {
        method: "PATCH",
        body: JSON.stringify({ itemId: "inv_59f_a1", action: "UPDATE", reorderLevel: "" }),
      })
    );
    assert.equal(res.status, 200);
    row = await adminPool.query(`SELECT "reorderLevel" FROM "InventoryItem" WHERE id = 'inv_59f_a1'`);
    assert.strictEqual(row.rows[0].reorderLevel, null);
    pass("Fix 2: PATCH /api/inventory handles positive reorderLevel and clears with null / empty string");

    // 2d. Reject negative and non-finite reorderLevel + invalid lowStockThreshold
    for (const badReorder of [-1, -0.5, "abc", "Infinity"]) {
      const badRes = await invRoute.PATCH(
        new NextRequest("http://localhost/api/inventory", {
          method: "PATCH",
          body: JSON.stringify({ itemId: "inv_59f_a1", action: "UPDATE", reorderLevel: badReorder }),
        })
      );
      assert.equal(badRes.status, 400, `Expected 400 for reorderLevel=${String(badReorder)}`);
    }
    for (const badLow of [null, "", -2, "NaN"]) {
      const badRes = await invRoute.PATCH(
        new NextRequest("http://localhost/api/inventory", {
          method: "PATCH",
          body: JSON.stringify({ itemId: "inv_59f_a1", action: "UPDATE", lowStockThreshold: badLow }),
        })
      );
      assert.equal(badRes.status, 400, `Expected 400 for lowStockThreshold=${String(badLow)}`);
    }
    pass("Fix 2: PATCH /api/inventory rejects negative & non-finite reorderLevel and invalid lowStockThreshold (400)");

    // -----------------------------------------------------------------------
    // FIX 3: Partial Purchase Order receiving & remaining-qty validation
    // -----------------------------------------------------------------------
    const createPoRes = await poRoute.POST(
      new NextRequest("http://localhost/api/purchases", {
        method: "POST",
        body: JSON.stringify({
          outletId: "out_59f_a1",
          supplierId: "sup_59f_a",
          totalPaise: 300000,
          items: [{ inventoryItemId: "inv_59f_a1", name: "Paneer", unit: "KG", quantity: 10, unitPricePaise: 30000, subtotalPaise: 300000 }],
        }),
      })
    );
    assert.equal(createPoRes.status, 200);
    const poJson = await createPoRes.json();
    const poId = poJson.purchaseOrder?.id || poJson.id;
    assert.ok(poId, "poId should exist");
    const poInitRow = await adminPool.query(
      `SELECT p.status, i."receivedQty" FROM "PurchaseOrder" p JOIN "PurchaseOrderItem" i ON i."purchaseOrderId" = p.id WHERE p.id = $1`,
      [poId]
    );
    assert.equal(poInitRow.rows[0].status, "SUBMITTED");
    assert.equal(Number(poInitRow.rows[0].receivedQty), 0);

    // Partial receive 4 of 10
    const partPoRes = await poRoute.PATCH(
      new NextRequest("http://localhost/api/purchases", {
        method: "PATCH",
        body: JSON.stringify({
          poId,
          action: "RECEIVE_PO",
          receivedItems: [{ inventoryItemId: "inv_59f_a1", quantity: 4 }],
        }),
      })
    );
    assert.equal(partPoRes.status, 200);
    const poPartRow = await adminPool.query(
      `SELECT p.status, i."receivedQty" FROM "PurchaseOrder" p JOIN "PurchaseOrderItem" i ON i."purchaseOrderId" = p.id WHERE p.id = $1`,
      [poId]
    );
    assert.equal(poPartRow.rows[0].status, "PARTIALLY_RECEIVED");
    assert.equal(Number(poPartRow.rows[0].receivedQty), 4);
    pass("Fix 3: PO partial receive (4/10) transitions to PARTIALLY_RECEIVED with receivedQty=4");

    // Over-receive 7 (remaining is 6) -> 400
    const overPoRes = await poRoute.PATCH(
      new NextRequest("http://localhost/api/purchases", {
        method: "PATCH",
        body: JSON.stringify({
          poId,
          action: "RECEIVE_PO",
          receivedItems: [{ inventoryItemId: "inv_59f_a1", quantity: 7 }],
        }),
      })
    );
    assert.equal(overPoRes.status, 400);

    // Complete remaining 6 -> RECEIVED
    const fullPoRes = await poRoute.PATCH(
      new NextRequest("http://localhost/api/purchases", {
        method: "PATCH",
        body: JSON.stringify({
          poId,
          action: "RECEIVE_PO",
          receivedItems: [{ inventoryItemId: "inv_59f_a1", quantity: 6 }],
        }),
      })
    );
    assert.equal(fullPoRes.status, 200);
    const poFullRow = await adminPool.query(
      `SELECT p.status, i."receivedQty" FROM "PurchaseOrder" p JOIN "PurchaseOrderItem" i ON i."purchaseOrderId" = p.id WHERE p.id = $1`,
      [poId]
    );
    assert.equal(poFullRow.rows[0].status, "RECEIVED");
    assert.equal(Number(poFullRow.rows[0].receivedQty), 10);
    pass("Fix 3: PO over-receive rejected (400) and remaining 6/10 completes to RECEIVED");

    // Verify PurchaseOrderManager UI prefill/remaining guards
    const poUiSrc = fs.readFileSync(path.join(ROOT_DIR, "src/components/app/inventory/PurchaseOrderManager.tsx"), "utf8");
    assert.ok(poUiSrc.includes("Math.max(0, Number(item.quantity || 0) - Number(item.receivedQty || 0))"));
    assert.ok(poUiSrc.includes("only ${remaining} remaining"));
    pass("Fix 3: PurchaseOrderManager defaults to remaining quantity and blocks over-receive in UI");

    // -----------------------------------------------------------------------
    // FIX 4: Concurrent RECEIVE into nonexistent destination SKU under advisory lock
    // -----------------------------------------------------------------------
    // Create two transfers targeting out_59f_a3 (which currently has NO InventoryItem for SKU-CONC-59F)
    const t1Res = await trfRoute.POST(
      new NextRequest("http://localhost/api/inventory/transfers", {
        method: "POST",
        body: JSON.stringify({
          fromOutletId: "out_59f_a1",
          toOutletId: "out_59f_a3",
          items: [{ inventoryItemId: "inv_59f_a1", quantity: 3, unit: "KG" }],
        }),
      })
    );
    assert.equal(t1Res.status, 200);
    const t1Id = (await t1Res.json()).transfer.id;

    const t2Res = await trfRoute.POST(
      new NextRequest("http://localhost/api/inventory/transfers", {
        method: "POST",
        body: JSON.stringify({
          fromOutletId: "out_59f_a2",
          toOutletId: "out_59f_a3",
          items: [{ inventoryItemId: "inv_59f_a2", quantity: 5, unit: "KG" }],
        }),
      })
    );
    assert.equal(t2Res.status, 200);
    const t2Id = (await t2Res.json()).transfer.id;

    // Dispatch both transfers
    assert.equal(
      (
        await trfRoute.PATCH(
          new NextRequest("http://localhost/api/inventory/transfers", {
            method: "PATCH",
            body: JSON.stringify({ transferId: t1Id, action: "DISPATCH" }),
          })
        )
      ).status,
      200
    );
    assert.equal(
      (
        await trfRoute.PATCH(
          new NextRequest("http://localhost/api/inventory/transfers", {
            method: "PATCH",
            body: JSON.stringify({ transferId: t2Id, action: "DISPATCH" }),
          })
        )
      ).status,
      200
    );

    // Execute both RECEIVE calls concurrently in parallel via Promise.all
    const [r1, r2] = await Promise.all([
      trfRoute.PATCH(
        new NextRequest("http://localhost/api/inventory/transfers", {
          method: "PATCH",
          body: JSON.stringify({ transferId: t1Id, action: "RECEIVE" }),
        })
      ),
      trfRoute.PATCH(
        new NextRequest("http://localhost/api/inventory/transfers", {
          method: "PATCH",
          body: JSON.stringify({ transferId: t2Id, action: "RECEIVE" }),
        })
      ),
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);

    const destRows = await adminPool.query(
      `SELECT id, "currentStock" FROM "InventoryItem" WHERE "tenantId" = 'ten_59f_a' AND "outletId" = 'out_59f_a3' AND sku = 'SKU-CONC-59F'`
    );
    assert.equal(destRows.rows.length, 1, "Expected exactly 1 destination InventoryItem (no duplicate created)");
    assert.equal(Number(destRows.rows[0].currentStock), 8, "Expected destination stock = 3 + 5 = 8");
    pass("Fix 4: Concurrent RECEIVE into nonexistent destination SKU creates 1 item with exact stock (3 + 5 = 8)");

    // Cross-tenant isolation check on transfers
    clerkState.userId = "clk_59f_owner_b";
    clerkState.orgId = "org_59f_b";
    const crossRes = await trfRoute.PATCH(
      new NextRequest("http://localhost/api/inventory/transfers", {
        method: "PATCH",
        body: JSON.stringify({ transferId: t1Id, action: "RECEIVE" }),
      })
    );
    assert.equal(crossRes.status, 404);
    pass("Fix 4: Cross-tenant RECEIVE blocked by RLS (404)");

    console.log("\nPHASE59F_REMEDIATION_RLS_PASSED", JSON.stringify({ passed, total: TOTAL_CHECKS }));
  } finally {
    if (appPrisma) await appPrisma.$disconnect().catch(() => {});
    if (appPool) await appPool.end().catch(() => {});
    if (adminPool) await adminPool.end().catch(() => {});
    try {
      execFileSync(findPgBin("pg_ctl"), ["-D", dataDir, "-m", "immediate", "stop"], { stdio: "pipe" });
    } catch {
      // ignore if not started
    }
    if (fs.existsSync(dataDir)) fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("PHASE59F_REMEDIATION_RLS_FAILED:", err);
  process.exit(1);
});
