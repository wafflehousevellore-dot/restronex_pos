import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle, waitForAppNetworkIdle } from "../../helpers/network-idle";

test.describe("C. Dashboard, Statistics, Navigation & Option Switching", () => {
  test("dashboard loads KPIs, date filters, outlet filter dropdown, and sidebar navigation", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, {
      prefix: "dash",
      createSecondaryOutlet: true,
    });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, outlet1Id, outlet2Id, table1Id, pizzaItemId, data } = sandbox;

      // Seed 1 settled order so KPIs are non-zero
      const orderRes = await ownerPage.evaluate(
        async ({ outletId, tableId, pizzaItemId, name }) => {
          const r = await fetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              outletId,
              type: "DINE_IN",
              tableId,
              paymentMethod: "CASH",
              items: [{ menuItemId: pizzaItemId, name, quantity: 1, unitPricePaise: 29900 }],
            }),
          });
          return r.status;
        },
        {
          outletId: outlet1Id,
          tableId: table1Id,
          pizzaItemId,
          name: data.menu.margheritaName,
        }
      );
      expect([200, 201]).toContain(orderRes);

      await gotoAppIdle(ownerPage, "/app/dashboard");
      await expect(ownerPage.locator("body")).toContainText(data.restaurantName);
      await expect(ownerPage.locator("body")).toContainText("1 orders");

      // Date filter pills (Today / Yesterday / 7 Days / 30 Days)
      await ownerPage.getByRole("button", { name: "7 Days", exact: true }).click();
      await expect(ownerPage).toHaveURL(/range=7d/);
      await ownerPage.getByRole("button", { name: "30 Days", exact: true }).click();
      await expect(ownerPage).toHaveURL(/range=30d/);
      await ownerPage.getByRole("button", { name: "Yesterday", exact: true }).click();
      await expect(ownerPage).toHaveURL(/range=yesterday/);
      await ownerPage.getByRole("button", { name: "Today", exact: true }).click();
      await expect(ownerPage).toHaveURL(/range=today/);

      // Dashboard outlet selector dropdown filters to secondary outlet (0 orders) & back
      const outletSelect = ownerPage.locator("select").filter({ hasText: "All Outlets" }).first();
      await outletSelect.selectOption(outlet2Id!);
      await expect(ownerPage).toHaveURL(new RegExp(`outletId=${outlet2Id}`));
      await expect(ownerPage.locator("body")).toContainText("0 orders");

      await outletSelect.selectOption("all");
      await expect(ownerPage).toHaveURL(/outletId=all/);
      await expect(ownerPage.locator("body")).toContainText("1 orders");

      // Sidebar navigation across core modules
      await ownerPage.getByRole("link", { name: /Products & Pricing/i }).click();
      await expect(ownerPage).toHaveURL(/\/app\/menu/);
      await ownerPage.getByRole("link", { name: /Dashboard/i }).first().click();
      await expect(ownerPage).toHaveURL(/\/app\/dashboard/);

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("header OutletSwitcher selection persists across page reload", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, {
      prefix: "oswitch",
      createSecondaryOutlet: true,
    });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, data } = sandbox;
      await gotoAppIdle(ownerPage, "/app/dashboard");

      // Open header OutletSwitcher dropdown and pick secondary outlet
      const headerTrigger = ownerPage.locator("header button", { hasText: data.primaryOutlet.name }).first();
      await expect(headerTrigger).toBeVisible();
      await headerTrigger.click();
      await ownerPage.locator("header button", { hasText: data.secondaryOutlet.name }).first().click();
      await waitForAppNetworkIdle(ownerPage);

      // Assert selected outlet stays selected in header after reload (detects AppLayout cookie omission)
      await expect(
        ownerPage.locator("header button", { hasText: data.secondaryOutlet.name }).first()
      ).toBeVisible();
      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });
});
