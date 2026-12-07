import assert from "node:assert/strict";
import Module from "node:module";
import { NextRequest } from "next/server";

let dbQueryCount = 0;
let externalFetchCount = 0;

const originalLoad = (Module as any)._load;
(Module as any)._load = function patchedLoad(request: string, parent: any, isMain: boolean) {
  if (request === "@/lib/rls-context" || request.endsWith("/rls-context")) {
    return {
      withRlsTransaction: async (_ctx: any, fn: (tx: any) => Promise<any>) => {
        dbQueryCount++;
        return fn({
          $queryRaw: async () => [{ "?column?": 1 }],
          subscriptionPlan: {
            findMany: async () => [
              { id: "plan_1", slug: "starter", name: "Starter", isActive: true, sortOrder: 1 },
            ],
          },
        });
      },
    };
  }
  if (request === "@clerk/nextjs/server") {
    return {
      clerkMiddleware: (handler: any) => async (req: any) => {
        return handler(async () => ({ userId: null }), req);
      },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const originalFetch = globalThis.fetch;
globalThis.fetch = (async (...args: any[]) => {
  externalFetchCount++;
  return originalFetch.apply(globalThis, args as any);
}) as any;

async function main() {
  const { enforcePreviewReadOnlyGate } = require("../src/lib/preview-guard");
  const { GET: healthGet } = require("../src/app/api/health/route");
  const { GET: plansGet } = require("../src/app/api/subscription-plans/route");

  const prevVercelEnv = process.env.VERCEL_ENV;
  const prevVercelUrl = process.env.VERCEL_URL;
  const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;

  try {
    // Enable Preview mode
    process.env.VERCEL_ENV = "preview";
    dbQueryCount = 0;
    externalFetchCount = 0;

    // 1. "/" and approved static marketing pages & assets allowed
    const allowedPagePaths = [
      "/",
      "/about",
      "/pricing",
      "/features/pos",
      "/solutions/cafes",
      "/_next/static/chunks/main.js",
    ];
    for (const p of allowedPagePaths) {
      const req = new NextRequest(`https://preview.vercel.app${p}`, { method: "GET" });
      assert.equal(enforcePreviewReadOnlyGate(req), null, `Allowed static path ${p} must pass`);
    }

    // 2. Health GET returns 200
    const healthReq = new NextRequest("https://preview.vercel.app/api/health", { method: "GET" });
    assert.equal(enforcePreviewReadOnlyGate(healthReq), null);
    const healthRes = await healthGet();
    assert.equal(healthRes.status, 200);

    // 3. Subscription-plan GET returns 200
    const plansReq = new NextRequest("https://preview.vercel.app/api/subscription-plans", { method: "GET" });
    assert.equal(enforcePreviewReadOnlyGate(plansReq), null);
    const plansRes = await plansGet();
    assert.equal(plansRes.status, 200);
    const plansJson = await plansRes.json();
    assert.equal(plansJson.length, 1);
    assert.equal(plansJson[0].slug, "starter");

    // Reset counters before testing all blocked endpoints & pages
    dbQueryCount = 0;
    externalFetchCount = 0;

    const blockedCases: Array<{ label: string; url: string; method: string; headers?: Record<string, string> }> = [
      // Blocked application pages (GET)
      { label: "Owner dashboard GET", url: "https://preview.vercel.app/app/dashboard", method: "GET" },
      { label: "Staff dashboard GET", url: "https://preview.vercel.app/staff/dashboard", method: "GET" },
      { label: "Owner POS GET", url: "https://preview.vercel.app/app/pos", method: "GET" },
      { label: "Staff POS GET", url: "https://preview.vercel.app/staff/pos", method: "GET" },
      { label: "Orders page GET", url: "https://preview.vercel.app/app/orders", method: "GET" },
      { label: "Customers page GET", url: "https://preview.vercel.app/app/customers", method: "GET" },
      { label: "Inventory page GET", url: "https://preview.vercel.app/app/inventory", method: "GET" },
      { label: "Reports page GET", url: "https://preview.vercel.app/app/reports", method: "GET" },
      { label: "Expenses/Finance page GET", url: "https://preview.vercel.app/app/expenses", method: "GET" },
      { label: "Platform page GET", url: "https://preview.vercel.app/platform", method: "GET" },
      { label: "Platform admin GET", url: "https://preview.vercel.app/platform-admin", method: "GET" },
      { label: "Invoice page GET", url: "https://preview.vercel.app/invoice/tok_123", method: "GET" },
      { label: "Reservations page GET", url: "https://preview.vercel.app/app/reservations", method: "GET" },
      { label: "KDS page GET", url: "https://preview.vercel.app/app/kitchen", method: "GET" },
      { label: "QR order page GET", url: "https://preview.vercel.app/order/table/tok_123", method: "GET" },
      // Blocked APIs & mutations
      { label: "Orders POST", url: "https://preview.vercel.app/api/orders", method: "POST" },
      { label: "Orders GET", url: "https://preview.vercel.app/api/orders", method: "GET" },
      { label: "QR POST", url: "https://preview.vercel.app/api/qr/tok_123", method: "POST" },
      { label: "QR PATCH", url: "https://preview.vercel.app/api/qr/tok_123", method: "PATCH" },
      { label: "Webhook Razorpay POST", url: "https://preview.vercel.app/api/webhooks/razorpay", method: "POST" },
      { label: "Webhook WhatsApp POST", url: "https://preview.vercel.app/api/webhooks/whatsapp", method: "POST" },
      { label: "Print polling GET", url: "https://preview.vercel.app/api/print-jobs/poll", method: "GET" },
      { label: "Cron GET", url: "https://preview.vercel.app/api/jobs/process", method: "GET" },
      { label: "Cron POST", url: "https://preview.vercel.app/api/jobs/process", method: "POST" },
      { label: "Reminders POST", url: "https://preview.vercel.app/api/subscription/reminders", method: "POST" },
      {
        label: "Server Action POST",
        url: "https://preview.vercel.app/app/orders",
        method: "POST",
        headers: { "next-action": "abc123action" },
      },
      { label: "Page PUT", url: "https://preview.vercel.app/checkout", method: "PUT" },
      { label: "Page DELETE", url: "https://preview.vercel.app/app/menu", method: "DELETE" },
      { label: "Health POST", url: "https://preview.vercel.app/api/health", method: "POST" },
      { label: "Subscription Plans PUT", url: "https://preview.vercel.app/api/subscription-plans", method: "PUT" },
    ];

    for (const c of blockedCases) {
      const req = new NextRequest(c.url, { method: c.method, headers: c.headers });
      const res = enforcePreviewReadOnlyGate(req);
      assert.ok(res, `${c.label} must return a blocking response`);
      assert.equal(res.status, 503, `${c.label} must return HTTP 503`);
      const body = await res.json();
      assert.ok(body.error.includes("Preview"), `${c.label} must return generic Preview read-only message`);
    }

    assert.equal(dbQueryCount, 0, "Blocked Preview requests must perform 0 DB queries");
    assert.equal(externalFetchCount, 0, "Blocked Preview requests must perform 0 external fetches");

    // 10. Production behavior remains unchanged
    process.env.VERCEL_ENV = "production";
    assert.equal(
      enforcePreviewReadOnlyGate(new NextRequest("https://restronex.app/app/dashboard", { method: "GET" })),
      null
    );
    assert.equal(
      enforcePreviewReadOnlyGate(new NextRequest("https://restronex.app/api/orders", { method: "POST" })),
      null
    );
    assert.equal(
      enforcePreviewReadOnlyGate(new NextRequest("https://restronex.app/api/webhooks/razorpay", { method: "POST" })),
      null
    );
    assert.equal(
      enforcePreviewReadOnlyGate(
        new NextRequest("https://restronex.app/app/orders", { method: "POST", headers: { "next-action": "act" } })
      ),
      null
    );

    // 11. Local development behavior remains unchanged
    delete process.env.VERCEL_ENV;
    assert.equal(
      enforcePreviewReadOnlyGate(new NextRequest("http://localhost:3000/app/dashboard", { method: "GET" })),
      null
    );
    assert.equal(
      enforcePreviewReadOnlyGate(new NextRequest("http://localhost:3000/api/orders", { method: "POST" })),
      null
    );
    assert.equal(
      enforcePreviewReadOnlyGate(new NextRequest("http://localhost:3000/api/print-jobs/poll", { method: "GET" })),
      null
    );

    // 12. CORS verification in next.config.ts (never wildcard in Preview/Production)
    const configPath = require.resolve("../next.config.ts");
    delete require.cache[configPath];
    process.env.VERCEL_ENV = "preview";
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.VERCEL_URL;
    const cfgPreviewNoOrigin = require("../next.config.ts").default;
    const headersNoOrigin = await cfgPreviewNoOrigin.headers();
    const rootHeadersNoOrigin = headersNoOrigin[0].headers;
    assert.equal(
      rootHeadersNoOrigin.some((h: any) => h.key === "Access-Control-Allow-Origin"),
      false,
      "Preview without origin must fail closed (omit Access-Control-Allow-Origin)"
    );

    delete require.cache[configPath];
    process.env.VERCEL_URL = "restronex-preview.vercel.app";
    const cfgPreviewWithUrl = require("../next.config.ts").default;
    const headersWithUrl = await cfgPreviewWithUrl.headers();
    const corsHeader = headersWithUrl[0].headers.find((h: any) => h.key === "Access-Control-Allow-Origin");
    assert.equal(corsHeader?.value, "https://restronex-preview.vercel.app");

    delete require.cache[configPath];
    process.env.VERCEL_ENV = "production";
    process.env.NEXT_PUBLIC_APP_URL = "https://restronex.app";
    const cfgProd = require("../next.config.ts").default;
    const headersProd = await cfgProd.headers();
    const prodCorsHeader = headersProd[0].headers.find((h: any) => h.key === "Access-Control-Allow-Origin");
    assert.equal(prodCorsHeader?.value, "https://restronex.app");

    console.log(
      "PREVIEW_SAFETY_GATE_TESTS_PASSED",
      JSON.stringify({
        allowedReadRoutes: 2,
        blockedCases: blockedCases.length,
        dbQueriesOnBlocked: dbQueryCount,
        externalFetchesOnBlocked: externalFetchCount,
        corsFailClosedVerified: true,
        productionUnchanged: true,
        localDevUnchanged: true,
      })
    );
  } finally {
    if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevVercelEnv;
    if (prevVercelUrl === undefined) delete process.env.VERCEL_URL;
    else process.env.VERCEL_URL = prevVercelUrl;
    if (prevAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
  }
}

main().catch((err) => {
  console.error("PREVIEW_SAFETY_GATE_TESTS_FAILED:", err);
  process.exit(1);
});
