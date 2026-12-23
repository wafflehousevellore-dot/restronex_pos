import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { gotoAppIdle } from "../../helpers/network-idle";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

test.describe("E4. Keys, recent orders, reprints and refunds at the till", () => {
  test("F9 takes one payment, today's orders and their real bills survive a reload, refunds show everywhere", async ({
    browser,
    diagnostics,
  }) => {
    test.setTimeout(240_000);
    const sandbox = await provisionSandboxTenant(browser, { prefix: "till", configureUpi: false });
    const page = sandbox.ownerPage;
    diagnostics.attach(page);
    const item = sandbox.data.menu.margheritaName; // ₹299 + 5% GST = ₹313.95
    let ordersSent = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/api/orders") && r.method() === "POST") ordersSent++;
    });

    try {
      await gotoAppIdle(page, "/app/pos");
      await page.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
      await page.locator(`text="${item}"`).first().click();

      // Without a saved UPI ID the till says so instead of pretending to show a QR
      await page.keyboard.press("F10");
      const upi = page.getByRole("dialog", { name: "UPI payment" });
      await expect(upi).toContainText("No UPI ID is saved");
      await page.keyboard.press("F9"); // ignored while a window is open
      await page.keyboard.press("Escape");
      await expect(upi).toBeHidden();
      expect(ordersSent).toBe(0);

      // F9 works while typing a phone number, and pressing it twice makes one bill
      await page.getByPlaceholder("Customer Phone...").fill("9811122244");
      const sale = page.waitForResponse((r) => r.url().endsWith("/api/orders") && r.request().method() === "POST");
      await page.keyboard.press("F9");
      await page.keyboard.press("F9");
      const bill = await (await sale).json();
      expect(bill.totals.total).toBe(31395);
      await expect(page.locator("#thermal-receipt-printable")).toContainText(bill.orderNumber);
      expect(ordersSent).toBe(1);

      // After a reload the order is still listed, and its reprint is the real bill
      await gotoAppIdle(page, "/app/pos");
      await page.evaluate(() => {
        window.print = () => {};
      });
      await page.getByRole("button", { name: /Recent Orders/i }).first().click();
      await expect(page.getByText(bill.orderNumber)).toBeVisible();
      // No printer takes the job, so the till must print the saved bill itself
      await page.route("**/api/print-jobs", (route) => route.fulfill({ json: { requiresClientDispatch: false } }));
      await page.getByRole("button", { name: "Bill", exact: true }).first().click();
      const receipt = page.locator("#thermal-receipt-printable");
      await expect(receipt).toContainText(bill.orderNumber);
      await expect(receipt).toContainText("299.00");
      await expect(receipt).toContainText("CGST");
      await expect(receipt).toContainText("313.95");
      await expect(receipt).toContainText("PAYMENT: CASH");

      // A table's vegetarian order keeps its green mark in the cart
      const table = await page.evaluate(
        async ({ outletId, tableId, menuItemId, name }) => {
          const r = await fetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              outletId, tableId, type: "DINE_IN", paymentMethod: "RAZORPAY_ONLINE",
              items: [{ menuItemId, name, quantity: 1, unitPricePaise: 29900 }],
            }),
          });
          return r.status;
        },
        { outletId: sandbox.outlet1Id, tableId: sandbox.table1Id, menuItemId: sandbox.pizzaItemId, name: item }
      );
      expect(table).toBe(200);
      await gotoAppIdle(page, "/app/pos");
      await page.locator("select").filter({ hasText: "Select Table" }).locator("visible=true").first().selectOption(sandbox.table1Id);
      const line = page.getByRole("button", { name: "Edit", exact: true }).locator("visible=true").locator("../../..");
      await expect(line.locator("span.bg-success").first()).toBeVisible();
      await expect(line.locator("span.bg-destructive")).toHaveCount(0);

      // Refund ₹100 of the first bill
      await gotoAppIdle(page, "/app/payments");
      const row = page.locator("tr").filter({ hasText: bill.orderNumber });
      await row.getByRole("button", { name: /Refund/i }).click();
      await expect(page.locator("body")).toContainText("Refund amount (₹)");
      const amount = page.locator('input[type="number"]').locator("visible=true").last();
      await amount.fill("100");
      const refund = page.waitForResponse((r) => r.url().includes("/refund") && r.request().method() === "POST");
      await page.getByRole("button", { name: /Confirm Refund of ₹100.00/ }).click();
      expect((await refund).ok()).toBe(true);

      await gotoAppIdle(page, "/app/orders");
      await page.getByText(bill.orderNumber).locator("visible=true").first().click();
      await expect(page.locator("body")).toContainText("PART REFUNDED");
      await expect(page.locator("body")).toContainText("Kept after refund");
      await expect(page.locator("body")).toContainText("₹213.95");

      await gotoAppIdle(page, "/app/reports");
      await expect(page.locator("body")).toContainText("₹100.00 refunded, tax included");

      // Campaigns never claim to have been sent
      await gotoAppIdle(page, "/app/customers");
      await expect(page.locator("body")).toContainText("No reviews yet");
      await expect(page.locator("body")).not.toContainText("100% CSAT");
      await page.getByRole("button", { name: "Marketing Automation" }).first().click();
      await expect(page.locator("body")).toContainText("Campaigns cannot be sent yet");
      await expect(page.getByRole("button", { name: "Dispatch" })).toHaveCount(0);

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });
});
