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
});
