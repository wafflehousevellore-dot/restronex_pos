import { test, expect, type Page } from "@playwright/test";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle } from "../../helpers/network-idle";

const orders = (page: Page, outletId: string): Promise<any[]> =>
  page.evaluate(async (id) => (await fetch(`/api/orders?outletId=${id}`)).json(), outletId);
const payCash = (page: Page) => page.getByRole("button", { name: /Cash \(F9\)/i }).first().click();
const takeaway = (page: Page) => page.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();

test.describe("A bill on the till is the bill that is saved", () => {
  test("after a lost reply, neither a changed bill nor the next customer's bill is swallowed", async ({ browser }) => {
    test.setTimeout(120_000);
    const sb = await provisionSandboxTenant(browser, { prefix: "pos-lost" });
    try {
      const p = sb.ownerPage;
      const pizza = p.locator(`text="${sb.data.menu.margheritaName}"`).first();
      await gotoAppIdle(p, "/app/pos");
      await takeaway(p);
      await pizza.click();

      // The server saves the bill, but the till never hears back
      await p.route("**/api/orders", async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        await route.fetch();
        await route.abort("connectionreset");
      });
      await payCash(p);
      await expect(p.getByText("this bill may already be saved").first()).toBeVisible();
      await p.unroute("**/api/orders");
      const [saved] = await orders(p, sb.outlet1Id);

      // One more item, then pay again: the till says what was saved instead of claiming success
      await pizza.click();
      await payCash(p);
      await expect(p.getByText(`${saved.orderNumber} was already saved`).first()).toBeVisible();
      expect(await orders(p, sb.outlet1Id)).toHaveLength(1);

      // The next customer's bill is a sale of its own
      await p.getByTitle("Clear Cart").filter({ visible: true }).click();
      await p.getByRole("dialog").getByRole("button", { name: "Clear Cart", exact: true }).click();
      await pizza.click();
      await payCash(p);
      await expect.poll(async () => (await orders(p, sb.outlet1Id)).length).toBe(2);
    } finally {
      await sb.cleanup();
    }
  });

  test("a price change after the POS was opened refuses the bill, and a held bill gets the new price", async ({ browser }) => {
    test.setTimeout(120_000);
    const sb = await provisionSandboxTenant(browser, { prefix: "pos-price" });
    try {
      const p = sb.ownerPage;
      await gotoAppIdle(p, "/app/pos");
      await takeaway(p);
      await p.locator(`text="${sb.data.menu.margheritaName}"`).first().click();
      const changed = await p.evaluate(async () => {
        const r = await fetch("/api/tax", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ gstPct: 28 }),
        });
        return r.status;
      });
      expect(changed).toBe(200);
      await payCash(p);
      await expect(p.getByText("Prices or GST have changed").first()).toBeVisible();
      expect(await orders(p, sb.outlet1Id)).toHaveLength(0);

      await p.getByRole("button", { name: "Hold", exact: true }).first().click();
      await gotoAppIdle(p, "/app/pos");
      await p.getByRole("button", { name: /Held Orders/i }).click();
      await p.getByRole("button", { name: /Resume|Recall/i }).first().click();
      await payCash(p);
      await expect.poll(async () => (await orders(p, sb.outlet1Id)).map((o) => o.totalPaise)).toEqual([38272]);
    } finally {
      await sb.cleanup();
    }
  });

  test("the Tables page opens the POS on its table, and a failed check for an unpaid order blocks payment", async ({ browser, playwright }) => {
    test.setTimeout(120_000);
    const sb = await provisionSandboxTenant(browser, { prefix: "pos-table" });
    const guest = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
    try {
      const p = sb.ownerPage;
      const placed = await guest.post(`/api/qr/${sb.table1QrToken}`, {
        data: { items: [{ menuItemId: sb.pizzaItemId, quantity: 1 }], customerName: "QA Guest", idempotencyKey: `tbl-${sb.tag}` },
      });
      expect(placed.ok()).toBe(true);
      const { orderNumber } = await placed.json();

      await p.route("**/api/orders?orderId=*", (route) => route.abort("connectionreset"));
      await p.goto(`/app/pos?tableId=${sb.table1Id}`);
      await expect(p.getByText("has an unpaid order. Press pay to check again").first()).toBeVisible();
      await p.locator(`text="${sb.data.menu.margheritaName}"`).first().click();
      await payCash(p);
      await expect(p.getByText("Could not check whether").or(p.getByText("Checking this table")).first()).toBeVisible();
      expect(await orders(p, sb.outlet1Id)).toHaveLength(1);

      await p.unroute("**/api/orders?orderId=*");
      await p.goto(`/app/pos?tableId=${sb.table1Id}`);
      await expect(p.getByText(`Loaded existing order ${orderNumber}`)).toBeVisible();
    } finally {
      await guest.dispose();
      await sb.cleanup();
    }
  });

  test("a served order nobody paid for can be cancelled on the Orders page, but not once cash was taken", async ({ browser, playwright }) => {
    test.setTimeout(120_000);
    const sb = await provisionSandboxTenant(browser, { prefix: "pos-cancel" });
    const guest = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
    try {
      const p = sb.ownerPage;
      const placed = await guest.post(`/api/qr/${sb.table1QrToken}`, {
        data: { items: [{ menuItemId: sb.pizzaItemId, quantity: 1 }], customerName: "QA Guest", idempotencyKey: `cxl-${sb.tag}` },
      });
      expect(placed.ok()).toBe(true);
      const { orderId, orderNumber } = await placed.json();
      const saved = () => p.evaluate(async (id) => (await fetch(`/api/orders?orderId=${id}`)).json(), orderId);
      for (const status of ["ACCEPTED", "PREPARING", "READY", "SERVED"]) {
        const code = await p.evaluate(
          async (body) =>
            (await fetch("/api/orders", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).status,
          { orderId, status },
        );
        expect(code, status).toBe(200);
      }

      await gotoAppIdle(p, "/app/orders");
      await p.getByText(orderNumber).filter({ visible: true }).first().click();
      await p.getByRole("button", { name: "Cancel", exact: true }).filter({ visible: true }).click();
      await p.getByRole("button", { name: "Confirm Cancellation" }).click();
      await expect.poll(async () => (await saved()).status).toBe("CANCELLED");
      await expect(p.getByText(/^Cancelled: /).filter({ visible: true })).toBeVisible();

      // A paid bill is refunded, not cancelled here
      await gotoAppIdle(p, "/app/pos");
      await takeaway(p);
      await p.locator(`text="${sb.data.menu.margheritaName}"`).first().click();
      await payCash(p);
      await expect.poll(async () => (await orders(p, sb.outlet1Id)).length).toBe(2);
      const bill = (await orders(p, sb.outlet1Id)).find((o) => o.isPaid);
      await gotoAppIdle(p, "/app/orders");
      await p.getByText(bill.orderNumber).filter({ visible: true }).first().click();
      await expect(p.getByText("Ordered Items (1)")).toBeVisible();
      await expect(p.getByRole("button", { name: "Cancel", exact: true }).filter({ visible: true })).toHaveCount(0);
    } finally {
      await guest.dispose();
      await sb.cleanup();
    }
  });
});
