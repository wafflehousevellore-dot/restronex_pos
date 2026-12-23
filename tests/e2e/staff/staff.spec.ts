import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { createSyntheticClerkUser, signInWithClerkTicket } from "../../helpers/clerk";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle } from "../../helpers/network-idle";

test.describe("H. Staff Invitations, Portal Login, Outlet Isolation & RBAC", () => {
  test("Invited tab renders Copy Link action for pending staff invitations", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "staff-copy" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, data } = sandbox;
      await gotoAppIdle(ownerPage, "/app/staff");
      await ownerPage.getByRole("button", { name: /Add \/ Invite Staff/i }).click();
      await ownerPage.locator('input[type="email"]').first().fill(data.cashierEmail);

      const invProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/staff") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: /Generate Staff Invitation/i }).click();
      const invRes = await invProm;
      expect(invRes.status()).toBe(200);

      // Reload /app/staff -> Invited tab MUST provide Copy Link button safely without exposing rawToken in GET /api/staff
      const staffListData = await ownerPage.evaluate(async () => {
        const r = await fetch("/api/staff");
        return r.json();
      });
      expect(staffListData.pendingInvitations?.[0]?.rawToken).toBeUndefined();

      await gotoAppIdle(ownerPage, "/app/staff");
      await ownerPage.getByRole("button", { name: /Invited \(/i }).click();
      const copyBtn = ownerPage.getByRole("button", { name: /Copy Link/i }).first();
      await expect(copyBtn).toBeVisible();

      const copyProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/staff/invitations") && r.request().method() === "POST"
      );
      await copyBtn.click();
      const copyRes = await copyProm;
      expect(copyRes.status()).toBe(200);
      const copyJson = await copyRes.json();
      expect(copyJson.inviteUrl).toContain("/staff/accept-invitation/");
      expect(copyJson.rawToken).toBeUndefined();
      await expect(ownerPage.locator("body")).toContainText("Copied!");

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("invite cashier, accept invitation, outlet scoping, Staff portal & RBAC 403 enforcement", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, {
      prefix: "staff",
      createSecondaryOutlet: true,
    });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, outlet1Id, outlet2Id, data, createdClerkIds } = sandbox;
      const cashierClerk = await createSyntheticClerkUser(data.cashierEmail, "E2E", "Cashier");
      createdClerkIds.push(cashierClerk.id);

      await gotoAppIdle(ownerPage, "/app/staff");
      await ownerPage.getByRole("button", { name: /Add \/ Invite Staff/i }).click();
      await ownerPage.locator('input[type="email"]').first().fill(data.cashierEmail);
      await ownerPage
        .locator("select")
        .filter({ hasText: "All Outlets / Not Fixed" })
        .selectOption(outlet1Id);

      const invProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/staff") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: /Generate Staff Invitation/i }).click();
      const invRes = await invProm;
      expect(invRes.status()).toBe(200);
      const invJson = await invRes.json();
      const parsedUrl = invJson.inviteUrl ? new URL(invJson.inviteUrl) : null;
      const inviteToken =
        invJson.rawToken ||
        invJson.token ||
        parsedUrl?.searchParams.get("token") ||
        parsedUrl?.pathname.split("/").pop();
      expect(inviteToken).toBeTruthy();

      // Sign in as Cashier & accept invitation via UI
      const cashierCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const cashierPage = await cashierCtx.newPage();
      diagnostics.attach(cashierPage);
      diagnostics.allowExpectedStatus("/api/platform/tenants", [403]);
      diagnostics.allowExpectedStatus("/api/outlets", [403]);
      diagnostics.allowExpectedStatus("/api/staff", [403]);
      diagnostics.allowExpectedStatus("/api/settings/payments", [403]);
      diagnostics.allowExpectedStatus("/api/orders", [400, 403]);

      try {
        await signInWithClerkTicket(
          cashierPage,
          cashierClerk.id,
          `/staff/accept-invitation?token=${encodeURIComponent(inviteToken!)}`
        );
        await cashierPage.getByRole("button", { name: /Accept & Enter Staff Workspace/i }).click();
        await cashierPage.waitForURL(/\/staff\/(pos|dashboard)/, { timeout: 20_000 });

        // Staff POS scoped strictly to Outlet 1 (hides Outlet 2 & T99_O2)
        await gotoAppIdle(cashierPage, "/staff/pos");
        await expect(cashierPage.locator("body")).toContainText(data.menu.margheritaName);
        await expect(cashierPage.locator("body")).toContainText("T01");
        await expect(cashierPage.locator("body")).not.toContainText("T99_O2");
        await expect(cashierPage.locator("body")).not.toContainText(data.secondaryOutlet.name);

        // Staff Dashboard workspace
        await gotoAppIdle(cashierPage, "/staff/dashboard");
        await expect(cashierPage.locator("body")).toContainText("CASHIER WORKSPACE");

        // The menu offers the cashier's own work screens and nothing else, on desktop and phone
        const menu = cashierPage.locator("header nav").first();
        for (const label of ["POS Billing", "Live Orders", "Tables & Floor"]) {
          await expect(menu.getByRole("link", { name: label })).toBeVisible();
        }
        for (const label of ["Kitchen (KDS)", "Inventory"]) {
          await expect(menu.getByRole("link", { name: label })).toHaveCount(0);
        }
        await cashierPage.setViewportSize({ width: 375, height: 812 });
        await expect(cashierPage.locator('nav a[href="/staff/pos"]:visible')).toHaveCount(1);
        await expect(cashierPage.locator('nav a[href="/staff/orders"]:visible')).toHaveCount(1);
        await cashierPage.setViewportSize({ width: 1440, height: 900 });

        // The owner's sales pages send the cashier back without showing any figures
        for (const page of ["/app/dashboard", "/app/payments"]) {
          await cashierPage.goto(page);
          await cashierPage.waitForURL(/\/staff\/dashboard/, { timeout: 20_000 });
          await expect(cashierPage.locator("body")).not.toContainText(/Net Revenue|Period Revenue/i);
        }

        // RBAC Negative Checks (Cashier MUST get 403 on owner/platform endpoints)
        const rbacStatuses = await cashierPage.evaluate(async (o2) => {
          const [p, o, s, pay, postO2] = await Promise.all([
            fetch("/api/platform/tenants"),
            fetch("/api/outlets", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ name: "Unauthorized Branch" }),
            }),
            fetch("/api/staff", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ email: "rogue@example.com", role: "MANAGER" }),
            }),
            fetch("/api/settings/payments", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ provider: "DIRECT_UPI", upiId: "rogue@okaxis", merchantName: "X" }),
            }),
            fetch(`/api/orders`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                outletId: o2,
                type: "TAKEAWAY",
                items: [{ menuItemId: "fake", name: "x", quantity: 1, unitPricePaise: 100 }],
              }),
            }),
          ]);
          return [p.status, o.status, s.status, pay.status, postO2.status];
        }, outlet2Id);

        for (const st of rbacStatuses) {
          expect([400, 403]).toContain(st);
        }
        expect(rbacStatuses.slice(0, 4)).toEqual([403, 403, 403, 403]);
      } finally {
        await cashierCtx.close();
      }

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });
});
