import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle, reloadAppIdle } from "../../helpers/network-idle";

test.describe("F. Kitchen Display System (KDS)", () => {
  test("new POS order generates KOT and progresses through ACCEPT -> PREPARING -> READY -> COMPLETED", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "kds" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, outlet1Id, table1Id, pizzaItemId, data } = sandbox;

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
          return await r.json();
        },
        { outletId: outlet1Id, tableId: table1Id, pizzaItemId, name: data.menu.margheritaName }
      );
      expect(orderRes.orderNumber).toMatch(/^ORD-/);

      await gotoAppIdle(ownerPage, "/app/kitchen");
      await expect(ownerPage.locator("body")).toContainText(orderRes.orderNumber);
      await expect(ownerPage.locator("body")).toContainText(data.menu.margheritaName);

      // ACCEPT KOT -> PREPARING -> MARK READY -> COMPLETE
      const acceptBtn = ownerPage.getByRole("button", { name: /ACCEPT KOT/i }).first();
      await acceptBtn.click();

      const startPrepOrReady = ownerPage.getByRole("button", { name: /START COOKING|MARK READY/i }).first();
      await expect(startPrepOrReady).toBeVisible();
      if ((await startPrepOrReady.innerText()).toUpperCase().includes("START COOKING")) {
        await startPrepOrReady.click();
      }

      const readyBtn = ownerPage.getByRole("button", { name: /MARK READY/i }).first();
      await expect(readyBtn).toBeVisible();
      await readyBtn.click();

      const completeBtn = ownerPage.getByRole("button", { name: /Bump Ticket/i }).first();
      await expect(completeBtn).toBeVisible();
      await completeBtn.click();

      // Completed drawer shows bumped ticket
      await ownerPage.getByRole("button", { name: /Completed \(1\)/i }).click();
      await expect(ownerPage.locator("body")).toContainText(orderRes.orderNumber);

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("KDS ticket checkbox toggle and Rush priority persist across reload", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "kds-ui" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, outlet1Id, table1Id, pizzaItemId, data } = sandbox;
      await ownerPage.evaluate(
        async ({ outletId, tableId, pizzaItemId, name }) => {
          await fetch("/api/orders", {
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
        },
        { outletId: outlet1Id, tableId: table1Id, pizzaItemId, name: data.menu.margheritaName }
      );

      await gotoAppIdle(ownerPage, "/app/kitchen");
      const checkbox = ownerPage.locator('input[type="checkbox"]').first();
      await expect(checkbox).not.toBeChecked();
      await checkbox.click();
      await expect(checkbox).toBeChecked();

      // Priority toggle button MUST persist across reload
      const rushBtn = ownerPage.locator('button[title*="Priority"], button[title*="Rush"]').first();
      const kdsPatchProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/kds") && r.request().method() === "PATCH"
      );
      await rushBtn.click();
      expect((await kdsPatchProm).status()).toBe(200);
      await reloadAppIdle(ownerPage);
      await expect(ownerPage.locator("body")).toContainText(/RUSH/i);

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });
});
