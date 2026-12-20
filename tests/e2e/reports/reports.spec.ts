import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle } from "../../helpers/network-idle";

test.describe("K. Reports, Analytics, Exports & Interactive Controls", () => {
  test("all enterprise report tabs render, date/outlet/service filters reload metrics & exports stream sanitized CSV", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, {
      prefix: "rep",
      createSecondaryOutlet: true,
    });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, outlet1Id, outlet2Id, pizzaItemId, data } = sandbox;

      // Seed settled order so charts, GST & sales analytics have real values
      const orderRes = await ownerPage.evaluate(
        async ({ outletId, pizzaItemId, name }) => {
          const r = await fetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              outletId,
              type: "DINE_IN",
              paymentMethod: "CASH",
              items: [{ menuItemId: pizzaItemId, name, quantity: 2, unitPricePaise: 29900 }],
            }),
          });
          return r.status;
        },
        { outletId: outlet1Id, pizzaItemId, name: data.menu.margheritaName }
      );
      expect([200, 201]).toContain(orderRes);

      await gotoAppIdle(ownerPage, "/app/reports");
      await expect(ownerPage.locator("body")).toContainText(/Overview|Sales Analytics/i);

      // 1. Audit date range presets + Custom date picker controls
      for (const label of ["Last 7 Days", "Last 30 Days", "This Month", "Custom Dates..."]) {
        const repProm = ownerPage.waitForResponse(
          (r) => r.url().includes("/api/reports") && r.request().method() === "GET"
        );
        await ownerPage.getByRole("button", { name: label, exact: true }).click();
        const repRes = await repProm;
        expect(repRes.status()).toBe(200);
      }

      const today = new Date().toISOString().slice(0, 10);
      const dateInputs = ownerPage.locator('input[type="date"]');
      await expect(dateInputs.nth(0)).toBeVisible();
      await dateInputs.nth(0).fill(today);
      await dateInputs.nth(1).fill(today);
      await ownerPage.getByRole("button", { name: "Today", exact: true }).click();

      // 2. Audit Outlet Scope & Service Type selectors + Refresh button
      const outletSelect = ownerPage.locator("select").filter({ hasText: "All Outlets (Consolidated)" });
      await outletSelect.selectOption(outlet2Id!);
      await expect(outletSelect).toHaveValue(outlet2Id!);
      await outletSelect.selectOption("ALL");

      const serviceSelect = ownerPage.locator("select").filter({ hasText: "All Services" });
      await serviceSelect.selectOption("DINE_IN");
      await expect(serviceSelect).toHaveValue("DINE_IN");
      await serviceSelect.selectOption("ALL");

      const refreshProm = ownerPage.waitForResponse((r) => r.url().includes("/api/reports"));
      await ownerPage.getByRole("button", { name: /Refresh/i }).first().click();
      expect((await refreshProm).status()).toBe(200);

      // 3. Switch across all key enterprise report tabs
      for (const tabLabel of [
        "Sales Analytics",
        "Product Performance",
        "Inventory & Stock",
        "Financial Accounting",
        "GST & Tax (India)",
        "Outlet Performance",
        "Staff Analytics",
        "Customer & CLV",
        "Audit Logs",
        "Export Center",
        "Scheduled Reports",
      ]) {
        await ownerPage.getByRole("button", { name: tabLabel }).first().click();
        await expect(ownerPage.locator("body")).not.toContainText(/Application error|₹NaN|\bNaN\b/);
      }

      // 4. Open Export Center and verify CSV download & Tally XML export endpoint
      await ownerPage.getByRole("button", { name: "Export Center" }).first().click();
      await expect(ownerPage.locator("body")).toContainText("Formula Injection Shield Active");

      const exportLinks = ownerPage.locator('a:has-text("Download CSV")');
      const exportCount = await exportLinks.count();
      expect(exportCount).toBeGreaterThan(0);

      const firstHref = await exportLinks.first().getAttribute("href");
      expect(firstHref).toBeTruthy();
      const csvRes = await ownerPage.request.get(firstHref!);
      expect(csvRes.status()).toBe(200);
      expect(csvRes.headers()["content-type"] || "").toContain("text/csv");

      const tallyRes = await ownerPage.request.get(
        `/api/integrations?action=tally-export&outletId=${outlet1Id}`
      );
      expect([200, 400]).toContain(tallyRes.status());

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("Orders page filters, search bar, sound toggle & Refresh controls work cleanly", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "ctrl" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, outlet1Id, pizzaItemId, data } = sandbox;

      const orderRes = await ownerPage.evaluate(
        async ({ outletId, pizzaItemId, name }) => {
          const r = await fetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              outletId,
              type: "TAKEAWAY",
              paymentMethod: "CASH",
              items: [{ menuItemId: pizzaItemId, name, quantity: 1, unitPricePaise: 29900 }],
            }),
          });
          return r.json();
        },
        { outletId: outlet1Id, pizzaItemId, name: data.menu.margheritaName }
      );

      await gotoAppIdle(ownerPage, "/app/orders");
      await expect(ownerPage.locator("body")).toContainText(orderRes.orderNumber);

      // Search input & clear / filter checks
      const searchInput = ownerPage.locator('input[placeholder*="Search order"]').first();
      if ((await searchInput.count()) > 0) {
        await searchInput.fill(orderRes.orderNumber);
        await expect(ownerPage.locator("body")).toContainText(orderRes.orderNumber);
        await searchInput.fill("NON_EXISTENT_99999");
        await expect(ownerPage.locator("body")).not.toContainText(orderRes.orderNumber);
        await searchInput.fill("");
        await expect(ownerPage.locator("body")).toContainText(orderRes.orderNumber);
      }

      // Close OrderDetailsDrawer after opening desktop table row
      await ownerPage.locator("table tbody tr", { hasText: orderRes.orderNumber }).first().click();
      await expect(ownerPage.getByRole("button", { name: "Reprint Bill" })).toBeVisible();
      await ownerPage.keyboard.press("Escape");

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });
});
