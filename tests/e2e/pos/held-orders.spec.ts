import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures/restronex.fixture";
import { signInWithClerkTicket } from "../../helpers/clerk";
import { gotoAppIdle } from "../../helpers/network-idle";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

const OLD_KEY = "restronex_pos_held_orders";

async function openHeld(page: Page) {
  await page.getByRole("button", { name: /Held Orders/i }).first().click();
  return page.getByRole("dialog").filter({ hasText: "Held Orders Queue" });
}

async function heldTabCount(page: Page, count: number) {
  await gotoAppIdle(page, "/app/orders");
  await expect(page.getByRole("button", { name: /^Held Orders/ }).first()).toHaveText(new RegExp(`Held Orders\\s*${count}$`));
}

test.describe("E2. Held bills stay with their restaurant and outlet", () => {
  test("two restaurants on one browser never see each other's held bills", async ({ browser }) => {
    test.setTimeout(240_000);
    const [a, b] = await Promise.all([
      provisionSandboxTenant(browser, { prefix: "held-a", createSecondaryOutlet: true }),
      provisionSandboxTenant(browser, { prefix: "held-b" }),
    ]);
    const page = a.ownerPage;
    // Signing out removes the cookies; what POS stored in the browser stays
    const signInAs = async (clerkId: string) => {
      await a.ownerCtx.clearCookies();
      await signInWithClerkTicket(page, clerkId, "/app/dashboard");
    };
    const item = a.data.menu.margheritaName; // both test restaurants sell it, under different IDs

    try {
      // Bills held before this change: one provably A's (its menu item and its table), one B's, one unknown
      const old = (id: string, menuItemId: string, tableId?: string) => ({
        id, label: `Old ${id}`, orderType: "DINE_IN", tableId, heldAt: "10:00 am", totalPaise: 29900,
        customerName: `Customer ${id}`, customerPhone: "9000000000",
        cart: [{
          cartItemId: `c-${id}`, menuItemId, name: item, quantity: 1, unitPricePaise: 29900,
          selectedAddons: [], effectiveUnitPricePaise: 29900, totalPaise: 29900,
        }],
      });
      await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
        OLD_KEY,
        JSON.stringify([old("of-a", a.pizzaItemId, a.table1Id), old("of-b", b.pizzaItemId), old("unknown", "no-such-item")]),
      ]);

      // Restaurant A holds a bill
      await gotoAppIdle(page, "/app/pos");
      await page.locator(`text="${item}"`).first().click();
      await page.getByPlaceholder(/Customer (Phone|Mobile)/).first().fill("9811122233");
      await page.getByRole("button", { name: "Hold", exact: true }).first().click();
      await expect(page.locator("body")).toContainText("Current cart is empty");
      let held = await openHeld(page);
      await expect(held).toContainText("2 orders parked");
      await expect(held).toContainText("Old of-a");
      await expect(held).not.toContainText("Old of-b");
      await expect(held).not.toContainText("Old unknown");
      await expect(held).toContainText("2 older held bills on this device");
      await page.keyboard.press("Escape");

      // A's other outlet has its own list
      const outlet = page.locator("select").filter({ has: page.locator(`option[value="${a.outlet2Id}"]`) }).locator("visible=true").first();
      await outlet.selectOption(a.outlet2Id!);
      held = await openHeld(page);
      await expect(held).toContainText("No held orders");
      await page.keyboard.press("Escape");
      await heldTabCount(page, 2);

      // Restaurant B signs in on the same browser: only its own old bill
      await signInAs(b.ownerClerk.id);
      await heldTabCount(page, 0);
      await gotoAppIdle(page, "/app/pos");
      await expect(page.locator("body")).toContainText(b.data.primaryOutlet.name);
      held = await openHeld(page);
      await expect(held).toContainText("1 order parked");
      await expect(held).toContainText("Old of-b");
      await expect(held).not.toContainText("Old of-a");
      await page.keyboard.press("Escape");
      await heldTabCount(page, 1);

      // Back to A: both bills are still there, and resuming gives the bill back
      await signInAs(a.ownerClerk.id);
      await gotoAppIdle(page, "/app/pos");
      held = await openHeld(page);
      await expect(held).toContainText("2 orders parked");
      await held.getByRole("button", { name: "Resume" }).last().click();
      await expect(page.getByPlaceholder(/Customer (Phone|Mobile)/).first()).toHaveValue("9811122233");
      await expect(page.locator("body")).toContainText("₹299.00");
      held = await openHeld(page);
      await expect(held).toContainText("1 order parked");

      // The bill nobody can prove is theirs was never deleted
      const left = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "[]"), OLD_KEY);
      expect(left.map((o: { id: string }) => o.id)).toEqual(["unknown"]);
    } finally {
      await a.cleanup();
      await b.cleanup();
    }
  });

  test("dine-in, takeaway and delivery bills keep their own type, table and customer", async ({ browser }) => {
    test.setTimeout(300_000);
    const [a, b] = await Promise.all([
      provisionSandboxTenant(browser, { prefix: "types-a" }),
      provisionSandboxTenant(browser, { prefix: "types-b" }),
    ]);
    const page = a.ownerPage;
    const signInAs = async (clerkId: string) => {
      await a.ownerCtx.clearCookies();
      await signInWithClerkTicket(page, clerkId, "/app/dashboard");
      await gotoAppIdle(page, "/app/pos");
    };
    const item = a.data.menu.margheritaName;
    const phone = page.getByPlaceholder(/Customer (Phone|Mobile)/).first();
    const table = page.locator("select").filter({ hasText: "Select Table" }).locator("visible=true").first();
    const type = (name: string) => page.getByRole("button", { name, exact: true }).first();
    const addItem = () => page.locator(`text="${item}"`).first().click();
    const emptied = () => expect(page.locator("body")).toContainText("Current cart is empty");
    const hold = async () => {
      await page.getByRole("button", { name: "Hold", exact: true }).first().click();
      await emptied();
    };
    const resume = async (label: string) => {
      const held = await openHeld(page);
      await held.locator("div.rounded-2xl").filter({ hasText: label }).getByRole("button", { name: "Resume" }).click();
      await expect(held).toBeHidden();
    };
    const holdOneOfEach = async (tableId: string, digit: string) => {
      await addItem();
      await table.selectOption(tableId);
      await phone.fill(`98000000${digit}1`);
      await hold();
      // A table picked before the bill became a takeaway must not stay with it
      await addItem();
      await table.selectOption(tableId);
      await type("TAKEAWAY").click();
      await hold();
      await addItem();
      await type("DELIVERY").click();
      await phone.fill(`98000000${digit}3`);
      await hold();
      await type("DINE IN").click();
    };

    try {
      await gotoAppIdle(page, "/app/pos");
      await holdOneOfEach(a.table1Id, "1");

      await signInAs(b.ownerClerk.id);
      await expect(await openHeld(page)).toContainText("No held orders");
      await page.keyboard.press("Escape");
      await holdOneOfEach(b.table1Id, "2");
      const heldByB = await openHeld(page);
      await expect(heldByB).toContainText("3 orders parked");
      await page.keyboard.press("Escape");

      await signInAs(a.ownerClerk.id);
      const held = await openHeld(page);
      for (const text of ["3 orders parked", "DINE IN", "TAKEAWAY", "DELIVERY"]) await expect(held).toContainText(text);
      await page.keyboard.press("Escape");

      // Dine-in: its table and customer come back, and the server accepts the bill for this outlet
      await resume("DINE IN");
      await expect(table).toHaveValue(a.table1Id);
      await expect(phone).toHaveValue("9800000011");

      // Resuming another bill must not throw this one away
      await resume("TAKEAWAY");
      await expect(page.locator("body")).toContainText("Hold or finish the current bill first");
      await expect(phone).toHaveValue("9800000011");
      const pay = async () => {
        const reply = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/orders" && r.request().method() === "POST");
        await page.getByRole("button", { name: /Cash \(F9\)/i }).first().click();
        const r = await reply;
        expect([200, 201]).toContain(r.status());
        const sent = r.request().postDataJSON();
        await page.getByRole("button", { name: "Start New Order" }).click();
        return sent;
      };
      expect(await pay()).toMatchObject({ type: "DINE_IN", outletId: a.outlet1Id, tableId: a.table1Id });
      await emptied();

      // Takeaway without a customer: details left on the screen are not attached to it
      await table.selectOption(a.table1Id);
      await phone.fill("9899999999");
      await resume("TAKEAWAY");
      await expect(phone).toHaveValue("");
      const takeaway = await pay();
      expect(takeaway.type).toBe("TAKEAWAY");
      expect(takeaway.tableId).toBeUndefined();
      expect(takeaway.customerPhone).toBeUndefined();
      await emptied();

      await resume("DELIVERY");
      await expect(phone).toHaveValue("9800000013");
      const delivery = await pay();
      expect(delivery).toMatchObject({ type: "DELIVERY", outletId: a.outlet1Id });
      expect(delivery.tableId).toBeUndefined();

      // Restaurant B still has all three
      await signInAs(b.ownerClerk.id);
      await expect(await openHeld(page)).toContainText("3 orders parked");
    } finally {
      await a.cleanup();
      await b.cleanup();
    }
  });
});
