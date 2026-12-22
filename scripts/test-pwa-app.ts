/**
 * Installable app: manifest, icons, service worker rules, theme defaults and phone-screen helpers.
 *   npx tsx scripts/test-pwa-app.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import sharp from "sharp";
import manifest from "../src/app/manifest";
import { generate } from "./generate-app-dark-css";
import { detectInstallGuide } from "../src/lib/pwa-install";
import { THEME_INIT_SCRIPT, getScreenKind, resolveAppMode } from "../src/lib/app-theme";
import { stockLevel } from "../src/components/app/phone/PhoneStock";
import { shortOrderNumber } from "../src/components/app/phone/PhoneOrderList";
import { timeAgo } from "../src/components/app/phone/PhoneUI";

const ROOT = path.join(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`PASS ${name}`);
}

/** Loads the real sw.js with fake browser objects and returns what its handlers do. */
function loadWorker(build = "100") {
  const handlers: Record<string, (e: any) => void> = {};
  const stores = new Map<string, Map<string, unknown>>();
  const calls = { skipWaiting: 0 };
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    return {
      add: async (r: any) => void store.set(new URL(r.url ?? r, "https://x.test").pathname, 1),
      put: async (r: any, v: unknown) => void store.set(new URL(r.url).pathname, v),
    };
  };
  const self: any = {
    location: { origin: "https://x.test" },
    addEventListener: (t: string, h: any) => (handlers[t] = h),
    skipWaiting: () => calls.skipWaiting++,
    clients: { claim: async () => {} },
  };
  const ctx = vm.createContext({
    self,
    importScripts: (u: string) => {
      assert.equal(u, "/sw-version.js");
      self.RESTRONEX_BUILD = build;
    },
    caches: {
      open,
      match: async () => undefined,
      keys: async () => [...stores.keys()],
      delete: async (k: string) => stores.delete(k),
    },
    fetch: async () => ({ status: 200, clone: () => "copy" }),
    URL,
    Request: class { constructor(public url: string) {} },
    Response: class { constructor(public body: string, public init: unknown) {} },
    Promise,
    console,
  });
  vm.runInContext(read("public/sw.js"), ctx);
  const request = (p: string, init: { method?: string; mode?: string; headers?: Record<string, string>; origin?: string } = {}) => {
    let answered = false;
    handlers.fetch({
      request: {
        url: (init.origin ?? "https://x.test") + p,
        method: init.method ?? "GET",
        mode: init.mode ?? "no-cors",
        headers: { get: (h: string) => init.headers?.[h] ?? null },
      },
      respondWith: (r: Promise<unknown>) => {
        answered = true;
        void Promise.resolve(r).catch(() => {});
      },
    });
    return answered;
  };
  const run = async (type: string) => {
    let work: Promise<unknown> = Promise.resolve();
    handlers[type]({ waitUntil: (p: Promise<unknown>) => (work = p) });
    await work;
  };
  return { handlers, stores, calls, request, run };
}

async function main() {
  await test("manifest meets Chrome's install requirements", () => {
    const m = manifest();
    assert.ok(m.name && m.short_name && m.start_url);
    assert.equal(m.display, "standalone");
    assert.equal(m.id, "/app/pos", "identity of already-installed copies must not change");
    assert.equal(m.start_url, "/app/launch");
    assert.equal(m.background_color, "#0F1014");
    for (const size of ["192x192", "512x512"]) {
      for (const purpose of ["any", "maskable"]) {
        assert.ok(m.icons!.some((i) => i.sizes === size && i.purpose === purpose), `${size} ${purpose}`);
      }
    }
    for (const s of m.shortcuts ?? []) assert.ok(s.url.startsWith("/"));
  });

  await test("icon files exist at their stated size, maskable ones are opaque", async () => {
    for (const icon of manifest().icons!) {
      const file = path.join(ROOT, "public", icon.src);
      const meta = await sharp(file).metadata();
      if (icon.sizes && /^\d+x\d+$/.test(icon.sizes)) assert.equal(`${meta.width}x${meta.height}`, icon.sizes, icon.src);
      if (icon.src === "/apple-touch-icon.png") assert.ok((await sharp(file).stats()).isOpaque, "iPhone icon must be opaque");
      if (icon.purpose === "maskable") {
        assert.notEqual(icon.src, icon.src.replace("maskable", ""), "maskable needs its own artwork");
        assert.ok((await sharp(file).stats()).isOpaque, `${icon.src} must fill the whole tile`);
      }
    }
  });

  await test("service worker never handles signed-in pages, APIs or restaurant files", () => {
    const { request } = loadWorker();
    for (const p of [
      "/api/orders", "/api/inventory?outletId=1", "/app/dashboard", "/app/pos", "/app/launch", "/staff/pos",
      "/owner/login", "/sign-in", "/platform", "/checkout", "/uploads/tenant-logo.png", "/menu-photo.webp",
    ]) {
      assert.equal(request(p), false, p);
      if (!p.match(/\.(png|webp)$/)) assert.equal(request(p, { mode: "navigate" }), false, `${p} (navigation)`);
    }
    assert.equal(request("/_next/static/a.js", { method: "POST" }), false);
    assert.equal(request("/pricing", { headers: { RSC: "1" } }), false);
    assert.equal(request("/a.png", { origin: "https://img.other.test" }), false);
    assert.equal(request("/_next/static/chunks/a.js"), true);
    assert.equal(request("/icon-192.png"), true);
  });

  await test("a page visit is never written to the cache", async () => {
    const w = loadWorker();
    assert.equal(w.request("/pricing", { mode: "navigate" }), true);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal([...w.stores.values()].some((s) => s.has("/pricing")), false);
  });

  await test("an update waits for the user, then replaces the old release's cache", async () => {
    const w = loadWorker("200");
    w.stores.set("restronex-static-v2-100", new Map());
    w.stores.set("someone-elses-cache", new Map());
    await w.run("install");
    assert.equal(w.calls.skipWaiting, 0, "must not take over while a bill is open");
    w.handlers.message({ data: { type: "SKIP_WAITING" } });
    assert.equal(w.calls.skipWaiting, 1);
    await w.run("activate");
    assert.deepEqual([...w.stores.keys()].sort(), ["restronex-static-v2-200", "someone-elses-cache"]);
  });

  await test("install steps match the visitor's device", () => {
    assert.equal(detectInstallGuide("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)"), "ios");
    assert.equal(detectInstallGuide("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)", 5), "ios");
    assert.equal(detectInstallGuide("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)", 0), "desktop");
    assert.equal(detectInstallGuide("Mozilla/5.0 (Linux; Android 16; Pixel 9)"), "android");
  });

  await test("app is dark unless the user chose otherwise; the website is separate", () => {
    assert.equal(resolveAppMode(null), "DARK");
    assert.equal(resolveAppMode({ mode: "LIGHT", updatedAt: new Date(0).toISOString() }), "DARK");
    assert.equal(resolveAppMode({ mode: "LIGHT", updatedAt: "2026-12-01T00:00:00Z" }), "LIGHT");
    assert.equal(getScreenKind("/app/pos"), "app");
    assert.equal(getScreenKind("/owner/login"), "app");
    for (const p of ["/", "/pricing", "/apple", "/application"]) assert.equal(getScreenKind(p), "site");
  });

  await test("the pre-paint script agrees with the runtime rules", () => {
    const run = (pathname: string, storage: Record<string, string>, systemDark: boolean) => {
      const root = { dataset: {} as Record<string, string>, style: {}, classList: { toggle: () => {} } };
      vm.runInNewContext(THEME_INIT_SCRIPT, {
        document: { documentElement: root },
        location: { pathname },
        localStorage: { getItem: (k: string) => storage[k] ?? null },
        window: { matchMedia: () => ({ matches: systemDark }) },
        matchMedia: () => ({ matches: systemDark }),
      });
      return `${root.dataset.screen}:${root.dataset.theme}`;
    };
    const chosen = (mode: string) => ({ restronex_appearance: JSON.stringify({ mode, updatedAt: "2026-12-01T00:00:00Z" }) });
    assert.equal(run("/app/pos", {}, false), "app:dark");
    assert.equal(run("/app/pos", { restronex_appearance: "{broken" }, false), "app:dark");
    assert.equal(run("/app/pos", chosen("LIGHT"), true), "app:light");
    assert.equal(run("/app/pos", chosen("SYSTEM"), false), "app:light");
    assert.equal(run("/", {}, false), "site:light");
    assert.equal(run("/", chosen("DARK"), false), "site:light");
    assert.equal(run("/", { "restronex-theme": "dark" }, false), "site:dark");
  });

  await test("every fixed colour in the app screens has a dark equivalent", () => {
    const { css, unmapped } = generate();
    assert.deepEqual(unmapped, []);
    assert.equal(read("src/app/app-dark.css"), css, "run npx tsx scripts/generate-app-dark-css.ts");
  });

  await test("app buttons use the website's red, and button and red text are readable", () => {
    const css = read("src/app/globals.css");
    const palette = (selector: string) => {
      const block = css.slice(css.indexOf(`\n${selector} {`)).split("\n}")[0];
      return (name: string) => new RegExp(`--${name}: (#[0-9A-Fa-f]{6});`).exec(block)![1];
    };
    const app = palette('.dark[data-screen="app"]');
    const light = (hex: string) =>
      [1, 3, 5]
        .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    assert.equal(app("primary"), palette(":root")("primary"));
    for (const button of ["primary", "primary-hover"]) {
      assert.ok(contrast(app("primary-foreground"), app(button)) >= 4.5, `text on ${button}`);
    }
    for (const card of ["background", "surface", "surface-secondary", "surface-elevated"]) {
      assert.ok(contrast(app("primary-text"), app(card)) >= 4.5, `red text on ${card}`);
    }
  });

  await test("stock levels follow the restaurant's own alert level", () => {
    const at = (currentStock: number) => stockLevel({ currentStock, lowStockThreshold: 10 }).label;
    assert.deepEqual([0, 5, 6, 10, 11].map(at), ["Out of Stock", "Critical", "Low Stock", "Low Stock", "In Stock"]);
    assert.equal(stockLevel({ currentStock: 1, lowStockThreshold: 0 }).label, "In Stock");
  });

  await test("order numbers keep the part that identifies them", () => {
    assert.deepEqual(
      ["ORD-20261222-MV6GXB", "QR-20261222-AB12", "OD-7845", "20261222-"].map(shortOrderNumber),
      ["MV6GXB", "AB12", "OD-7845", "20261222-"]
    );
  });

  await test("order age is readable", () => {
    const now = Date.parse("2026-12-22T12:00:00Z");
    const ago = (min: number) => timeAgo(new Date(now - min * 60000).toISOString(), now);
    assert.deepEqual([0, 8, 125].map(ago), ["Just now", "8 min ago", "2 hr ago"]);
  });

  console.log(`\n${passed} passed, 0 failed`);
}

main().catch((err) => {
  console.error("FAIL", err);
  process.exit(1);
});
