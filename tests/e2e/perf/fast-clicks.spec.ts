import { test, expect } from "../../fixtures/restronex.fixture";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle } from "../../helpers/network-idle";

test("menu clicks open without waiting for the server, and an open table does not reload non-stop", async ({ browser }) => {
  test.setTimeout(150_000);
  const sandbox = await provisionSandboxTenant(browser, { prefix: "fastclick" });
  const page = sandbox.ownerPage;
  try {
    await page.setViewportSize({ width: 1280, height: 1700 });
    await gotoAppIdle(page, "/app/orders");
    await page.waitForTimeout(1500);

    // The five pages that hold no restaurant data are ready before the click
    const pageRequests: string[] = [];
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (u.searchParams.has("_rsc") && !r.headers()["next-router-prefetch"]) pageRequests.push(u.pathname);
    });
    for (const [name, path] of [
      ["KDS Screen", "/app/kitchen"],
      ["Reports & Analytics", "/app/reports"],
      ["Customers & CRM", "/app/customers"],
    ]) {
      const link = page.locator("aside").getByRole("link", { name });
      await link.click();
      await page.waitForURL(`**${path}`);
      expect(pageRequests, name).not.toContain(path);
    }

    // A page that needs the server is still highlighted straight away
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/app\/tables\?/, async (route) => {
      await held;
      await route.continue();
    });
    const tables = page.locator("aside").getByRole("link", { name: "Tables & Floor" });
    await tables.click();
    await expect(tables).toHaveClass(/bg-primary/, { timeout: 1000 });
    release();
    await page.waitForURL("**/app/tables");

    // Opening a table refreshes on the 15 second timer, not in a loop
    await expect(page.getByText(/^(T0?1|Table 0?1)$/).locator("visible=true").first()).toBeVisible();
    await page.waitForTimeout(1500);
    let reloads = 0;
    page.on("request", (r) => {
      if (/\/api\/tables\?/.test(r.url())) reloads++;
    });
    await page.getByText(/^(T0?1|Table 0?1)$/).locator("visible=true").first().click();
    await page.waitForTimeout(8000);
    expect(reloads).toBeLessThanOrEqual(1);
  } finally {
    await sandbox.cleanup();
  }
});
