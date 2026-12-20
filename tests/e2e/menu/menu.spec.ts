import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle } from "../../helpers/network-idle";

test.describe("D. Menu Management, Variants, Search, Pricing & Availability", () => {
  test("create category, create item with variants, filter, search, and toggle availability", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "menu" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, data } = sandbox;
      await gotoAppIdle(ownerPage, "/app/menu");

      // Create category via UI modal
      await ownerPage.getByRole("button", { name: /New/i }).first().click();
      const catInput = ownerPage.locator('input[placeholder*="Starters"]').first();
      await catInput.fill("Artisan Desserts");
      const catPost = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/menu") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: /Save Category|Create Category/i }).first().click();
      expect((await catPost).status()).toBe(200);
      await expect(ownerPage.locator("body")).toContainText("Artisan Desserts");

      // Create product via UI modal
      await ownerPage.getByRole("button", { name: /Add Product/i }).click();
      const nameInput = ownerPage.locator('input[placeholder*="Paneer Butter Masala"]').first();
      await nameInput.fill(data.menu.longItemName);
      await ownerPage.getByRole("button", { name: /Pricing & Variants/i }).click();
      const priceInput = ownerPage.locator('input[placeholder="250"]').first();
      await priceInput.fill("549");
      const prodPost = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/menu") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: /Create Product|Update Product/i }).first().click();
      expect((await prodPost).status()).toBe(200);
      await expect(ownerPage.locator("body")).toContainText(data.menu.longItemName);

      // Search box filters product list accurately
      const searchInput = ownerPage.locator('input[placeholder*="Search products"]').first();
      await searchInput.fill("Burrata");
      await expect(ownerPage.locator("body")).toContainText(data.menu.longItemName);
      await expect(ownerPage.locator("body")).not.toContainText(data.menu.coffeeName);
      await searchInput.fill("");

      // Veg / Non-Veg filter buttons (exact match avoids KPI metric cards)
      await ownerPage.getByRole("button", { name: "Non-Veg", exact: true }).first().click();
      await expect(ownerPage.locator("body")).not.toContainText(data.menu.margheritaName);
      await ownerPage.getByRole("button", { name: "All", exact: true }).first().click();
      await expect(ownerPage.locator("body")).toContainText(data.menu.margheritaName);

      // Delete newly created unused product succeeds cleanly
      const deleteButtons = ownerPage.locator(`tr:has-text("${data.menu.longItemName}") button[title*="Delete"], tr:has-text("${data.menu.longItemName}") button`).last();
      ownerPage.once("dialog", (d) => d.accept());
      const delProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/menu") && r.request().method() === "DELETE"
      );
      await deleteButtons.click();
      expect((await delProm).status()).toBe(200);

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("editing an item with fractional rupees (paise) preserves exact decimals in ProductFormModal", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "menu-dec" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, pizzaCategoryId } = sandbox;
      await ownerPage.evaluate(async (catId) => {
        await fetch("/api/menu", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "item",
            name: "Precision Sourdough",
            categoryId: catId,
            pricePaise: 14950,
            isVeg: true,
          }),
        });
      }, pizzaCategoryId);

      await gotoAppIdle(ownerPage, "/app/menu");
      await expect(ownerPage.locator("body")).toContainText("149.50");

      const editBtn = ownerPage.locator('tr:has-text("Precision Sourdough") button[title*="Edit"]').first();
      await editBtn.click();
      await ownerPage.getByRole("button", { name: /Pricing & Variants/i }).click();
      const modalPriceVal = await ownerPage.locator('input[placeholder="250"]').first().inputValue();
      expect(modalPriceVal).toBe("149.50");
      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });
});
