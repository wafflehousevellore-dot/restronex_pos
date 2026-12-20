import type { Page, Request } from "@playwright/test";

/**
 * "networkidle" for the RestroNex app itself.
 *
 * Playwright's `waitUntil: "networkidle"` waits until there have been no network connections
 * for 500 ms. Since Dec 2026 Clerk loads Clerk Protect (bot protection) on every page that has
 * Clerk, and it polls `*.client.protect.clerk.com` about every 300 ms, so `networkidle` is
 * rarely reached and tests timed out at random (on the unchanged release build too).
 *
 * This waits for exactly the same condition, but ignores Clerk Protect's polling.
 * Every RestroNex page, API, asset and other third-party request must still settle (an
 * event-stream counts as settled once connected, as in Chromium's own network-idle),
 * so the synchronisation is no weaker than before. On timeout it names the requests
 * still pending instead of failing silently.
 */

const IGNORED_HOSTS = [/(^|\.)protect\.clerk\.com$/i];
const QUIET_MS = 500;

interface Tracker {
  inflight: Set<Request>;
  lastActivity: number;
}

const trackers = new WeakMap<Page, Tracker>();

function isIgnored(req: Request): boolean {
  try {
    const host = new URL(req.url()).hostname;
    return IGNORED_HOSTS.some((re) => re.test(host));
  } catch {
    return false;
  }
}

/** Starts tracking a page's in-flight requests (idempotent). Call before the action you wait on. */
export function trackAppNetwork(page: Page): Tracker {
  let t = trackers.get(page);
  if (t) return t;
  const tracker: Tracker = { inflight: new Set<Request>(), lastActivity: Date.now() };
  t = tracker;
  const done = (req: Request) => {
    if (tracker.inflight.delete(req)) tracker.lastActivity = Date.now();
  };
  page.on("request", (req) => {
    if (isIgnored(req)) return;
    tracker.inflight.add(req);
    tracker.lastActivity = Date.now();
  });
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  // Server-sent event streams (e.g. the KDS live feed /api/kds/stream) stay open by design.
  // Like Chromium's own network-idle signal, treat a stream as settled once it is connected.
  page.on("response", (res) => {
    const req = res.request();
    const type = (res.headers()["content-type"] || "").toLowerCase();
    if (req.resourceType() === "eventsource" || type.includes("text/event-stream")) done(req);
  });
  page.on("close", () => tracker.inflight.clear());
  trackers.set(page, tracker);
  return tracker;
}

/** Waits until the page has had no app network requests in flight for 500 ms. */
export async function waitForAppNetworkIdle(page: Page, timeoutMs = 30_000): Promise<void> {
  const t = trackAppNetwork(page);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (t.inflight.size === 0 && Date.now() - t.lastActivity >= QUIET_MS) return;
    await page.waitForTimeout(50);
  }
  const pending = [...t.inflight].map((r) => `${r.method()} ${r.url()}`).slice(0, 10);
  throw new Error(`App network did not become idle within ${timeoutMs} ms; pending: ${JSON.stringify(pending)}`);
}

/** page.goto(url, { waitUntil: "networkidle" }) without waiting on Clerk Protect polling. */
export async function gotoAppIdle(
  page: Page,
  url: string,
  options: { timeout?: number } = {}
): Promise<void> {
  trackAppNetwork(page);
  await page.goto(url, { waitUntil: "load", timeout: options.timeout });
  await waitForAppNetworkIdle(page, options.timeout ?? 30_000);
}

/** page.reload({ waitUntil: "networkidle" }) without waiting on Clerk Protect polling. */
export async function reloadAppIdle(page: Page, options: { timeout?: number } = {}): Promise<void> {
  trackAppNetwork(page);
  await page.reload({ waitUntil: "load", timeout: options.timeout });
  await waitForAppNetworkIdle(page, options.timeout ?? 30_000);
}
