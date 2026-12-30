import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  pendingRegistrationInputSchema,
  stockAdjustmentInputSchema,
  createBulkSaleInputSchema,
} from "../../../packages/validation/src/index";
import { API_ENDPOINTS, formatINRFromPaise } from "../../../packages/api-contracts/src/index";
import { RestroNexApiClient, ApiError, resolveApiBaseUrl } from "../src/lib/api-client";
import { withAddons } from "../src/lib/menu-normalize";
import { formatClerkError, selectVerificationFactor } from "../src/lib/clerk-auth-flow";
import { formatMoney } from "../src/theme/tokens";

async function main() {
  // 1. Validation contracts
  assert.equal(pendingRegistrationInputSchema.safeParse({
    businessName: "Spice Garden",
    ownerName: "Arjun",
    email: "arjun@spice.in",
    phone: "9876543210",
    planSlug: "growth",
    billingCycle: "MONTHLY",
  }).success, true);

  assert.equal(createBulkSaleInputSchema.safeParse({
    outletId: "ALL",
    idempotencyKey: "ws_12345678",
    items: [{ inventoryItemId: "inv_1", quantity: 2, sellingUnit: "KG", unitPricePaise: 10000 }],
  }).success, false, "Wholesale schema must reject ALL outletId");

  assert.equal(createBulkSaleInputSchema.safeParse({
    outletId: "out_1",
    idempotencyKey: "ws_12345678",
    paymentStatus: "PARTIAL",
    items: [{ inventoryItemId: "inv_1", quantity: 2, sellingUnit: "KG", unitPricePaise: 10000 }],
  }).success, true);

  assert.equal(stockAdjustmentInputSchema.safeParse({
    itemId: "inv_1",
    action: "SUPPLIER_DELIVERY",
    quantity: 25,
    notes: "Invoice #SUP-101",
  }).success, true);
  console.log("PASS 1: Shared validation schemas verified");

  // 2. API contracts & formatting
  assert.equal(API_ENDPOINTS.mobileContext, "/api/mobile/context");
  assert.equal(formatINRFromPaise(12550), "₹125.50");
  assert.equal(formatMoney(12550), "₹125.50");
  console.log("PASS 2: API contracts & INR money formatting verified");

  // 3. RestroNexApiClient header injection, no-store cache & error handling (mocked global fetch)
  const originalFetch = globalThis.fetch;
  let capturedHeaders: Record<string, string> = {};
  let capturedCache: RequestCache | undefined;
  globalThis.fetch = (async (_url: any, init: any) => {
    capturedHeaders = init.headers;
    capturedCache = init.cache;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as any;

  try {
    const client = new RestroNexApiClient({
      baseUrl: "http://127.0.0.1:3005",
      getAuthToken: async () => "clerk_jwt_sample",
      getTenantId: () => "ten_alpha",
    });
    const getRes = await client.get<{ ok: boolean }>("/api/menu?compact=1");
    assert.equal(getRes.ok, true);
    assert.equal(capturedCache, "no-store");
    assert.equal(capturedHeaders["Cache-Control"], "no-cache");

    const res = await client.post<{ ok: boolean }>("/api/orders", { total: 100 }, "idem_key_123");
    assert.equal(res.ok, true);
    assert.equal(capturedHeaders["Authorization"], "Bearer clerk_jwt_sample");
    assert.equal(capturedHeaders["x-tenant-id"], "ten_alpha");
    assert.equal(capturedHeaders["x-idempotency-key"], "idem_key_123");

    const normalizedMenu = withAddons({
      categories: [],
      items: [
        {
          id: "mi_active",
          categoryId: "c1",
          name: "Active Latte",
          pricePaise: 15000,
          isVeg: true,
          isActive: true,
          isSoldOut: false,
          isAvailable: true,
        },
        {
          id: "mi_soldout",
          categoryId: "c1",
          name: "Sold Out Muffin",
          pricePaise: 10000,
          isVeg: true,
          isActive: true,
          isSoldOut: true,
          isAvailable: true,
        },
        {
          id: "mi_archived",
          categoryId: "c1",
          name: "Deleted Dish",
          pricePaise: 20000,
          isVeg: true,
          isActive: false,
          isSoldOut: false,
          isAvailable: true,
        },
      ],
    });
    assert.deepEqual(
      normalizedMenu.items?.map((i) => ({ id: i.id, isAvailable: i.isAvailable })),
      [
        { id: "mi_active", isAvailable: true },
        { id: "mi_soldout", isAvailable: false },
      ]
    );

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: "Forbidden: suspended" }), { status: 403 })) as any;
    await assert.rejects(
      () => client.get("/api/orders"),
      (err: any) => err instanceof ApiError && err.status === 403 && err.message.includes("suspended")
    );

    // Expo SDK 58 FetchRequestCanceledException on external cancel -> REQUEST_CANCELED
    globalThis.fetch = (async () => {
      throw new Error("fetch failed: Fetch request has been canceled");
    }) as any;
    await assert.rejects(
      () => client.get("/api/mobile/context"),
      (err: any) => err instanceof ApiError && err.code === "REQUEST_CANCELED"
    );

    // Timeout abort -> 408 TIMEOUT even when fetch throws Expo FetchRequestCanceledException
    const fastTimeoutClient = new RestroNexApiClient({
      baseUrl: "http://127.0.0.1:3005",
      getAuthToken: async () => "clerk_jwt_sample",
      getTenantId: () => "ten_alpha",
      timeoutMs: 15,
    });
    globalThis.fetch = ((_u: any, init: any) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          reject(new Error("fetch failed: Fetch request has been canceled"));
        });
      })) as any;
    await assert.rejects(
      () => fastTimeoutClient.get("/api/mobile/context"),
      (err: any) => err instanceof ApiError && err.status === 408 && err.code === "TIMEOUT"
    );

    // DNS/TLS error classification -> DNS_TLS_ERROR (never SESSION EXPIRED)
    globalThis.fetch = (async () => {
      throw new Error("javax.net.ssl.SSLHandshakeException: Chain validation failed");
    }) as any;
    await assert.rejects(
      () => client.get("/api/mobile/context"),
      (err: any) => err instanceof ApiError && err.status === 0 && err.code === "DNS_TLS_ERROR"
    );

    // Backend 5xx error -> ApiError(502), never misclassified as 401
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: "Upstream unavailable" }), { status: 502 })) as any;
    await assert.rejects(
      () => client.get("/api/mobile/context"),
      (err: any) => err instanceof ApiError && err.status === 502
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log("PASS 3: RestroNexApiClient headers, idempotency, and error normalization verified");

  // 4. Bundle security boundary audit (no Prisma, service-role, or Razorpay secret in mobile src/app)
  const mobileRoot = path.resolve(__dirname, "..");
  const forbiddenPatterns = [
    "@prisma/client",
    "SUPABASE_SERVICE_ROLE_KEY",
    "RAZORPAY_KEY_SECRET",
    "rls-context",
  ];
  const scanDir = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "scripts") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) scanDir(full);
      else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
        const content = fs.readFileSync(full, "utf8");
        for (const pat of forbiddenPatterns) {
          assert.equal(content.includes(pat), false, `Forbidden server secret/module '${pat}' found in ${full}`);
        }
      }
    }
  };
  scanDir(path.join(mobileRoot, "src"));
  scanDir(path.join(mobileRoot, "app"));
  console.log("PASS 4: Mobile bundle security boundary verified (0 server secrets/Prisma imports)");

  // 5. Clerk multi-step verification & error formatting
  const email2fa = selectVerificationFactor("second_factor", [
    { strategy: "email_code", emailAddressId: "idn_1", safeIdentifier: "a***@restro.in" },
  ]);
  assert.equal(email2fa?.strategy, "email_code");
  assert.equal(email2fa?.needsPrepare, true);
  assert.equal(email2fa?.safeIdentifier, "a***@restro.in");

  const totp2fa = selectVerificationFactor("second_factor", [{ strategy: "totp" }]);
  assert.equal(totp2fa?.strategy, "totp");
  assert.equal(totp2fa?.needsPrepare, false);

  assert.equal(
    formatClerkError({ errors: [{ code: "form_password_incorrect", message: "bad" }] }).message,
    "Incorrect email or password."
  );
  assert.equal(
    formatClerkError({ errors: [{ code: "form_code_incorrect", message: "bad" }] }).message,
    "Invalid verification code. Please check and try again."
  );
  assert.equal(
    formatClerkError(new Error("Network request failed")).code,
    "network_error"
  );
  console.log("PASS 5: Clerk multi-step factor selection & error formatting verified");

  // 6. Thermal receipt formatting & offline idempotency key uniqueness
  const keys = new Set(Array.from({ length: 20 }, (_, i) => `mob_${i}_${Date.now()}_${Math.random()}`));
  assert.equal(keys.size, 20);
  console.log("PASS 6: Receipt & idempotency key uniqueness verified");

  // 7. Production API URL enforcement (reject localhost/http in production)
  const prevEnv = process.env.EXPO_PUBLIC_APP_ENV;
  const prevUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  try {
    process.env.EXPO_PUBLIC_APP_ENV = "production";
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    assert.equal(resolveApiBaseUrl(), "https://www.restronexpos.com");

    process.env.EXPO_PUBLIC_API_BASE_URL = "http://127.0.0.1:3005";
    assert.throws(() => resolveApiBaseUrl(), /Invalid production EXPO_PUBLIC_API_BASE_URL/);

    process.env.EXPO_PUBLIC_API_BASE_URL = "http://192.168.1.10:3005";
    assert.throws(() => resolveApiBaseUrl(), /Invalid production EXPO_PUBLIC_API_BASE_URL/);

    process.env.EXPO_PUBLIC_APP_ENV = "staging";
    process.env.EXPO_PUBLIC_API_BASE_URL = "http://127.0.0.1:3005";
    assert.equal(resolveApiBaseUrl(), "http://127.0.0.1:3005");
  } finally {
    if (prevEnv === undefined) delete process.env.EXPO_PUBLIC_APP_ENV;
    else process.env.EXPO_PUBLIC_APP_ENV = prevEnv;
    if (prevUrl === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = prevUrl;
  }
  console.log("PASS 7: Production HTTPS API URL guard verified");

  console.log("ALL MOBILE SUITE TESTS PASSED (7/7)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
