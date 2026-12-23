import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { gotoAppIdle } from "../../helpers/network-idle";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

test.describe("E3. Offers in the POS", () => {
  test("a cashier applies an offer code on a computer and on a phone, and the bill and use count match", async ({
    browser,
    diagnostics,
  }) => {
    test.setTimeout(240_000);
    const sandbox = await provisionSandboxTenant(browser, { prefix: "pos-offer" });
    const page = sandbox.ownerPage;
    diagnostics.attach(page);
    const item = sandbox.data.menu.margheritaName; // ₹299 + 5% GST
    const offers = (body?: object) =>
      page.evaluate(async (b) => {
        const r = await fetch("/api/customers/offers", b ? { method: "POST", body: JSON.stringify(b) } : undefined);
        return { status: r.status, body: await r.json() };
      }, body);

    try {
      // A new restaurant has no made-up offers
      expect((await offers()).body.coupons).toEqual([]);
      const save = (coupon: object) => offers({ action: "SAVE_COUPON", coupon });
      expect(
        (await save({ code: "FIFTY", title: "Fifty off", discountType: "FLAT", discountValue: 50, minOrderValuePaise: 25000 })).status
      ).toBe(200);
      expect(
        (await save({ code: "VIPS", title: "For VIPs", discountType: "FLAT", discountValue: 50, applicableSegments: ["VIP"] })).status
      ).toBe(200);

      await gotoAppIdle(page, "/app/pos");
      await page.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
      const code = page.getByLabel("Offer code", { exact: true }).locator("visible=true");
      const apply = page.getByRole("button", { name: "Apply", exact: true }).locator("visible=true");
      const removeFifty = page.getByRole("button", { name: "Remove offer FIFTY" }).locator("visible=true");
      const alert = page.locator('p[role="alert"]').locator("visible=true");
      const total = (amount: string) =>
        expect(page.getByText("Net Payable").locator("visible=true").locator("..")).toContainText(amount);

      await code.fill("FIFTY");
      await expect(apply).toBeDisabled(); // nothing to bill yet

      await page.locator(`text="${item}"`).first().click();
      await total("₹313.95");

      await code.fill("nosuchcode");
      await apply.click();
      await expect(alert).toContainText("NOSUCHCODE");
      await code.fill("VIPS");
      await apply.click();
      await expect(alert).toContainText("phone number");
      await total("₹313.95");

      await code.fill("fifty");
      await code.press("Enter");
      await expect(removeFifty).toBeVisible();
      await total("₹261.45"); // (299 - 50) + 5%

      // Adding the customer's phone keeps an offer that is for everyone; removing it restores the price
      await page.getByPlaceholder("Customer Phone...").fill("9811122233");
      await expect(removeFifty).toBeVisible();
      await removeFifty.click();
      await total("₹313.95");
      await code.fill("FIFTY");
      await apply.click();
      await total("₹261.45");

      const sale = page.waitForResponse((r) => r.url().endsWith("/api/orders") && r.request().method() === "POST");
      await page.getByRole("button", { name: /Cash \(F9\)/i }).first().click();
      const bill = await (await sale).json();
      expect(bill.totals.total).toBe(26145);
      expect(bill.discountPaise).toBe(5000);
      await expect(page.locator("#thermal-receipt-printable")).toContainText("261.45");
      expect((await offers()).body.coupons.find((c: { code: string }) => c.code === "FIFTY").usedCount).toBe(1);

      // On a phone, and the next bill starts without the last one's offer
      await page.setViewportSize({ width: 390, height: 844 });
      await gotoAppIdle(page, "/app/pos");
      await page.locator(`text="${item}"`).locator("visible=true").first().click();
      await page.getByRole("button", { name: /^View Cart/ }).locator("visible=true").first().click();
      await page.getByRole("button", { name: "TAKEAWAY", exact: true }).locator("visible=true").first().click();
      await expect(code).toBeVisible();
      await total("₹313.95");
      await code.fill("FIFTY");
      await apply.click();
      await expect(removeFifty).toBeVisible();
      await total("₹261.45");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const phoneSale = page.waitForResponse((r) => r.url().endsWith("/api/orders") && r.request().method() === "POST");
      await page.getByRole("button", { name: "Pay Cash" }).locator("visible=true").first().click();
      expect((await (await phoneSale).json()).totals.total).toBe(26145);
      expect((await offers()).body.coupons.find((c: { code: string }) => c.code === "FIFTY").usedCount).toBe(2);

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });
});
