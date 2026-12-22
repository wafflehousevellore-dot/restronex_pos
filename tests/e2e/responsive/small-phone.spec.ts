import { test, expect } from "../../fixtures/restronex.fixture";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

/**
 * Small-phone (320x568, iPhone SE class) layout + navigation: no horizontal overflow on Home or
 * POS, all four bottom tabs reachable with >= 44px touch targets, tapped tab highlights at once.
 */
test.describe("Small phone web layout", () => {
  test("@mobile 320px: bottom nav touch targets, tap feedback and no horizontal overflow on Home/POS", async ({ browser }) => {
    const sb = await provisionSandboxTenant(browser, { prefix: "small" });
    try {
      const page = sb.ownerPage;
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto("/app/dashboard", { waitUntil: "load" });
      const nav = page.locator("nav").filter({ hasText: "More" });
      for (const name of ["Home", "POS", "Orders", "Inventory"]) {
        const box = await nav.getByRole("link", { name: new RegExp(`^${name}`) }).boundingBox();
        expect(box, `${name} tab visible`).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(box!.width).toBeGreaterThanOrEqual(44);
      }
      const more = await nav.getByRole("button", { name: /More/i }).boundingBox();
      expect(more!.height).toBeGreaterThanOrEqual(44);

      const posLink = nav.getByRole("link", { name: /^POS/ });
      await posLink.dispatchEvent("pointerdown");
      await expect(posLink).toHaveAttribute("aria-current", "page"); // immediate, before the route resolves
      await posLink.click();
      await page.waitForURL(/\/app\/pos/);
      await expect(page.locator("main")).toContainText(sb.data.menu.margheritaName);

      for (const url of ["/app/dashboard", "/app/pos"]) {
        await page.goto(url, { waitUntil: "load" });
        await page.waitForTimeout(800);
        const o = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
        expect(o.s, `${url} horizontal overflow`).toBeLessThanOrEqual(o.c + 2);
      }
    } finally {
      await sb.cleanup();
    }
  });
});
