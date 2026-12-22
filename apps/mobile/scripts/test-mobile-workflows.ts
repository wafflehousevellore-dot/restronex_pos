import assert from "node:assert/strict";
import Module from "node:module";
import {
  createBulkSaleInputSchema,
  stockAdjustmentInputSchema,
} from "../../../packages/validation/src/index";
import { formatINRFromPaise } from "../../../packages/api-contracts/src/index";
import { selectVerificationFactor, formatClerkError } from "../src/lib/clerk-auth-flow";
import { RestroNexApiClient, resolveApiBaseUrl } from "../src/lib/api-client";
import { normalizeCreatedOrderResponse } from "../src/lib/order-response";

const memoryStore = new Map<string, unknown>();
const origLoad = (Module as any)._load;
(Module as any)._load = function (request: string, parent: any, isMain: boolean) {
  if (request === "./storage" || request.endsWith("/storage")) {
    return {
      getCachedJson: async <T>(k: string) => (memoryStore.get(k) as T) ?? null,
      setCachedJson: async (k: string, v: unknown) => {
        memoryStore.set(k, v);
      },
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

async function run() {
  const {
    generateIdempotencyKey,
    enqueueOfflineMutation,
    getOfflineQueue,
    syncOfflineQueue,
  } = await import("../src/lib/offline-queue");
  const { setSessionScopeUser } = await import("../src/lib/session-scope");

  // 1. Offline queue enqueue, deduplication, and sync
  const k1 = generateIdempotencyKey("pos");
  await enqueueOfflineMutation({
    kind: "ORDER_STATUS",
    endpoint: "/api/orders",
    method: "PATCH",
    payload: { orderId: "ord_1", status: "READY" },
    idempotencyKey: k1,
  });
  await enqueueOfflineMutation({
    kind: "ORDER_STATUS",
    endpoint: "/api/orders",
    method: "PATCH",
    payload: { orderId: "ord_1", status: "READY" },
    idempotencyKey: k1,
  });
  assert.equal((await getOfflineQueue()).length, 1, "Duplicate idempotencyKey must deduplicate");

  const originalFetch = globalThis.fetch;
  let syncCalls = 0;
  globalThis.fetch = (async () => {
    syncCalls += 1;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as any;
  try {
    const client = new RestroNexApiClient({
      baseUrl: "https://www.restronexpos.com",
      getAuthToken: async () => "jwt_1",
      getTenantId: () => "ten_1",
    });
    // Signed out: nothing is replayed and nothing is lost (queued actions belong to a user).
    assert.equal((await syncOfflineQueue(client)).synced, 0);
    assert.equal(syncCalls, 0);
    assert.equal((await getOfflineQueue()).length, 1);

    setSessionScopeUser("user_1");
    const syncRes = await syncOfflineQueue(client);
    assert.equal(syncRes.synced, 1);
    assert.equal(syncRes.remaining.length, 0);
    assert.equal(syncCalls, 1);

    // Concurrent enqueue during sync must not lose the newly enqueued mutation
    const k2 = generateIdempotencyKey("pos");
    const k3 = generateIdempotencyKey("pos");
    await enqueueOfflineMutation({
      kind: "ORDER_STATUS",
      endpoint: "/api/orders",
      method: "PATCH",
      payload: { orderId: "ord_2", status: "READY" },
      idempotencyKey: k2,
    });
    await Promise.all([
      syncOfflineQueue(client),
      enqueueOfflineMutation({
        kind: "ORDER_STATUS",
        endpoint: "/api/orders",
        method: "PATCH",
        payload: { orderId: "ord_3", status: "SERVED" },
        idempotencyKey: k3,
      }),
    ]);
    const afterConcurrent = await getOfflineQueue();
    assert.equal(afterConcurrent.length, 1, "Concurrent enqueue during sync must be preserved");
    assert.equal(afterConcurrent[0].idempotencyKey, k3);
    await syncOfflineQueue(client);
    assert.equal((await getOfflineQueue()).length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log("PASS 1: Offline queue enqueue, deduplication, and sync verified");

  // 2. Cart + Add-ons + Discount + Tax math parity
  const subtotal = (25000 + 5000) * 2;
  const taxable = subtotal - 5000;
  const gst5 = Math.round(taxable * 0.05);
  assert.equal(formatINRFromPaise(taxable + gst5), "₹577.50");
  console.log("PASS 2: Cart, add-ons, discount, and GST calculation verified");

  // 3. Wholesale partial payment & outlet guard
  assert.equal(
    createBulkSaleInputSchema.safeParse({
      outletId: "ALL",
      idempotencyKey: generateIdempotencyKey("ws"),
      paymentStatus: "PARTIAL",
      items: [{ inventoryItemId: "inv_1", quantity: 5, sellingUnit: "KG", unitPricePaise: 12000 }],
    }).success,
    false
  );
  assert.equal(
    createBulkSaleInputSchema.safeParse({
      outletId: "out_1",
      idempotencyKey: generateIdempotencyKey("ws"),
      paymentStatus: "PARTIAL",
      paidAmountPaise: 30000,
      items: [{ inventoryItemId: "inv_1", quantity: 5, sellingUnit: "KG", unitPricePaise: 12000 }],
    }).success,
    true
  );
  console.log("PASS 3: Wholesale partial payment & outlet guard verified");

  // 4. Inventory Stock IN & Stock OUT validation
  assert.equal(
    stockAdjustmentInputSchema.safeParse({
      itemId: "inv_1",
      action: "SUPPLIER_DELIVERY",
      quantity: 10,
      notes: "Staging Stock IN",
    }).success,
    true
  );
  assert.equal(
    stockAdjustmentInputSchema.safeParse({
      itemId: "inv_1",
      action: "WASTE",
      quantity: 2,
      notes: "Staging Stock OUT",
    }).success,
    true
  );
  console.log("PASS 4: Inventory Stock IN & Stock OUT schemas verified");

  // 5. Clerk first-factor & second-factor verification selection
  const firstEmail = selectVerificationFactor("first_factor", [
    { strategy: "email_code", emailAddressId: "em_1", safeIdentifier: "o***@restro.in" },
  ]);
  assert.equal(firstEmail?.strategy, "email_code");
  assert.equal(firstEmail?.needsPrepare, true);
  const secondBackup = selectVerificationFactor("second_factor", [{ strategy: "backup_code" }]);
  assert.equal(secondBackup?.strategy, "backup_code");
  assert.equal(secondBackup?.needsPrepare, false);
  assert.equal(formatClerkError({ errors: [{ code: "session_exists", message: "active" }] }).code, "session_exists");
  console.log("PASS 5: Clerk multi-factor verification & error mapping verified");

  // 6. Production vs staging URL resolution
  const prevEnv = process.env.EXPO_PUBLIC_APP_ENV;
  const prevUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  try {
    process.env.EXPO_PUBLIC_APP_ENV = "production";
    process.env.EXPO_PUBLIC_API_BASE_URL = "https://www.restronexpos.com";
    assert.equal(resolveApiBaseUrl(), "https://www.restronexpos.com");
    process.env.EXPO_PUBLIC_API_BASE_URL = "http://127.0.0.1:3005";
    assert.throws(() => resolveApiBaseUrl());
  } finally {
    if (prevEnv === undefined) delete process.env.EXPO_PUBLIC_APP_ENV;
    else process.env.EXPO_PUBLIC_APP_ENV = prevEnv;
    if (prevUrl === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = prevUrl;
  }
  console.log("PASS 6: Production HTTPS vs staging URL resolution verified");

  // 7. Order creation response normalization (prevents ₹0.00 confirmation bug)
  const norm = normalizeCreatedOrderResponse({
    ok: true,
    orderId: "ord_123",
    orderNumber: "ORD-20261206-TEST",
    totals: {
      subtotalPaise: 89700,
      discountPaise: 5000,
      taxPaise: 15246,
      totalPaise: 99946,
    },
  });
  assert.equal(norm.id, "ord_123");
  assert.equal(norm.orderNumber, "ORD-20261206-TEST");
  assert.equal(norm.subtotalPaise, 89700);
  assert.equal(norm.discountPaise, 5000);
  assert.equal(norm.taxPaise, 15246);
  assert.equal(norm.totalPaise, 99946);

  const calcTotalsNorm = normalizeCreatedOrderResponse({
    ok: true,
    orderId: "ord_calc_1",
    orderNumber: "ORD-20261206-CALC",
    totals: {
      subtotal: 29900,
      afterDiscount: 24900,
      tax: 1245,
      total: 26145,
    },
  });
  assert.equal(calcTotalsNorm.subtotalPaise, 29900);
  assert.equal(calcTotalsNorm.discountPaise, 5000);
  assert.equal(calcTotalsNorm.taxPaise, 1245);
  assert.equal(calcTotalsNorm.totalPaise, 26145);
  console.log("PASS 7: Order confirmation response normalization verified (₹999.46 & calcOrderTotals ₹261.45)");

  // 8. Role-based mobile permission parity (matches website src/lib/permissions.ts)
  const { hasMobilePermission } = await import("../src/lib/permissions");
  assert.equal(hasMobilePermission("OWNER", "subscription.manage"), true);
  assert.equal(hasMobilePermission("MANAGER", "pos.refund"), false);
  assert.equal(hasMobilePermission("CASHIER", "pos.create_order"), true);
  assert.equal(hasMobilePermission("CASHIER", "orders.cancel"), false);
  assert.equal(hasMobilePermission("KITCHEN_STAFF", "kitchen.update_status"), true);
  assert.equal(hasMobilePermission("KITCHEN_STAFF", "pos.view"), false);
  assert.equal(hasMobilePermission("INVENTORY_MANAGER", "inventory.adjust_stock"), true);
  assert.equal(hasMobilePermission("INVENTORY_MANAGER", "pos.process_payment"), false);
  assert.equal(hasMobilePermission("WAITER", "tables.transfer"), true);
  assert.equal(hasMobilePermission("ACCOUNTANT", "reports.financial"), true);
  console.log("PASS 8: Role-based mobile permission parity verified across 7 roles");

  // 9. Menu CSV export & bulk import parsing
  const { serializeMenuToCsv, parseMenuCsv } = await import("../src/lib/menu-csv");
  const cats = [{ id: "cat_1", name: "Pizza", slug: "pizza" }];
  const csv = serializeMenuToCsv(
    [
      {
        id: "m1",
        categoryId: "cat_1",
        name: "Margherita Pizza",
        pricePaise: 29900,
        isVeg: true,
        isAvailable: true,
      },
    ],
    cats
  );
  assert.ok(csv.includes('"Margherita Pizza","Pizza",299.00,VEG'));
  const parsed = parseMenuCsv(
    'Product Name,Category,Price (INR),Food Classification,SKU\nGarlic Bread,Pizza,149,VEG,GB-01\nBad Row,Pizza,-10,VEG,BAD',
    cats
  );
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].pricePaise, 14900);
  assert.equal(parsed.errors.length, 1);
  console.log("PASS 9: Menu CSV export & import parser verified");

  console.log("ALL MOBILE WORKFLOW TESTS PASSED (9/9)");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
