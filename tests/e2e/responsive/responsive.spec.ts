import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

test.describe("L. Cross-Browser, Public Website & Responsive Mobile/Tablet UX", () => {
  test("@cross-browser public marketing routes, pricing, solutions & PWA manifest render with zero horizontal overflow", async ({
    page,
    diagnostics,
  }) => {
    diagnostics.attach(page);

    for (const path of [
      "/",
      "/pricing",
      "/poss",
      "/features/inventory",
      "/solutions/cafes",
      "/solutions/qsr",
      "/contact",
    ]) {
      await page.goto(path, { waitUntil: "networkidle" });
      await expect(page.locator("h1").first()).toBeVisible();

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflow.scrollWidth, `Horizontal overflow on ${path}`).toBeLessThanOrEqual(
        overflow.clientWidth + 2
      );
    }

    // Verify Hero CTA & pricing headings match RestroNex marketing showcase
    await page.goto("/pricing", { waitUntil: "networkidle" });
    await expect(page.locator("body")).toContainText(/STARTER/i);
    await expect(page.locator("body")).toContainText(/GROWTH/i);
    await expect(page.locator("body")).toContainText(/BUSINESS/i);

    const manifestRes = await page.request.get("/manifest.webmanifest");
    expect(manifestRes.status()).toBe(200);
    const manifestJson = await manifestRes.json();
    expect(manifestJson.name).toBeTruthy();

    await assertNoUnexpectedBrowserErrors(diagnostics);
  });

  test("@mobile Guest Table QR ordering flow submits live order & previews Direct UPI QR cleanly", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, {
      prefix: "mob-qr",
      configureUpi: true,
    });
    const mobCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
    });
    const mobPage = await mobCtx.newPage();
    diagnostics.attach(mobPage);
    try {
      const { table1QrToken, data } = sandbox;
      expect(table1QrToken).toBeTruthy();

      await mobPage.goto(`/order/table/${table1QrToken}`, { waitUntil: "networkidle" });
      await expect(mobPage.locator("body")).toContainText(data.restaurantName);
      await expect(mobPage.locator("body")).toContainText(data.menu.margheritaName);

      // No horizontal overflow on mobile QR menu
      const qrOverflow = await mobPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(qrOverflow.scrollWidth).toBeLessThanOrEqual(qrOverflow.clientWidth + 2);

      // Add menu item -> open cart -> verify Direct UPI toggle & Pay at Counter order placement
      await mobPage.getByRole("button", { name: "+ Add" }).first().click();
      await mobPage.getByRole("button", { name: /View Cart/i }).first().click();

      await mobPage.locator('input[placeholder*="Rahul"]').fill("QA Mobile Diner");
      await mobPage.locator('input[placeholder*="98765"]').fill("+919876543210");

      const upiToggle = mobPage.getByRole("button", { name: /Scan Direct Restaurant UPI QR/i });
      if ((await upiToggle.count()) > 0) {
        await upiToggle.click();
        await expect(mobPage.locator("body")).toContainText(data.upiVpa);
      }

      const qrOrderProm = mobPage.waitForResponse(
        (r) => r.url().includes(`/api/qr/${table1QrToken}`) && r.request().method() === "POST"
      );
      await mobPage.getByRole("button", { name: /Send Table .* Order to Kitchen|Order/i }).last().click();
      const qrOrderRes = await qrOrderProm;
      expect([200, 201]).toContain(qrOrderRes.status());
      const qrJson = await qrOrderRes.json();
      expect(qrJson.orderNumber || qrJson.order?.orderNumber).toMatch(/^(ORD|QR)-/);

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await mobCtx.close();
      await sandbox.cleanup();
    }
  });

  test("@mobile authenticated mobile bottom navigation, drawer toggle & mobile POS layout integrity", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "mob-app" });
    try {
      const { ownerPage, data } = sandbox;
      diagnostics.attach(ownerPage);

      // Resize authenticated owner page to mobile viewport (390x844)
      await ownerPage.setViewportSize({ width: 390, height: 844 });
      await ownerPage.goto("/app/dashboard", { waitUntil: "networkidle" });

      // Mobile bottom nav is visible and functional (scoped away from hidden AppSidebar)
      const bottomNav = ownerPage.locator("nav").filter({ hasText: "More" });
      await expect(bottomNav.getByRole("link", { name: "Home", exact: true })).toBeVisible();
      await expect(bottomNav.getByRole("link", { name: /POS/i })).toBeVisible();
      await expect(bottomNav.getByRole("link", { name: "Orders", exact: true })).toBeVisible();
      await expect(bottomNav.getByRole("link", { name: "Stock", exact: true })).toBeVisible();

      const moreBtn = bottomNav.getByRole("button", { name: /More/i });
      await expect(moreBtn).toBeVisible();
      await moreBtn.click();
      await expect(ownerPage.getByRole("link", { name: /Reports & Analytics|Staff/i }).first()).toBeVisible();
      await ownerPage.locator("aside button:has(svg.lucide-x)").click();

      // Navigate via MobileBottomNav to POS and verify layout integrity (scrollWidth <= clientWidth + 2)
      await bottomNav.getByRole("link", { name: /POS/i }).click();
      await ownerPage.waitForURL(/\/app\/pos/);
      await expect(ownerPage.locator("body")).toContainText(data.menu.margheritaName);

      const posOverflow = await ownerPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(posOverflow.scrollWidth).toBeLessThanOrEqual(posOverflow.clientWidth + 2);

      // Navigate to Orders and Inventory on mobile
      await bottomNav.getByRole("link", { name: "Orders", exact: true }).click();
      await ownerPage.waitForURL(/\/app\/orders/);
      await bottomNav.getByRole("link", { name: "Stock", exact: true }).click();
      await ownerPage.waitForURL(/\/app\/inventory/);

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });
});
