/**
 * Installable app: manifest, icons, service worker rules, theme defaults and phone-screen helpers.
 *   npx tsx scripts/test-pwa-app.ts
 */
import { FIRST_LOAD_RECOVERY_SCRIPT, isPageLoadError, nextReloadLog } from "../src/lib/page-load-error";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import sharp from "sharp";
import manifest from "../src/app/manifest";
import { detectInstallGuide } from "../src/lib/pwa-install";
import { APP_THEME_COLOR, THEME_INIT_SCRIPT, THEME_VERSION, getScreenKind, resolveAppMode } from "../src/lib/app-theme";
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
function loadWorker(build = "100", fetchFile: () => Promise<unknown> = async () => ({ status: 200, clone: () => "copy" })) {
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
    fetch: fetchFile,
    setTimeout: (done: () => void) => setTimeout(done, 0),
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
    assert.equal(m.background_color, "#111318");
    assert.equal(m.theme_color, "#111318");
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

  await test("a file that fails to download is asked for again, but not for ever", async () => {
    for (const [failures, saved] of [[0, true], [2, true], [3, true], [99, false]] as const) {
      let asked = 0;
      const w = loadWorker("100", async () => {
        if (asked++ < failures) throw new TypeError("Failed to fetch");
        return { status: 200, clone: () => "copy" };
      });
      w.request("/_next/static/chunks/a.js");
      await new Promise((r) => setTimeout(r, 40));
      assert.equal([...w.stores.values()].some((s) => s.has("/_next/static/chunks/a.js")), saved, `${failures} failures`);
      assert.equal(asked, Math.min(failures + 1, 4));
    }
  });

  await test("only a failed download counts as an internet problem, and reloads are limited", () => {
    assert.ok(isPageLoadError(new Error("Loading chunk 6732 failed. (error: https://x.test/_next/static/chunks/a.js)")));
    assert.ok(isPageLoadError(new Error("Loading CSS chunk 12 failed.")));
    assert.ok(isPageLoadError(Object.assign(new Error("x"), { name: "ChunkLoadError" })));
    for (const e of [new Error("Cannot read properties of undefined"), new Error("Failed to fetch"), null, undefined]) assert.ok(!isPageLoadError(e));
    let log: string | null = null;
    for (let i = 0; i < 3; i++) assert.ok((log = nextReloadLog(log, 1000 + i)));
    assert.equal(nextReloadLog(log, 2000), null);
    assert.ok(nextReloadLog(log, 200_000), "allowed again later");
    assert.ok(nextReloadLog("broken", 1));
  });

  await test("while a page first opens, only our own failed files start a reload, at most three times", async () => {
    const run = async (target: object, opts: { afterLoad?: boolean; siteUp?: boolean; saved?: string | null } = {}) => {
      const on: Record<string, (e?: unknown) => void> = {};
      const el = () => ({ setAttribute() {}, appendChild() {}, textContent: "" });
      let reloads = 0;
      let shown = 0;
      let saved = opts.saved ?? null;
      vm.runInNewContext(FIRST_LOAD_RECOVERY_SCRIPT, {
        window: { addEventListener: (t: string, h: any) => (on[t] = h) },
        document: { createElement: el, documentElement: { appendChild: () => shown++ } },
        location: { origin: "https://x.test", reload: () => reloads++ },
        sessionStorage: { getItem: () => saved, setItem: (_: string, v: string) => (saved = v) },
        fetch: async () => { if (opts.siteUp === false) throw new TypeError("down"); return { ok: true }; },
        setTimeout: (f: () => void, ms: number) => (ms === 1000 ? setTimeout(f, 0) : 0),
      });
      if (opts.afterLoad) on.load();
      on.error({ target });
      on.error({ target });
      await new Promise((r) => setTimeout(r, 15));
      return { reloads, shown, saved };
    };
    const ours = { tagName: "SCRIPT", src: "https://x.test/_next/static/chunks/a.js" };
    const first = await run(ours);
    assert.deepEqual([first.reloads, first.shown], [1, 1]);
    assert.deepEqual([(await run(ours, { afterLoad: true })).shown, (await run(ours, { siteUp: false })).reloads], [0, 0]);
    for (const other of [{ tagName: "SCRIPT", src: "https://pay.test/a.js" }, { tagName: "IMG", src: "https://x.test/_next/static/a.png" }, {}]) assert.equal((await run(other)).shown, 0);
    let saved: string | null = null;
    let total = 0;
    for (let i = 0; i < 5; i++) { const r = await run(ours, { saved }); saved = r.saved; total += r.reloads; }
    assert.equal(total, 3);
    assert.equal(nextReloadLog(saved, Date.now()), null, "both limits agree");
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

  await test("everything is dark unless the user chose otherwise since the redesign; the website is separate", () => {
    assert.equal(resolveAppMode(null), "DARK");
    assert.equal(resolveAppMode({ mode: "LIGHT", updatedAt: new Date(0).toISOString() }), "DARK");
    const saved = { mode: "LIGHT", updatedAt: "2026-12-01T00:00:00Z" };
    assert.equal(resolveAppMode(saved), "DARK", "a light choice from the old design no longer counts");
    assert.equal(resolveAppMode({ ...saved, themeVersion: THEME_VERSION - 1 }), "DARK");
    assert.equal(resolveAppMode({ ...saved, themeVersion: THEME_VERSION }), "LIGHT");
    assert.equal(getScreenKind("/app/pos"), "app");
    for (const p of ["/owner/login", "/staff/login", "/sign-in", "/sign-up", "/platform/tenants"]) {
      assert.equal(getScreenKind(p), "app", p);
    }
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
    const chosen = (mode: string, themeVersion?: number) => ({
      restronex_appearance: JSON.stringify({ mode, updatedAt: "2026-12-01T00:00:00Z", themeVersion }),
    });
    assert.equal(run("/app/pos", {}, false), "app:dark");
    assert.equal(run("/app/pos", { restronex_appearance: "{broken" }, false), "app:dark");
    assert.equal(run("/app/pos", chosen("LIGHT"), false), "app:dark", "old light choice");
    assert.equal(run("/app/pos", chosen("LIGHT", THEME_VERSION), true), "app:light");
    assert.equal(run("/app/pos", chosen("SYSTEM", THEME_VERSION), false), "app:light");
    assert.equal(run("/", {}, false), "site:dark");
    assert.equal(run("/", chosen("LIGHT", THEME_VERSION), false), "site:dark");
    assert.equal(run("/", { "restronex-theme": "light" }, false), "site:dark", "old light choice");
    assert.equal(run("/", { "restronex-theme-v2": "light" }, false), "site:light");
  });

  await test("no component brings its own colours", () => {
    const files = fs
      .readdirSync(path.join(ROOT, "src"), { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !f.startsWith("generated"));
    assert.ok(files.length > 200);
    // Tailwind's own palette (bg-green-600), arbitrary hex classes (text-[#16845B]) and plain white cards
    const fixed =
      /\b(?:bg|text|border|ring|from|via|to|fill|stroke|divide|outline|shadow|accent)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}|\[#[0-9A-Fa-f]{3,8}\])|\bbg-white(?![/\w-])/g;
    const found: string[] = [];
    for (const f of files) {
      read(path.join("src", f)).split("\n").forEach((line, i) => {
        // Codes are scanned from white paper; the logo tile matches the logo picture
        if (line.includes("data-paper") || f === path.join("components", "Logo.tsx")) return;
        for (const hit of line.match(fixed) ?? []) found.push(`${f}:${i + 1} ${hit}`);
      });
    }
    assert.deepEqual(found, []);
  });

  await test("the palette is the one in the design brief, and every text shade is readable in both themes", () => {
    const css = read("src/app/globals.css");
    const palette = (selector: string) => {
      const block = css.slice(css.indexOf(`\n${selector} {`)).split("\n}")[0];
      return (name: string) => (new RegExp(`--${name}: (#[0-9A-Fa-f]{6});`).exec(block) ?? new RegExp(`--${name}: (#[0-9A-Fa-f]{6});`).exec(css))![1];
    };
    const light = (hex: string) =>
      [1, 3, 5]
        .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const dark = palette(":root");
    const brief = {
      background: "#111318", "surface-secondary": "#181B22", surface: "#20232B", "surface-elevated": "#272B35",
      primary: "#FF574F", "primary-hover": "#E84943", foreground: "#FFFFFF", "muted-foreground": "#A1A1AA",
    };
    for (const [name, hex] of Object.entries(brief)) assert.equal(dark(name).toUpperCase(), hex, name);
    assert.equal(APP_THEME_COLOR, dark("background"));
    for (const theme of [dark, palette('html[data-theme="light"]')]) {
      for (const button of ["primary", "primary-hover"]) {
        assert.ok(contrast(theme("primary-foreground"), theme(button)) >= 4.5, `text on ${button}`);
      }
      for (const card of ["background", "surface", "surface-secondary", "surface-elevated"]) {
        for (const text of ["foreground", "muted-foreground", "primary-text", "success-text", "warning-text", "destructive-text", "info-text", "violet-text"]) {
          assert.ok(contrast(theme(text), theme(card)) >= 4.5, `${text} on ${card}`);
        }
      }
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
