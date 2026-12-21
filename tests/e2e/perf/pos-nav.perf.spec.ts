import { test } from "../../fixtures/restronex.fixture";
import type { Page, Request } from "@playwright/test";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

/**
 * Mobile POS navigation latency profile. Opt-in only: RUN_POS_NAV_PERF=1.
 *
 * Measures, at a 390x844 phone viewport, how long it takes from tapping a bottom-nav tab
 * (Home <-> POS) until (a) the first visual response and (b) real, usable content is on screen.
 * "cold" = first switch after a full page load (empty client router cache);
 * "warm" = repeated switches in the same session. Also records every RSC / API request fired
 * by each switch so duplicated or avoidable fetches are visible. Prints one NAVPERF line per row.
 */
test.skip(!process.env.RUN_POS_NAV_PERF, "POS navigation profile is opt-in (RUN_POS_NAV_PERF=1)");
test.setTimeout(8 * 60_000);

const WARM_ROUNDS = Number(process.env.POS_NAV_ROUNDS || 5);
const CPU_THROTTLE = Number(process.env.CPU_THROTTLE || 1);


/**
 * In-page probe: t0 = the tap (pointerdown on a bottom-nav link). Records when the URL changes,
 * when a route skeleton appears/disappears, and when each wanted text first becomes visible,
 * all on the page's own clock so Playwright round-trip time is excluded.
 */
const PROBE = `
  (() => {
    const w = window;
    w.__nav = { t0: 0, url: 0, skeleton: 0, skeletonGone: 0, ready: 0, want: null, wantRe: null, path: "" };
    document.addEventListener("pointerdown", (e) => {
      const a = e.target && e.target.closest && e.target.closest("nav a");
      if (!a) return;
      const n = w.__nav;
      n.t0 = performance.now(); n.url = 0; n.skeleton = 0; n.skeletonGone = 0; n.ready = 0;
      n.path = new URL(a.href).pathname;
    }, true);
    const tick = () => {
      const n = w.__nav;
      if (n.t0 && !n.ready) {
        const now = performance.now();
        if (!n.url && location.pathname.startsWith(n.path)) n.url = now - n.t0;
        const sk = document.querySelector('[role="status"][aria-busy="true"]');
        if (sk && !n.skeleton) n.skeleton = now - n.t0;
        if (n.url && !sk && n.skeleton && !n.skeletonGone) n.skeletonGone = now - n.t0;
        const main = document.querySelector("main");
        if (n.url && !sk && main && n.want && main.innerText.includes(n.want)) { n.ready = now - n.t0; }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })();
`;

interface ReqRow {
  kind: "rsc" | "api" | "doc";
  path: string;
  ms: number;
}

function trackRequests(page: Page) {
  const rows: ReqRow[] = [];
  const starts = new Map<Request, number>();
  const onReq = (r: Request) => starts.set(r, Date.now());
  const done = (r: Request) => {
    const t0 = starts.get(r);
    if (t0 === undefined) return;
    const u = new URL(r.url());
    const isRsc = u.searchParams.has("_rsc") || r.headers()["rsc"] === "1";
    const isApi = u.pathname.startsWith("/api/");
    if (!isRsc && !isApi) return;
    rows.push({ kind: isRsc ? "rsc" : "api", path: `${u.pathname}`, ms: Date.now() - t0 });
  };
  page.on("request", onReq);
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return {
    take: () => rows.splice(0, rows.length),
    stop: () => {
      page.off("request", onReq);
      page.off("requestfinished", done);
      page.off("requestfailed", done);
    },
  };
}

test("mobile POS navigation latency (cold vs warm)", async ({ browser }) => {
  const sb = await provisionSandboxTenant(browser, { prefix: "navperf" });
  const page = sb.ownerPage;
  const menuName = sb.data.menu.margheritaName;
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(PROBE);
    await page.reload({ waitUntil: "load" }).catch(() => undefined);
    if (CPU_THROTTLE > 1) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_THROTTLE });
    }
    const tracker = trackRequests(page);
    console.log(`NAVPERF ${JSON.stringify({ label: "settings", viewport: "390x844", cpuThrottle: CPU_THROTTLE, rounds: WARM_ROUNDS })}`);

    const nav = (label: string) => page.locator("nav").filter({ has: page.getByText("More", { exact: true }) }).getByRole("link", { name: label });

    async function switchTo(tab: "Home" | "POS", ready: () => Promise<unknown>, skeleton: RegExp, label: string) {
      tracker.take();
      const dbCount = async () => (process.env.PG_COUNT_URL ? Number(await (await fetch(process.env.PG_COUNT_URL)).text()) : -1);
      const dbBefore = await dbCount();
      await page.evaluate((w) => { (window as any).__nav.want = w; (window as any).__nav.t0 = 0; }, tab === "POS" ? menuName : "Total Revenue");
      const t0 = Date.now();
      await nav(tab).click();
      const clickDone = Date.now() - t0;
      let skeletonMs = -1;
      const skel = page
        .getByText(skeleton)
        .first()
        .waitFor({ state: "visible", timeout: 30_000 })
        .then(() => {
          skeletonMs = Date.now() - t0;
        })
        .catch(() => undefined);
      await ready();
      const contentMs = Date.now() - t0;
      await skel;
      await page.waitForTimeout(400); // let trailing requests land so they are counted
      const reqs = tracker.take();
      const probe = await page.evaluate(() => {
        const n = (window as any).__nav;
        const r = (v: number) => Math.round(v);
        return { tapToUrlMs: r(n.url), tapToSkeletonMs: r(n.skeleton), tapToSkeletonGoneMs: r(n.skeletonGone), tapToReadyMs: r(n.ready) };
      });
      const row = {
        ...probe,
        label,
        tab,
        clickMs: clickDone,
        firstFeedbackMs: skeletonMs,
        contentReadyMs: contentMs,
        dbPacketsToServer: (await dbCount()) - dbBefore,
        requests: reqs.length,
        reqSummary: reqs.map((r) => `${r.kind}:${r.path}:${r.ms}ms`),
      };
      console.log(`NAVPERF ${JSON.stringify(row)}`);
      return row;
    }

    // "Ready" = on the right URL, no route skeleton on screen, and the page's own data visible.
    const skeletonGone = () => page.locator('[role="status"][aria-busy="true"]').first().waitFor({ state: "detached", timeout: 30_000 });
    const homeReady = async () => {
      await page.waitForURL(/\/app\/dashboard/, { timeout: 30_000 });
      await skeletonGone();
      await page.getByText("Total Revenue").first().waitFor({ state: "visible", timeout: 30_000 });
    };
    const posReady = async () => {
      await page.waitForURL(/\/app\/pos/, { timeout: 30_000 });
      await skeletonGone();
      await page.locator("main").getByText(menuName, { exact: false }).first().waitFor({ state: "visible", timeout: 30_000 });
    };

    // Cold: full document load of Home, then the very first switch to POS.
    const cold0 = Date.now();
    await page.goto("/app/dashboard", { waitUntil: "load" });
    await homeReady();
    console.log(`NAVPERF ${JSON.stringify({ label: "cold full load Home", contentReadyMs: Date.now() - cold0 })}`);
    await page.waitForTimeout(1500); // idle time a real user spends before tapping (prefetch window)

    await switchTo("POS", posReady, /Loading POS/i, "cold first Home->POS");
    await switchTo("Home", homeReady, /Loading/i, "cold first POS->Home");
    for (let i = 1; i <= WARM_ROUNDS; i++) {
      await page.waitForTimeout(1000);
      await switchTo("POS", posReady, /Loading POS/i, `warm Home->POS #${i}`);
      await page.waitForTimeout(1000);
      await switchTo("Home", homeReady, /Loading/i, `warm POS->Home #${i}`);
    }

    // Uncached: wait past the 30 s client router cache so the tap needs a real server render.
    await page.waitForTimeout(32_000);
    await switchTo("POS", posReady, /Loading POS/i, "uncached (>30s) Home->POS");
    await page.waitForTimeout(32_000);
    await switchTo("Home", homeReady, /Loading/i, "uncached (>30s) POS->Home");

    // Cold full load straight into POS (what a bookmarked/PWA start looks like).
    const cold1 = Date.now();
    await page.goto("/app/pos", { waitUntil: "load" });
    await posReady();
    console.log(`NAVPERF ${JSON.stringify({ label: "cold full load POS", contentReadyMs: Date.now() - cold1 })}`);
    tracker.stop();
  } finally {
    await sb.cleanup();
  }
});
