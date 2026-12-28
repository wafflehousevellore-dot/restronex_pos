import { test, expect } from "../../fixtures/restronex.fixture";
import { gotoAppIdle } from "../../helpers/network-idle";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

const MENU_PAGE = /\/_next\/static\/chunks\/app\/app\/menu\/page-[^/]+\.js/;

test.describe("without the offline helper", () => {
  test.use({ serviceWorkers: "block" });

  test("a page cut off by the internet says so simply and opens by itself once it is back", async ({ browser }) => {
    test.setTimeout(120_000);
    const sb = await provisionSandboxTenant(browser, { prefix: "netdrop" });
    const page = sb.ownerPage;
    try {
      let down = true;
      let cut = 0;
      await page.route(MENU_PAGE, (r) => (down ? (cut++, r.abort()) : r.continue()));
      await page.route("**/sw-version.js", (r) => (down ? r.abort() : r.continue()));
      await gotoAppIdle(page, "/app/dashboard");
      await page.locator('a[href="/app/menu"]').locator("visible=true").first().click();

      await expect(page.getByRole("heading", { name: "Internet problem" })).toBeVisible({ timeout: 20_000 });
      await expect(page.locator("main")).not.toContainText("chunk");
      await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
      await page.screenshot({ path: test.info().outputPath("internet-problem.png") });
      expect(cut).toBeGreaterThan(0);

      down = false;
      await expect(page.getByRole("heading", { name: "Restaurant Menu Management" })).toBeVisible({ timeout: 30_000 });
      await expect(page).toHaveURL(/\/app\/menu/);

      // A file that never arrives must not reload the page for ever
      await page.route(MENU_PAGE, (r) => r.abort());
      let loads = 0;
      page.on("domcontentloaded", () => loads++);
      await page.reload();
      await expect(page.getByText("still could not be loaded")).toBeVisible({ timeout: 45_000 });
      const settled = loads;
      await page.screenshot({ path: test.info().outputPath("first-load.png") });
      await page.waitForTimeout(6_000);
      expect(loads).toBe(settled);
      expect(loads).toBeLessThanOrEqual(4);
    } finally {
      await sb.cleanup();
    }
  });
});

test("with the offline helper, a short drop is not noticed at all", async ({ browser }) => {
  test.setTimeout(120_000);
  const sb = await provisionSandboxTenant(browser, { prefix: "netblip" });
  const page = sb.ownerPage;
  try {
    let cut = 0;
    await sb.ownerCtx.route(MENU_PAGE, (r) => (cut < 2 ? (cut++, r.abort()) : r.continue()));
    await gotoAppIdle(page, "/app/dashboard");
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await page.locator('a[href="/app/menu"]').locator("visible=true").first().click();
    await expect(page.getByRole("heading", { name: "Restaurant Menu Management" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Internet problem" })).toHaveCount(0);
    expect(cut).toBe(2);
  } finally {
    await sb.cleanup();
  }
});
