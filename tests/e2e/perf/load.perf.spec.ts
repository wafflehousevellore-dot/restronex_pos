import { test, expect } from "../../fixtures/restronex.fixture";
import type { APIRequestContext } from "@playwright/test";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

/**
 * Controlled load test (final handover audit). Opt-in only: RUN_LOAD_TEST=1.
 * Runs against the isolated local test environment with a disposable sandbox tenant, never Production.
 * Measures latency, error rate and duplicate protection under concurrency.
 */
test.skip(!process.env.RUN_LOAD_TEST, "load test is opt-in (RUN_LOAD_TEST=1)");
test.setTimeout(15 * 60_000);

type Sample = { ms: number; status: number };
function stats(name: string, samples: Sample[], seconds?: number) {
  const ms = samples.map((s) => s.ms).sort((a, b) => a - b);
  const q = (p: number) => (ms.length ? ms[Math.min(ms.length - 1, Math.floor((p / 100) * ms.length))] : 0);
  const byStatus: Record<string, number> = {};
  for (const s of samples) byStatus[s.status] = (byStatus[s.status] || 0) + 1;
  const errors5xx = samples.filter((s) => s.status >= 500 || s.status === 0).length;
  const row = {
    name,
    requests: samples.length,
    rps: seconds ? Math.round((samples.length / seconds) * 10) / 10 : undefined,
    p50: q(50),
    p95: q(95),
    p99: q(99),
    max: ms[ms.length - 1] || 0,
    byStatus,
    errors5xxOrNetwork: errors5xx,
  };
  console.log(`LOADRESULT ${JSON.stringify(row)}`);
  return row;
}

async function timed(fn: () => Promise<{ status: number }>): Promise<Sample> {
  const t = performance.now();
  try {
    const r = await fn();
    return { ms: Math.round(performance.now() - t), status: r.status };
  } catch {
    return { ms: Math.round(performance.now() - t), status: 0 };
  }
}

/** `concurrency` workers loop for `seconds`. */
async function sustained(concurrency: number, seconds: number, call: (i: number) => Promise<{ status: number }>) {
  const end = Date.now() + seconds * 1000;
  const samples: Sample[] = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (Date.now() < end) samples.push(await timed(() => call(i++)));
    })
  );
  return samples;
}

async function burst<T>(n: number, call: (i: number) => Promise<T>) {
  return Promise.all(Array.from({ length: n }, (_, i) => call(i)));
}

const firstError: Record<string, string> = {};
function noteError(key: string, status: number, body: unknown) {
  if (status >= 300 && !firstError[`${key}:${status}`]) {
    firstError[`${key}:${status}`] = JSON.stringify(body).slice(0, 200);
    console.log(`LOADERROR ${key} ${status} ${firstError[`${key}:${status}`]}`);
  }
}

async function post(ctx: APIRequestContext, url: string, data: unknown, headers?: Record<string, string>) {
  const r = await ctx.post(url, { data, headers });
  let json: any = null;
  try {
    json = await r.json();
  } catch {
    json = null;
  }
  noteError(`POST ${new URL(url, "http://x").pathname}`, r.status(), json);
  return { status: r.status(), json };
}

test("controlled load: guest QR, POS checkout, staff reads, duplicate storms", async ({ browser, playwright }) => {
  const base = test.info().project.use.baseURL as string;
  const sb = await provisionSandboxTenant(browser, { prefix: "load" });
  const guest = await playwright.request.newContext({ baseURL: base });
  // Authenticated phases run inside the signed-in browser page, exactly as the POS calls the API: Clerk keeps the
  // session fresh and the browser sends the same-origin headers the CSRF guard requires. Chrome caps HTTP/1.1 at
  // 6 connections per host, so "concurrent" here means requests in flight from one browser, at most 6 on the wire.
  const page = sb.ownerPage;
  const inPageSustained = (urls: string[], concurrency: number, seconds: number) =>
    page.evaluate(
      async ({ urls, concurrency, seconds }) => {
        const end = Date.now() + seconds * 1000;
        const out: { ms: number; status: number }[] = [];
        let i = 0;
        await Promise.all(
          Array.from({ length: concurrency }, async () => {
            while (Date.now() < end) {
              const t = performance.now();
              try {
                const r = await fetch(urls[i++ % urls.length]);
                await r.arrayBuffer();
                out.push({ ms: Math.round(performance.now() - t), status: r.status });
              } catch {
                out.push({ ms: Math.round(performance.now() - t), status: 0 });
              }
            }
          })
        );
        return out;
      },
      { urls, concurrency, seconds }
    );
  const inPagePostBurst = (bodies: unknown[]) =>
    page.evaluate(async (bodies) => {
      return Promise.all(
        bodies.map(async (b) => {
          const t = performance.now();
          try {
            const r = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
            let j: any = null;
            try {
              j = await r.json();
            } catch {
              j = null;
            }
            return { ms: Math.round(performance.now() - t), status: r.status, id: j?.orderId || j?.id, error: r.ok ? undefined : j?.error };
          } catch {
            return { ms: Math.round(performance.now() - t), status: 0, id: undefined, error: "network" };
          }
        })
      );
    }, bodies);
  const posBody = (key: string) => ({
    outletId: sb.outlet1Id,
    type: "TAKEAWAY",
    paymentMethod: "CASH",
    idempotencyKey: key,
    items: [{ menuItemId: sb.pizzaItemId, name: sb.data.menu.margheritaName, quantity: 1, unitPricePaise: 29900 }],
  });
  const results: any[] = [];
  try {
    const token = sb.table1QrToken;

    // 1. Guest menu reads (public, cached 15 s per instance)
    results.push(stats("guest QR menu GET, 100 concurrent, 30 s", await sustained(100, 30, () => guest.get(`/api/qr/${token}`).then((r) => ({ status: r.status() }))), 30));

    // 2. Staff dashboard reads (authenticated, RLS transaction per request)
    const reads = ["/api/orders?limit=50", `/api/tables?outletId=${sb.outlet1Id}`, `/api/kds?outletId=${sb.outlet1Id}`, "/api/menu"];
    const staffReads = await inPageSustained(reads, 24, 30);
    results.push(stats("staff reads (orders/tables/kds/menu) from the signed-in browser, 24 in flight (6 on the wire), 30 s", staffReads, 30));
    expect(staffReads.filter((s) => s.status !== 200)).toHaveLength(0);

    // 3. POS checkout burst: distinct orders
    const posStart = performance.now();
    const pos = await inPagePostBurst(Array.from({ length: 40 }, (_, i) => posBody(`load-pos-${sb.tag}-${i}`)));
    pos.filter((r) => r.status >= 300).slice(0, 1).forEach((r) => console.log(`LOADERROR POS ${r.status} ${r.error}`));
    results.push(stats("POS cash checkout burst, 40 simultaneous distinct orders (one browser)", pos, (performance.now() - posStart) / 1000));
    expect(pos.filter((s) => s.status >= 300)).toHaveLength(0);
    expect(new Set(pos.map((r) => r.id)).size).toBe(40);

    // 4. POS duplicate storm: 25 simultaneous submissions of ONE order
    const dup = await inPagePostBurst(Array.from({ length: 25 }, () => posBody(`load-pos-dup-${sb.tag}`)));
    const dupIds = new Set(dup.filter((r) => r.status < 300).map((r) => r.id));
    const dupStatus: Record<number, number> = {};
    dup.forEach((r) => (dupStatus[r.status] = (dupStatus[r.status] || 0) + 1));
    console.log(`LOADRESULT ${JSON.stringify({ name: "POS duplicate storm, 25 simultaneous same idempotencyKey", distinctOrders: dupIds.size, byStatus: dupStatus })}`);
    expect(dupIds.size).toBe(1);
    expect(dup.filter((r) => r.status >= 500)).toHaveLength(0);

    // 5. Guest order burst (rate limit is 60/min per QR token)
    const gStart = performance.now();
    const gOrders = await burst(50, (i) =>
      timed(() =>
        post(guest, `/api/qr/${token}`, {
          items: [{ menuItemId: sb.beverageItemId, quantity: 1 }],
          customerName: `Load Guest ${i}`,
          idempotencyKey: `load-guest-${sb.tag}-${i}`,
        })
      )
    );
    results.push(stats("guest QR order burst, 50 simultaneous distinct orders (one table)", gOrders, (performance.now() - gStart) / 1000));
    expect(gOrders.filter((s) => s.status >= 500 || s.status === 0)).toHaveLength(0);

    // 6. Guest duplicate storm
    const gKey = `load-guest-dup-${sb.tag}`;
    const gDup = await burst(10, () => post(guest, `/api/qr/${token}`, { items: [{ menuItemId: sb.beverageItemId, quantity: 1 }], customerName: "Dup", idempotencyKey: gKey }));
    const gDupIds = new Set(gDup.filter((r) => r.status < 300).map((r) => r.json?.orderId));
    const gDupStatus: Record<number, number> = {};
    gDup.forEach((r) => (gDupStatus[r.status] = (gDupStatus[r.status] || 0) + 1));
    console.log(`LOADRESULT ${JSON.stringify({ name: "guest duplicate storm, 10 simultaneous same idempotencyKey", distinctOrders: gDupIds.size, byStatus: gDupStatus })}`);
    expect(gDupIds.size).toBeLessThanOrEqual(1);

    // 7. Consistency: orders stored == successful distinct submissions
    const okPos = pos.filter((s) => s.status < 300).length;
    const okGuest = gOrders.filter((s) => s.status < 300).length;
    const stored = (await page.evaluate(() => fetch("/api/orders?limit=200").then((r) => r.json()))) as any[];
    const expected = okPos + dupIds.size + okGuest + gDupIds.size;
    console.log(`LOADRESULT ${JSON.stringify({ name: "consistency", storedOrders: stored.length, expectedOrders: expected, okPos, okGuest })}`);
    expect(stored.length).toBe(expected);
  } finally {
    await guest.dispose();
    await sb.cleanup();
  }
});
