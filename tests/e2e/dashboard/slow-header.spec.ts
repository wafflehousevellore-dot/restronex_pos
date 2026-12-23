import { test, expect } from "../../fixtures/restronex.fixture";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

// The app's offline cache would otherwise hand over the header's code before it can be delayed
test.use({ serviceWorkers: "block" });

test("A header that arrives after the sign-in service still matches the server's page", async ({ browser }) => {
  const sandbox = await provisionSandboxTenant(browser, { prefix: "slowhead" });
  const page = sandbox.ownerPage;
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    let delayed = 0;
    await page.route("**/_next/static/chunks/**", async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      if (body.includes("View notifications")) {
        delayed++;
        await page.waitForFunction(() => (window as any).Clerk?.loaded, null, { timeout: 20_000 });
        await page.waitForTimeout(500);
      }
      await route.fulfill({ response, body });
    });
    for (const path of ["/app/payments", "/app/pos"]) {
      await page.goto(path);
      await expect(page.getByRole("button", { name: "View notifications" })).toBeVisible();
      await expect(page.locator(".cl-userButtonTrigger").locator("visible=true").first()).toBeVisible();
    }
    expect(delayed).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  } finally {
    await sandbox.cleanup();
  }
});
