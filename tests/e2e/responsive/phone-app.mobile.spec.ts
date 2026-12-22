import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { gotoAppIdle } from "../../helpers/network-idle";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

/** Stands in for Chrome's own event, which headless browsers do not fire. */
async function offerInstall(page: Page) {
  await page.evaluate(() => {
    const e = new Event("beforeinstallprompt", { cancelable: true }) as Event & Record<string, unknown>;
    const w = window as unknown as Record<string, unknown>;
    w.__prompts = 0;
    e.prompt = async () => void (w.__prompts = (w.__prompts as number) + 1);
    e.userChoice = Promise.resolve({ outcome: "accepted", platform: "web" });
    window.dispatchEvent(e);
    w.__bannerSuppressed = e.defaultPrevented;
  });
}

async function expectNoSidewaysScroll(page: Page, where: string) {
  const o = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(o[0], `${where} scrolls sideways`).toBeLessThanOrEqual(o[1] + 1);
}

test.describe("Installable phone app", () => {
  test("@mobile Install App opens the browser's prompt and disappears once installed", async ({ page }) => {
    await page.goto("/", { waitUntil: "load" });
    const buttons = page.getByRole("button", { name: /^Install App/ });
    await expect(buttons.first()).toBeVisible();
    await offerInstall(page);
    expect(await page.evaluate(() => (window as any).__bannerSuppressed)).toBe(true);

    await buttons.first().click();
    expect(await page.evaluate(() => (window as any).__prompts)).toBe(1);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(buttons).toHaveCount(0);
    await page.reload({ waitUntil: "load" });
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(buttons).toHaveCount(0);

    // Uninstalled later: Chrome offers the prompt again, so the button must come back
    await offerInstall(page);
    await expect(buttons.first()).toBeVisible();
  });

  test("@mobile iPhone visitors get Add to Home Screen steps, with no app-store links", async ({ browser }, testInfo) => {
    const ctx = await browser.newContext({ userAgent: IPHONE, viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await ctx.newPage();
    try {
      await page.goto("/", { waitUntil: "load" });
      await page.getByRole("button", { name: /^Install App/ }).first().click();
      const dialog = page.getByRole("dialog", { name: "Install RestroNex" });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("Add to Home Screen");
      await expect(dialog).not.toContainText(/android|apk|play store/i);
      await page.screenshot({ path: testInfo.outputPath("install-iphone.png") });
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('a[href*="play.google.com"], a[href*="apps.apple.com"]')).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });

  test("@mobile Install App is reachable at every width without sideways scrolling", async ({ browser }, testInfo) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      for (const width of [320, 360, 430, 768, 1100, 1280, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto("/", { waitUntil: "load" });
        const button = page.locator("header").getByRole("button", { name: /^Install App/ }).first();
        await expect(button, `${width}px`).toBeVisible();
        const box = (await button.boundingBox())!;
        expect(box.x + box.width, `${width}px`).toBeLessThanOrEqual(width);
        await expectNoSidewaysScroll(page, `Website at ${width}px`);
        if (width === 320 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`website-${width}.png`) });
      }
    } finally {
      await ctx.close();
    }
  });

  test("@mobile opening the installed app signed out leads to the dark sign-in screen", async ({ page, diagnostics }, testInfo) => {
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await gotoAppIdle(page, "/app/launch");
      await expect(page).toHaveURL(/\/owner\/login\?next=/);
      await expect(page.getByRole("heading", { name: "Welcome Back" })).toBeVisible();
      await expect(page.locator('input[name="identifier"]')).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(17, 19, 24)");
      await expectNoSidewaysScroll(page, `Sign-in at ${width}px`);
      await page.screenshot({ path: testInfo.outputPath(`signin-${width}.png`), fullPage: true });
    }
    await assertNoUnexpectedBrowserErrors(diagnostics);
  });

  test("@mobile Chrome accepts the manifest and icons as installable", async ({ page }) => {
    await page.goto("/", { waitUntil: "load" });
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    const cdp = await page.context().newCDPSession(page);
    const { errors, data } = await cdp.send("Page.getAppManifest");
    expect(errors).toEqual([]);
    expect(JSON.parse(data!)).toMatchObject({ id: "/app/pos", start_url: "/app/launch", display: "standalone" });
    const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
    // Test windows are private ones, where Chrome never installs apps; anything else is a real fault
    expect(installabilityErrors.map((e) => e.errorId).filter((id) => id !== "in-incognito")).toEqual([]);
  });

  test("@mobile offline: public pages explain it, billing pauses and the cart is kept", async ({ browser }) => {
    test.setTimeout(180_000);
    const sb = await provisionSandboxTenant(browser, { prefix: "offline" });
    const page = sb.ownerPage;
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoAppIdle(page, "/app/pos");
      await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
      await page.locator("main button").filter({ hasText: sb.data.menu.margheritaName }).first().click();
      const cartBar = page.getByRole("button", { name: /^View Cart: 1 item,/ });
      await expect(cartBar).toBeVisible();

      await sb.ownerCtx.setOffline(true);
      await expect(page.getByText("Internet connection lost")).toBeVisible();
      await cartBar.click();
      await page.getByRole("button", { name: "Pay Cash" }).click();
      await page.waitForTimeout(3_000);
      await expect(page.locator("body")).not.toContainText("completed & KOT dispatched");
      // Holding needs no connection, so the bill can be kept until it is back
      await page.getByRole("button", { name: "Hold", exact: true }).locator("visible=true").first().click();
      expect(
        await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("restronex_pos_held_orders:")).length)
      ).toBe(1);

      await page.goto("/pricing");
      await expect(page.getByRole("heading", { name: "Device is Offline" })).toBeVisible();
      // Signed-in pages are never answered from this device
      expect(await page.goto("/app/orders").then(() => "answered", () => "not answered")).toBe("not answered");

      await sb.ownerCtx.setOffline(false);
      await gotoAppIdle(page, "/app/pos");
      expect(await page.evaluate(async () => (await (await fetch("/api/orders?limit=5")).json()).length)).toBe(0);
    } finally {
      await sb.ownerCtx.setOffline(false);
      await sb.cleanup();
    }
  });

  test("@mobile a new release waits for Update & Reload, then replaces the old cache", async ({ browser, baseURL }) => {
    // Same site behind a small proxy, so the test can "deploy" by changing only sw-version.js
    let release = "release-one";
    const target = new URL(baseURL!);
    const proxy = http.createServer((req, res) => {
      if (req.url === "/sw-version.js") {
        res.writeHead(200, { "content-type": "application/javascript", "cache-control": "no-cache" });
        return void res.end(`self.RESTRONEX_BUILD=${JSON.stringify(release)};`);
      }
      const up = http.request(
        { host: target.hostname, port: target.port, path: req.url, method: req.method, headers: req.headers },
        (r) => {
          res.writeHead(r.statusCode!, r.headers);
          r.pipe(res);
        }
      );
      up.on("error", () => res.destroy());
      req.pipe(up);
    });
    await new Promise<void>((r) => proxy.listen(0, r));
    const origin = `http://localhost:${(proxy.address() as AddressInfo).port}`;
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    const cacheNames = () => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith("restronex-")));
    try {
      await page.goto(origin, { waitUntil: "load" });
      await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
      expect(await cacheNames()).toEqual(["restronex-static-v2-release-one"]);
      const banner = page.getByRole("button", { name: /Update & Reload/ });
      await expect(banner).toHaveCount(0);

      release = "release-two";
      await page.evaluate(async () => void (await (await navigator.serviceWorker.getRegistration())!.update()));
      await expect(banner).toBeVisible();
      await page.evaluate(() => void ((window as any).__beforeUpdate = true));
      await banner.click();
      await page.waitForFunction(() => !(window as any).__beforeUpdate && Boolean(navigator.serviceWorker?.controller));
      await expect.poll(cacheNames).toEqual(["restronex-static-v2-release-two"]);
      await expect(banner).toHaveCount(0);
    } finally {
      await ctx.close();
      proxy.closeAllConnections();
      await new Promise((r) => proxy.close(r));
    }
  });

  test("@mobile Home, POS, Orders and Inventory show the restaurant's real data", async ({ browser, diagnostics }, testInfo) => {
    test.setTimeout(240_000);
    const sb = await provisionSandboxTenant(browser, { prefix: "phone", createSecondaryOutlet: true });
    try {
      const page = sb.ownerPage;
      diagnostics.attach(page);
      await page.setViewportSize({ width: 390, height: 844 });

      const seeded = await page.evaluate(
        async ({ outletId, tableId, menuItemId, name }) => {
          const send = async (url: string, method: string, body: unknown) => {
            const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
            return { status: r.status, body: await r.json() };
          };
          const stock = [];
          for (const [n, currentStock, lowStockThreshold] of [["Basmati Rice", 25, 5], ["Paneer", 4, 5], ["Fresh Cream", 2, 5], ["Saffron", 0, 5]] as const) {
            stock.push((await send("/api/inventory", "POST", { name: n, unit: "KG", currentStock, lowStockThreshold, costPerUnitPaise: 1000, outletId })).status);
          }
          const order = await send("/api/orders", "POST", {
            outletId, tableId, type: "DINE_IN", items: [{ menuItemId, name, quantity: 2, unitPricePaise: 29900 }],
          });
          const [latest] = await (await fetch("/api/orders?limit=5")).json();
          const patch = await send("/api/orders", "PATCH", { orderId: latest.id, status: "PREPARING" });
          // Counter bills are paid at once and free their table, so seat another party
          const table = await send("/api/tables", "PATCH", { tableId, status: "OCCUPIED" });
          return { stock, order: order.status, patch: patch.status, table: table.status, latest };
        },
        { outletId: sb.outlet1Id, tableId: sb.table1Id, menuItemId: sb.pizzaItemId, name: sb.data.menu.margheritaName }
      );
      expect(seeded.stock.every((s) => s === 200 || s === 201)).toBe(true);
      expect([200, 201]).toContain(seeded.order);
      expect(seeded.patch).toBe(200);
      expect(seeded.table).toBe(200);
      const total = new Intl.NumberFormat("en-IN").format(Math.floor(seeded.latest.totalPaise / 100));

      const nav = page.getByRole("navigation", { name: "Main" });
      const shoot = async (name: string) => {
        for (const width of [320, 390, 430]) {
          await page.setViewportSize({ width, height: 844 });
          await page.waitForTimeout(400);
          await expectNoSidewaysScroll(page, `${name} at ${width}px`);
          await page.screenshot({ path: testInfo.outputPath(`${name}-${width}.png`) });
        }
        await page.setViewportSize({ width: 390, height: 844 });
      };

      // The installed app opens on Home for a signed-in owner
      await gotoAppIdle(page, "/app/launch");
      await expect(page).toHaveURL(/\/app\/dashboard/);
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      const home = page.getByTestId("phone-home");
      await expect(home).toContainText(sb.data.restaurantName);
      await expect(home.getByRole("heading", { level: 1 })).toContainText(/Good (morning|afternoon|evening), /);
      await expect(home.getByRole("link", { name: /^Sales/ })).toContainText(total);
      await expect(home.getByRole("link", { name: /^Orders/ })).toContainText("1");
      await expect(home.getByRole("link", { name: /^Tables/ })).toContainText(/1 \/ \d+/);
      await expect(page.locator(".recharts-area-curve")).toBeVisible();
      await home.getByRole("button", { name: /^Alerts/ }).click();
      await expect(home).toContainText("1 ingredient out of stock");
      await home.getByRole("button", { name: /^Alerts/ }).click();
      await shoot("home");
      await home.getByRole("button", { name: "Week", exact: true }).click();
      await expect(page).toHaveURL(/range=7d/);

      // POS: find an item, add it, open the cart
      await nav.getByRole("link", { name: "POS", exact: true }).click();
      await page.waitForURL(/\/app\/pos/);
      await expect(page.getByRole("heading", { name: "POS", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Search menu" }).click();
      await page.getByPlaceholder(/Search items/).fill(sb.data.menu.margheritaName);
      const card = page.locator("main button").filter({ hasText: sb.data.menu.margheritaName }).first();
      await card.click();
      const customise = page.getByRole("button", { name: /Add to (Cart|Order)/i });
      if (await customise.isVisible().catch(() => false)) await customise.click();
      const cartBar = page.getByRole("button", { name: /^View Cart: 1 item,/ });
      await expect(cartBar).toBeVisible();
      const bar = (await cartBar.boundingBox())!;
      expect(bar.y + bar.height).toBeLessThanOrEqual((await nav.boundingBox())!.y);
      await page.getByRole("button", { name: "Search menu" }).click();
      await shoot("pos");
      await cartBar.click();
      await expect(page.getByRole("button", { name: "Pay Cash" })).toBeEnabled();
      await page.waitForTimeout(500); // slide-up animation
      await page.screenshot({ path: testInfo.outputPath("pos-cart-390.png") });

      // Orders: opens on Running, moves with the order's status
      await gotoAppIdle(page, "/app/orders");
      const list = page.getByTestId("phone-orders");
      await expect(page.getByRole("button", { name: "Running (1)" })).toHaveAttribute("aria-pressed", "true");
      await expect(list).toContainText(`#${seeded.latest.orderNumber.split("-").pop()}`);
      await expect(list).toContainText("Preparing");
      await expect(list).toContainText("2 items");
      await shoot("orders");
      await page.getByRole("button", { name: "Ready (0)" }).click();
      await expect(page.getByText("No orders here for this period.")).toBeVisible();
      await page.getByRole("button", { name: "Running (1)" }).click();
      await list.getByRole("button").first().click();
      await expect(page.locator("body")).toContainText(sb.data.menu.margheritaName);

      // Inventory: badges come from each item's own alert level; Add Stock updates the count
      await gotoAppIdle(page, "/app/inventory");
      const stock = page.getByTestId("phone-stock");
      for (const [name, badge] of [["Basmati Rice", "In Stock"], ["Paneer", "Low Stock"], ["Fresh Cream", "Critical"], ["Saffron", "Out of Stock"]]) {
        await expect(stock.getByRole("listitem").filter({ hasText: name })).toContainText(badge);
      }
      await shoot("inventory");
      await page.getByRole("button", { name: "Add Stock", exact: true }).click();
      await expect(page.locator("form").filter({ has: page.locator('input[type="number"]') })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("add-stock-390.png") });
      await page.keyboard.press("Escape");
      await gotoAppIdle(page, "/app/inventory?tab=IN_OUT");
      await expect(page.getByTestId("phone-movements")).toContainText("Basmati Rice");
      await shoot("in-out");

      // Privacy: after all that, nothing signed-in is in the offline cache
      const cached = await page.evaluate(async () => {
        const urls: string[] = [];
        for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) urls.push(new URL(r.url).pathname);
        return urls;
      });
      expect(cached.filter((p) => !/^\/(_next\/static\/|images\/|[\w-]+\.(png|ico|webmanifest)$)/.test(p))).toEqual([]);

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sb.cleanup();
    }
  });
});
