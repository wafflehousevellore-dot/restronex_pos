import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { gotoAppIdle } from "../../helpers/network-idle";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

test.describe("Restaurant Details, Tax & Cross-App Sync", () => {
  test("updating restaurant profile, receipt details, and GST reflects immediately across web POS and mobile context APIs", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, {
      prefix: "rdet",
      taxRateBpsPerComponent: 250,
    });
    diagnostics.attach(sandbox.ownerPage);

    try {
      const { ownerPage, tenantId } = sandbox;
      await gotoAppIdle(ownerPage, "/app/settings");

      await expect(ownerPage.locator("#rest-name")).toBeVisible();
      await ownerPage.locator("#rest-name").fill("Namma Kitchen Updated");
      await ownerPage.locator("#rest-phone").fill("+919888877777");
      await ownerPage.locator("#rest-address").fill("42 MG Road, Suites");
      await ownerPage.locator("#rest-city").fill("Chennai");
      await ownerPage.locator("#rest-header").fill("NAMMA KITCHEN CHENNAI");
      await ownerPage.locator("#rest-footer").fill("Visited & Verified");
      await ownerPage.locator("#rest-svc").fill("5");

      const saveDetailsResp = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/settings/restaurant") && r.request().method() === "PATCH"
      );
      await ownerPage.getByRole("button", { name: "Save Restaurant Details" }).click();
      expect((await saveDetailsResp).status()).toBe(200);
      await expect(ownerPage.locator("body")).toContainText("Restaurant details saved and synced");

      // Update GST rate via UI confirmation
      ownerPage.once("dialog", (d) => d.accept());
      await ownerPage.locator("#gst-rate").fill("12");
      const saveTaxResp = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/tax") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: "Save rate" }).click();
      expect((await saveTaxResp).status()).toBe(200);

      // Update GSTIN and FSSAI via UI
      await ownerPage.locator("#gstin").fill("27AAPFU0939F1ZV");
      await ownerPage.locator("#fssai").fill("11223344556677");
      const saveIdsResp = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/tax") && r.request().method() === "PATCH"
      );
      await ownerPage.getByRole("button", { name: "Save numbers" }).click();
      expect((await saveIdsResp).status()).toBe(200);

      // Mobile context & POS catalog must return updated details with no stale cache
      const [mobCtx, posCat] = await ownerPage.evaluate(async (tid) => {
        const mc = await fetch("/api/mobile/context", { headers: { "x-tenant-id": tid } }).then((r) => r.json());
        const pc = await fetch("/api/pos/catalog").then((r) => r.json());
        return [mc, pc];
      }, tenantId);

      const memTenant = mobCtx.memberships.find((m: any) => m.tenantId === tenantId)?.tenant;
      expect(memTenant?.name).toBe("Namma Kitchen Updated");
      expect(memTenant?.phone).toBe("+919888877777");
      expect(memTenant?.address).toBe("42 MG Road, Suites");
      expect(memTenant?.city).toBe("Chennai");
      expect(memTenant?.settings?.receiptHeader).toBe("NAMMA KITCHEN CHENNAI");
      expect(memTenant?.settings?.receiptFooter).toBe("Visited & Verified");
      expect(memTenant?.settings?.gstNumber).toBe("27AAPFU0939F1ZV");
      expect(memTenant?.settings?.fssaiNumber).toBe("11223344556677");
      expect(memTenant?.settings?.serviceChargePct).toBe(5);

      expect(posCat.brandSettings?.restaurantName).toBe("NAMMA KITCHEN CHENNAI");
      expect(posCat.brandSettings?.gstin).toBe("27AAPFU0939F1ZV");
      expect(posCat.brandSettings?.fssai).toBe("11223344556677");
      expect(posCat.taxRates?.totalBps).toBe(1200);

      // Also verify PATCH /api/tax handles mobile's gstRate payload properly
      const patchTax = await ownerPage.evaluate(async () => {
        const r = await fetch("/api/tax", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ gstRate: 5 }),
        });
        return { status: r.status, body: await r.json() };
      });
      expect(patchTax.status).toBe(200);
      expect(patchTax.body.totalRateBps).toBe(500);

      // Open POS and confirm the live page reflects 5% GST right away
      await gotoAppIdle(ownerPage, "/app/pos");
      await expect(ownerPage.locator("body")).toContainText(/CGST 2\.5%|Taxes \(CGST 2\.5%/);

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });
});
