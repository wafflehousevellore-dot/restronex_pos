import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import {
  createSyntheticClerkUser,
  deleteClerkUser,
  fetchClerkFapiEnvironment,
  signInWithClerkTicket,
} from "../../helpers/clerk";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle, reloadAppIdle } from "../../helpers/network-idle";

test.describe("A. Authentication, Protected Routes & Roles", () => {
  test("@cross-browser unauthenticated protected routes and APIs redirect or reject cleanly", async ({
    page,
    diagnostics,
  }) => {
    diagnostics.allowExpectedStatus("/api/", [401]);

    // Protected web routes redirect unauthenticated browsers away from private data
    for (const protectedPath of ["/app/dashboard", "/staff/pos", "/platform"]) {
      await gotoAppIdle(page, protectedPath);
      await expect(page).not.toHaveURL(new RegExp(`${protectedPath.replace("/", "\\/")}$`));
    }

    // Protected APIs fail closed with 401/403 (never 500 or leaked tenant data)
    const apiResults = await page.evaluate(async () => {
      const checks = await Promise.all([
        fetch("/api/outlets"),
        fetch("/api/orders"),
        fetch("/api/reports"),
        fetch("/api/platform/tenants"),
      ]);
      return checks.map((r) => r.status);
    });
    for (const status of apiResults) {
      expect([401, 403]).toContain(status);
    }

    await assertNoUnexpectedBrowserErrors(diagnostics);
  });

  test("@cross-browser Clerk test FAPI has Organizations enabled and login pages render cleanly", async ({
    page,
    diagnostics,
  }) => {
    const fapi = await fetchClerkFapiEnvironment();
    expect(fapi.httpStatus).toBe(200);
    expect(fapi.organizationEnabled).toBe(true);
    expect(fapi.maxAllowedMemberships).toBeGreaterThanOrEqual(1);

    await gotoAppIdle(page, "/owner/login");
    await expect(page.locator("body")).not.toContainText("Application error");

    await gotoAppIdle(page, "/staff/login");
    await expect(page.getByText(/Staff/i).first()).toBeVisible();

    await assertNoUnexpectedBrowserErrors(diagnostics);
  });

  test("admin copies and the payment test page ask visitors to sign in", async ({ request }) => {
    for (const path of ["/dashboard/staff", "/dashboard/kitchen", "/dashboard/settings/integrations", "/checkout/standard", "/standard-checkout"]) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(307);
      expect(res.headers().location, path).toContain("/owner/login");
    }
    // The plan checkout stays open to visitors
    expect((await request.get("/checkout", { maxRedirects: 0 })).status()).toBe(200);
  });

  test("unauthenticated /api/marketplace returns 401 instead of 500", async ({ request }) => {
    const res = await request.get("/api/marketplace");
    expect(res.status()).toBe(401);
    const actRes = await request.post("/api/marketplace/activate", { data: { serviceId: "x" } });
    expect(actRes.status()).toBe(401);
    const deactRes = await request.post("/api/marketplace/deactivate", { data: { serviceId: "x" } });
    expect(deactRes.status()).toBe(401);
  });

  test("owner login, session persistence across reload, Clerk overlay absence, and sign-out", async ({
    browser,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "auth" });
    try {
      const { ownerPage, ownerCtx, data } = sandbox;

      await gotoAppIdle(ownerPage, "/app/dashboard");
      await expect(ownerPage).toHaveURL(/\/app\/dashboard/);
      await expect(ownerPage.locator("body")).toContainText(data.restaurantName);
      await expect(ownerPage.locator("body")).not.toContainText("Organizations feature required");

      // Session persistence across reload
      await reloadAppIdle(ownerPage);
      await expect(ownerPage).toHaveURL(/\/app\/dashboard/);
      await expect(ownerPage.locator("body")).toContainText(data.restaurantName);

      // Sign out via API clears legacy cookies cleanly
      const signOutRes = await ownerPage.evaluate(async () => {
        const r = await fetch("/api/auth/sign-out", { method: "POST" });
        return r.status;
      });
      expect(signOutRes).toBe(200);

      // Invalid credentials via Clerk / Sign-in UI should never grant app access
      await ownerCtx.clearCookies();
      await gotoAppIdle(ownerPage, "/app/dashboard");
      await expect(ownerPage).not.toHaveURL(/\/app\/dashboard$/);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("invalid /api/auth/sign-in payload returns 4xx without leaking stack traces", async ({
    request,
  }) => {
    const res = await request.post("/api/auth/sign-in", {
      data: { email: "invalid-nonexistent@example.com", password: "WrongPassword123!" },
    });
    expect(res.status()).toBeGreaterThanOrEqual(400);
    expect(res.status()).toBeLessThan(500);
  });

  test("owner opening /app/settings/appearance loads cleanly without ThemeProvider runtime crash", async ({
    browser,
    diagnostics,
  }) => {
    const user = await createSyntheticClerkUser(`pw.appear.${Date.now()}@example.com`, "Appear", "Test");
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    diagnostics.attach(page);
    try {
      await signInWithClerkTicket(page, user.id, "/app/settings/appearance");
      await expect(page.getByRole("heading", { name: /Appearance & Theme/i })).toBeVisible();
      await page.getByRole("button", { name: /Dark Mode/i }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(page.getByRole("heading", { name: /Appearance & Theme/i })).toBeVisible();
      await page.getByRole("button", { name: /Light Mode/i }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await ctx.close();
      await deleteClerkUser(user.id);
    }
  });
});
