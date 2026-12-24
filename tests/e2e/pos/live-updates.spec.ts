import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures/restronex.fixture";
import { signInWithClerkTicket } from "../../helpers/clerk";
import { gotoAppIdle } from "../../helpers/network-idle";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

/**
 * Two devices of one restaurant and one of another. Needs a server with live updates set up
 * (NEXT_PUBLIC_SUPABASE_URL and key of a test project, INVOICE_SIGNING_SECRET).
 */
const order = (page: Page, outletId: string, menuItemId: string, name: string) =>
  page.evaluate(
    async ({ outletId, menuItemId, name }) => {
      const r = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outletId, type: "TAKEAWAY", paymentMethod: "CASH", items: [{ menuItemId, name, quantity: 1, unitPricePaise: 29900 }] }),
      });
      return { status: r.status, ...(await r.json()) };
    },
    { outletId, menuItemId, name }
  );

test("what one device saves shows on the others at once, and never in another restaurant", async ({ browser }) => {
  test.setTimeout(300_000);
  const [a, b] = await Promise.all([provisionSandboxTenant(browser, { prefix: "live-a" }), provisionSandboxTenant(browser, { prefix: "live-b" })]);
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const phone = await phoneCtx.newPage();
  try {
    const live = await a.ownerPage.evaluate(async () => (await fetch("/api/live")).json());
    test.skip(!live.enabled, "live updates are not set up on this server");
    const other = await b.ownerPage.evaluate(async () => (await fetch("/api/live")).json());
    expect(live.topics.some((t: string) => other.topics.includes(t))).toBe(false);

    await signInWithClerkTicket(phone, a.ownerClerk.id, "/app/dashboard");
    const joined = (page: Page) => page.waitForEvent("websocket", { predicate: (w) => w.url().includes("/realtime/v1") });
    const [ws] = await Promise.all([joined(phone), gotoAppIdle(phone, "/app/kitchen")]);
    const [wsB] = await Promise.all([joined(b.ownerPage), gotoAppIdle(b.ownerPage, "/app/kitchen")]);
    const heardB: string[] = [];
    wsB.on("framereceived", (f) => String(f.payload).includes("changed") && heardB.push(String(f.payload)));
    const [wsPos] = await Promise.all([joined(a.ownerPage), gotoAppIdle(a.ownerPage, "/app/pos")]);
    expect(ws && wsPos).toBeTruthy();
    await phone.waitForTimeout(2500); // channels joined

    // Orders from the till to the kitchen phone, timed from the moment the server had saved them
    const times: number[] = [];
    for (let i = 0; i < 12; i++) {
      const saved = await order(a.ownerPage, a.outlet1Id, a.pizzaItemId, a.data.menu.margheritaName);
      expect(saved.status, JSON.stringify(saved)).toBeLessThan(300);
      const from = Date.now();
      await expect(phone.locator("body")).toContainText(saved.orderNumber, { timeout: 8000 });
      times.push(Date.now() - from);
      await phone.waitForTimeout(1100);
    }
    times.sort((x, y) => x - y);
    console.log(`[live] kitchen phone shows an order after: median ${times[6]} ms, slowest of 12 ${times[11]} ms`);
    test.info().annotations.push({ type: "live-ms", description: times.join(",") });
    expect(times[11]).toBeLessThan(4000); // far below the 20 s timed refresh
    expect(heardB).toEqual([]);

    // The other way: a price changed on the phone reaches the open POS, and its bill stays
    const drink = a.data.menu.coffeeName;
    await a.ownerPage.locator(`text="${drink}"`).first().click();
    await phone.evaluate(
      async ({ id }) => {
        await fetch("/api/menu", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "bulk_stock", itemIds: [id], isSoldOut: true }) });
      },
      { id: a.beverageItemId }
    );
    await a.ownerPage.getByText("In Stock Only", { exact: false }).first().waitFor({ state: "attached" }).catch(() => {});
    await expect.poll(async () => (await a.ownerPage.evaluate(async () => (await fetch("/api/pos/catalog")).json())).items.find((i: any) => i.id === a.beverageItemId)?.isSoldOut).toBe(true);
    await expect(a.ownerPage.getByRole("button", { name: new RegExp(drink) })).toHaveCount(0, { timeout: 4000 });
    await expect(a.ownerPage.getByText(/Current cart is empty/).first()).toBeHidden();

    // Offline on the kitchen phone: the order made meanwhile appears once it is back, exactly once
    await phoneCtx.setOffline(true);
    const missed = await order(a.ownerPage, a.outlet1Id, a.pizzaItemId, a.data.menu.margheritaName);
    await phone.waitForTimeout(1500);
    await expect(phone.locator("body")).not.toContainText(missed.orderNumber);
    await phoneCtx.setOffline(false);
    await expect(phone.locator("body")).toContainText(missed.orderNumber, { timeout: 6000 });
    await expect(phone.getByText(new RegExp(`${missed.orderNumber}(?!\\d)`))).toHaveCount(1);
  } finally {
    await phoneCtx.close();
    await a.cleanup();
    await b.cleanup();
  }
});
