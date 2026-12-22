import { test, expect } from "../../fixtures/restronex.fixture";
import type { Page } from "@playwright/test";
import { gotoAppIdle } from "../../helpers/network-idle";

/**
 * FRD-WEB-02: /pricing fetches /api/subscription-plans exactly once per mount (it used to fetch
 * twice when a saved plan was restored), still renders in success / error / empty states, and
 * choosing a plan still stores it and opens checkout. Runs against the production build, where
 * React Strict Mode does not double-invoke effects (reactStrictMode only affects development).
 */
const PLAN_NAMES = ["STARTER", "GROWTH", "BUSINESS"];

function countPlanFetches(page: Page) {
  const counter = { n: 0 };
  page.on("request", (r) => {
    if (new URL(r.url()).pathname !== "/api/subscription-plans") return;
    // Only /pricing's own requests: /get-started loads the plans too, right after a plan is chosen.
    if (new URL(r.frame().url()).pathname === "/pricing") counter.n += 1;
  });
  return counter;
}

async function expectPlansRendered(page: Page) {
  for (const name of PLAN_NAMES) await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
}

test.describe("Pricing plans (FRD-WEB-02)", () => {
  test("success: one fetch, plans rendered", async ({ page }) => {
    const fetches = countPlanFetches(page);
    await gotoAppIdle(page, "/pricing");
    await expectPlansRendered(page);
    expect(fetches.n).toBe(1);
  });

  test("saved plan restored without a second fetch", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "restronex_plan", value: "growth", url: baseURL! }]);
    const fetches = countPlanFetches(page);
    await gotoAppIdle(page, "/pricing");
    await expect(page.getByRole("button", { name: /Selected ✓/ })).toHaveCount(1);
    expect(fetches.n).toBe(1);
  });

  test("API error and empty list fall back to the built-in plans", async ({ page }) => {
    let mode: "error" | "empty" = "error";
    await page.route("**/api/subscription-plans", (route) =>
      mode === "error"
        ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) })
        : route.fulfill({ status: 200, contentType: "application/json", body: "[]" })
    );
    await gotoAppIdle(page, "/pricing");
    await expectPlansRendered(page);
    mode = "empty";
    await gotoAppIdle(page, "/pricing");
    await expectPlansRendered(page);
  });

  test("remount fetches once per mount; selecting a plan stores it and opens checkout", async ({ page, context }) => {
    const fetches = countPlanFetches(page);
    await gotoAppIdle(page, "/pricing");
    await gotoAppIdle(page, "/features");
    await gotoAppIdle(page, "/pricing");
    expect(fetches.n).toBe(2);

    // The page has other "Get Started" buttons besides the three plan cards, so click the one
    // inside the Growth card (nearest ancestor of the GROWTH label that contains a button).
    const growthButton = page.locator(
      'xpath=(//*[normalize-space(text())="GROWTH"]/ancestor::div[.//button[contains(., "Get Started")]])[last()]//button[contains(., "Get Started")]'
    );
    await expect(growthButton).toHaveCount(1);
    await growthButton.click();
    await page.waitForURL(/\/get-started\?plan=growth&cycle=MONTHLY/);
    const cookies = await context.cookies();
    expect(cookies.find((c) => c.name === "restronex_plan")?.value).toBe("growth");
    expect(decodeURIComponent(cookies.find((c) => c.name === "restronex_checkout")?.value || "")).toContain('"planSlug":"growth"');
    expect(fetches.n).toBe(2);
  });
});
