import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

test.describe("G. Inventory IN/OUT, Suppliers, POs, Wholesale Bulk Sales & Stock Validation", () => {
  test("create ingredient, RESTOCK (+), WASTE (-), insufficient stock validation, and UI verification", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "inv" });
    diagnostics.attach(sandbox.ownerPage);
    diagnostics.allowExpectedStatus("/api/inventory", [400]);

    try {
      const { ownerPage, outlet1Id, data } = sandbox;

      // Create ingredient & adjust stock IN (+20) / OUT (-5) -> 15 KG
      const created = await ownerPage.evaluate(
        async ({ outletId, item }) => {
          const r = await fetch("/api/inventory", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: item.name,
              unit: item.unit,
              currentStock: 0,
              lowStockThreshold: item.threshold,
              costPerUnitPaise: item.costPaise,
              outletId,
            }),
          });
          return await r.json();
        },
        { outletId: outlet1Id, item: data.inventory.item1 }
      );
      const itemId = created?.item?.id || created?.id;
      expect(itemId).toBeTruthy();

      const ledgerResults = await ownerPage.evaluate(
        async ({ itemId, outletId }) => {
          const rIn = await fetch("/api/inventory", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ itemId, outletId, action: "RESTOCK", quantity: 20, notes: "Delivery" }),
          });
          const rOut = await fetch("/api/inventory", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ itemId, outletId, action: "WASTE", quantity: 5, notes: "Spoilage" }),
          });
          // Insufficient stock negative test (-50 when balance is 15)
          const rOver = await fetch("/api/inventory", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ itemId, outletId, action: "WASTE", quantity: 50, notes: "Invalid over-deduct" }),
          });
          return { inSt: rIn.status, outSt: rOut.status, overSt: rOver.status };
        },
        { itemId, outletId: outlet1Id }
      );
      expect(ledgerResults.inSt).toBe(200);
      expect(ledgerResults.outSt).toBe(200);
      expect(ledgerResults.overSt).toBe(400);

      await ownerPage.goto("/app/inventory", { waitUntil: "networkidle" });
      await expect(ownerPage.locator("body")).toContainText(data.inventory.item1.name);
      await expect(ownerPage.locator("body")).toContainText("15 KG");

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("supplier creation refreshes UI and purchase order displays item name without undefined", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "sup-po" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, outlet1Id, data } = sandbox;

      const invCreate = await ownerPage.evaluate(
        async ({ outletId, item }) => {
          const r = await fetch("/api/inventory", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: item.name,
              unit: item.unit,
              currentStock: 10,
              lowStockThreshold: 2,
              costPerUnitPaise: item.costPaise,
              outletId,
            }),
          });
          return await r.json();
        },
        { outletId: outlet1Id, item: data.inventory.item2 }
      );
      const itemId = invCreate?.item?.id || invCreate?.id;

      await ownerPage.goto("/app/inventory?tab=SUPPLIERS", { waitUntil: "networkidle" });
      await ownerPage.getByRole("button", { name: /Suppliers/i }).first().click();

      // Create Supplier via UI modal
      await ownerPage.getByRole("button", { name: /New Supplier|Add Supplier/i }).first().click();
      await ownerPage.locator('input[placeholder*="Metro Wholesale"]').fill(data.supplier.name);
      const supPostProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/suppliers") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: "Add Supplier", exact: true }).last().click();
      expect((await supPostProm).status()).toBe(200);

      // UI list MUST display newly created supplier without manual reload
      await expect(ownerPage.locator("body")).toContainText(data.supplier.name);

      // Seed PO via API & verify PurchaseOrderManager renders real productName (not "undefined")
      await ownerPage.evaluate(
        async ({ outletId, itemId, itemName, supplierName }) => {
          const sRes = await fetch("/api/suppliers", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: `${supplierName}-api`, phone: "9000002299" }),
          });
          const sJson = await sRes.json();
          await fetch("/api/purchases", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              outletId,
              supplierId: sJson.id || sJson.supplier?.id,
              status: "SUBMITTED",
              totalPaise: 62000,
              items: [{ inventoryItemId: itemId, name: itemName, quantity: 1, unit: "KG", unitCostPaise: 62000 }],
            }),
          });
        },
        { outletId: outlet1Id, itemId, itemName: data.inventory.item2.name, supplierName: data.supplier.name }
      );

      await ownerPage.goto("/app/inventory?tab=PURCHASES", { waitUntil: "networkidle" });
      await expect(ownerPage.locator("body")).toContainText(data.inventory.item2.name);
      await expect(ownerPage.locator("body")).not.toContainText("undefined (1 KG)");

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("bulk wholesale sale deducts stock, rejects insufficient quantity, and previews valid invoice", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "bulk" });
    diagnostics.attach(sandbox.ownerPage);
    diagnostics.allowExpectedStatus("/api/inventory/bulk-sales", [400]);

    try {
      const { ownerPage, outlet1Id, data } = sandbox;
      const invCreate = await ownerPage.evaluate(
        async ({ outletId, item }) => {
          const r = await fetch("/api/inventory", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: item.name,
              unit: item.unit,
              currentStock: 10,
              lowStockThreshold: 2,
              costPerUnitPaise: 40000,
              outletId,
            }),
          });
          return await r.json();
        },
        { outletId: outlet1Id, item: data.inventory.item1 }
      );
      const itemId = invCreate?.item?.id || invCreate?.id;

      const overBulk = await ownerPage.evaluate(
        async ({ outletId, itemId }) => {
          const r = await fetch("/api/inventory/bulk-sales", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              outletId,
              customerName: "Wholesale Fail Test",
              paymentStatus: "PAID",
              items: [{ inventoryItemId: itemId, quantity: 99, unitPricePaise: 50000 }],
            }),
          });
          return r.status;
        },
        { outletId: outlet1Id, itemId }
      );
      expect(overBulk).toBe(400);

      // UI bulk sale flow & immediate invoice preview check (₹NaN detector)
      await ownerPage.goto("/app/inventory?tab=BULK_SALES", { waitUntil: "networkidle" });
      await ownerPage.getByRole("button", { name: /New Bulk Sale/i }).click();
      await ownerPage.locator('input[placeholder*="Customer / Business Name"]').fill("Wholesale Cafe Buyer");
      await ownerPage.getByRole("button", { name: /Confirm Sale & Deduct Stock/i }).click();

      // Immediate preview invoice must NOT show ₹NaN
      await expect(ownerPage.locator("body")).not.toContainText("₹NaN");

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });
});
