import { test } from "../../fixtures/restronex.fixture";
import type { Page } from "@playwright/test";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

/**
 * Phase 9 web rendering profile. Opt-in only: RUN_WEB_VITALS=1.
 * Isolated local production build + disposable sandbox tenant. Prints one PERF line per page.
 * Metrics: TTFB, FCP, LCP, CLS, long-task time (TBT-like), JS bytes, API calls and duplicates,
 * console errors / hydration warnings, and POS interaction latency (Event Timing, INP-like).
 */
test.skip(!process.env.RUN_WEB_VITALS, "web vitals profile is opt-in (RUN_WEB_VITALS=1)");
test.setTimeout(10 * 60_000);

const OBSERVERS = `
  window.__perf = { lcp: 0, cls: 0, longTask: 0, longTasks: 0, events: [] };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value; }).observe({ type: "layout-shift", buffered: true }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__perf.longTasks++; window.__perf.longTask += Math.max(0, e.duration - 50); } }).observe({ type: "longtask", buffered: true }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.events.push({ name: e.name, duration: e.duration }); }).observe({ type: "event", buffered: true, durationThreshold: 16 }); } catch {}
`;

async function profile(page: Page, url: string, label: string, settleMs = 2500) {
  const consoleErrors: string[] = [];
  const api: string[] = [];
  const onConsole = (m: any) => {
    if (m.type() === "error" || /hydrat/i.test(m.text())) consoleErrors.push(m.text().slice(0, 160));
  };
  const onReq = (r: any) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/")) api.push(`${r.method()} ${u.pathname}${u.search}`);
  };
  const failed: string[] = [];
  const onResp = (r: any) => {
    if (r.status() >= 400) {
      const u = new URL(r.url());
      failed.push(`${r.status()} ${r.request().method()} ${u.pathname}`);
    }
  };
  page.on("console", onConsole);
  page.on("request", onReq);
  page.on("response", onResp);
  await page.goto(url, { waitUntil: "load" });
  await page.waitForTimeout(settleMs);
  page.off("response", onResp);
  const m = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0;
    const res = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    const js = res.filter((r) => r.initiatorType === "script" || r.name.endsWith(".js"));
    const p = (window as any).__perf;
    return {
      ttfb: Math.round(nav.responseStart - nav.startTime),
      fcp: Math.round(fcp),
      lcp: Math.round(p.lcp),
      cls: Math.round(p.cls * 1000) / 1000,
      domContentLoaded: Math.round(nav.domContentLoadedEventEnd - nav.startTime),
      load: Math.round(nav.loadEventEnd - nav.startTime),
      longTasks: p.longTasks,
      blockingMs: Math.round(p.longTask),
      jsFiles: js.length,
      jsKB: Math.round(js.reduce((s, r) => s + (r.encodedBodySize || 0), 0) / 1024),
      jsDecodedKB: Math.round(js.reduce((s, r) => s + (r.decodedBodySize || 0), 0) / 1024),
    };
  });
  page.off("console", onConsole);
  page.off("request", onReq);
  const counts = new Map<string, number>();
  for (const a of api) counts.set(a, (counts.get(a) || 0) + 1);
  const duplicates = [...counts.entries()].filter(([, n]) => n > 1).map(([k, n]) => `${k} x${n}`);
  const row = { label, url, ...m, apiCalls: api.length, duplicateApiCalls: duplicates, failedRequests: failed, consoleErrors };
  console.log(`PERF ${JSON.stringify(row)}`);
  return row;
}

test("web rendering profile: public, owner app, POS interaction, guest QR (mobile)", async ({ browser }) => {
  const sb = await provisionSandboxTenant(browser, { prefix: "perf" });
  const throttle = Number(process.env.CPU_THROTTLE || 1);
  const slowCpu = async (page: Page) => {
    if (throttle <= 1) return;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
  };
  console.log(`PERF ${JSON.stringify({ label: "settings", cpuThrottle: throttle })}`);
  try {
    const p = sb.ownerPage;
    await p.addInitScript(OBSERVERS);
    await slowCpu(p);

    for (const [label, url] of [
      ["public home", "/"],
      ["public pricing", "/pricing"],
      ["owner login", "/owner/login"],
      ["dashboard", "/app/dashboard"],
      ["pos", "/app/pos"],
      ["tables", "/app/tables"],
      ["orders", "/app/orders"],
      ["kitchen", "/app/kitchen"],
      ["menu", "/app/menu"],
      ["inventory", "/app/inventory"],
      ["reports", "/app/reports"],
    ] as const) {
      await profile(p, url, `${label} (cold)`);
      await profile(p, url, `${label} (warm)`);
    }

    // POS interaction latency: search typing + add to cart
    await p.goto("/app/pos", { waitUntil: "load" });
    await p.waitForTimeout(2000);
    await p.evaluate(() => ((window as any).__perf.events = []));
    const search = p.getByPlaceholder(/search/i).first();
    if (await search.isVisible().catch(() => false)) {
      await search.click();
      await search.pressSequentially("marg", { delay: 60 });
      await search.fill("");
    }
    const product = p.getByText(sb.data.menu.margheritaName, { exact: false }).first();
    for (let i = 0; i < 5 && (await product.isVisible().catch(() => false)); i++) {
      await product.click();
      await p.waitForTimeout(150);
    }
    await p.waitForTimeout(800);
    const events = await p.evaluate(() => (window as any).__perf.events as { name: string; duration: number }[]);
    const durations = events.map((e) => e.duration).sort((a, b) => a - b);
    const inpLike = durations.length ? durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.98))] : 0;
    console.log(`PERF ${JSON.stringify({ label: "pos interaction (search + 5 add-to-cart)", eventsOver16ms: events.length, maxEventMs: Math.round(durations[durations.length - 1] || 0), inpLikeMs: Math.round(inpLike) })}`);

    // Guest QR ordering page on a phone viewport
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const g = await ctx.newPage();
    await g.addInitScript(OBSERVERS);
    await slowCpu(g);
    await profile(g, `/order/table/${sb.table1QrToken}`, "guest QR menu, mobile (cold)");
    await profile(g, `/order/table/${sb.table1QrToken}`, "guest QR menu, mobile (warm)");
    await ctx.close();
  } finally {
    await sb.cleanup();
  }
});
