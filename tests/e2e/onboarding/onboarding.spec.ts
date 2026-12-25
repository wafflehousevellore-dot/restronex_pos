import crypto from "node:crypto";
import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { buildSyntheticRestaurantData, uniqueTag } from "../../data/synthetic-restaurants";
import {
  createSyntheticClerkUser,
  deleteClerkUser,
  signInWithClerkTicket,
} from "../../helpers/clerk";
import { resolvePlaywrightEnv } from "../../helpers/env";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle, reloadAppIdle } from "../../helpers/network-idle";

test.describe("B. Restaurant Onboarding, Organization & Outlets", () => {
  test("self-serve registration -> checkout -> 10-step onboarding -> dashboard activation", async ({
    page,
    diagnostics,
  }) => {
    const tag = uniqueTag("onb");
    const data = buildSyntheticRestaurantData(tag);
    const { razorpayKeySecret } = resolvePlaywrightEnv();
    const owner = await createSyntheticClerkUser(data.ownerEmail, "Onboard", "Owner");

    try {
      await signInWithClerkTicket(page, owner.id, "/get-started?plan=growth");

      await page.getByRole("button", { name: /Continue with Growth|Proceed to Restaurant Details/i }).first().click();
      await page.locator('form input[placeholder*="Spice Route"]').waitFor({ state: "visible" });

      const inputs = page.locator("form input");
      await inputs.nth(0).fill(data.restaurantName);
      await inputs.nth(1).fill("Onboard Owner");
      await inputs.nth(2).fill(data.ownerEmail);
      await inputs.nth(3).fill("+919000001199");

      const pendingProm = page.waitForResponse(
        (r) => r.url().includes("/api/pending-registrations") && r.request().method() === "POST"
      );
      await page.locator('form button[type="submit"]').click();
      expect((await pendingProm).status()).toBe(200);
      await expect(page).toHaveURL(/\/checkout/);

      const createOrder = await page.evaluate(async () => {
        const r = await fetch("/api/checkout/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ planSlug: "growth", billingCycle: "MONTHLY", outletCount: 1 }),
        });
        return { status: r.status, body: await r.json() };
      });
      expect(createOrder.status).toBe(200);
      const oid = createOrder.body.orderId || createOrder.body.id;
      const pid = `pay_onb_${tag}`;
      const sig = crypto.createHmac("sha256", razorpayKeySecret).update(`${oid}|${pid}`).digest("hex");

      const verify = await page.evaluate(
        async ({ oid, pid, sig }) => {
          const r = await fetch("/api/checkout/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              razorpay_order_id: oid,
              razorpay_payment_id: pid,
              razorpay_signature: sig,
              planSlug: "growth",
              billingCycle: "MONTHLY",
              outletCount: 1,
            }),
          });
          return { status: r.status, body: await r.json() };
        },
        { oid, pid, sig }
      );
      expect(verify.status).toBe(200);
      expect(verify.body.subscriptionStatus).toBe("ACTIVE");

      await gotoAppIdle(page, "/app/onboarding");
      await expect(page.locator("body")).not.toContainText("Organizations feature required");
      await expect(page.locator("body")).toContainText(/Step 1 of 10|Step 2 of 10/i);

      // The address typed on screen is the one bills print. Sign-up used to store "Primary Outlet, Primary City"
      // and the outlet step, which shows no address, sent that back over it.
      const firstOutlet = () =>
        page.evaluate(async () => {
          const o = (await (await fetch("/api/outlets")).json()).outlets[0];
          return [o.address, o.city];
        });
      const postStep = (body: Record<string, unknown>) =>
        page.evaluate(
          async (b) =>
            (
              await fetch("/api/onboarding/step", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(b),
              })
            ).status,
          body
        );
      expect(await firstOutlet()).toEqual(["", ""]);
      await expect(page.locator("body")).toContainText("Step 2 of 10");
      await page.getByPlaceholder("e.g. 142, 100 Feet Road, Indiranagar").fill("9 Typed Street");
      await page.getByPlaceholder("e.g. Bengaluru").fill("Mysuru");
      await page.getByPlaceholder("e.g. 560038").fill("570001");
      await page.getByRole("button", { name: /Continue to Outlet Setup/ }).click();
      await expect(page.locator("body")).toContainText("Step 3 of 10");
      await page.getByRole("button", { name: /Continue to Tax Settings/ }).click();
      await expect(page.locator("body")).toContainText("Step 4 of 10");
      expect(await firstOutlet()).toEqual(["9 Typed Street", "Mysuru"]);
      // A page opened before this fix still sends the filler
      expect(await postStep({ step: 3, outletAddress: "Primary Outlet", outletCity: "Primary City" })).toBe(200);
      expect(await firstOutlet()).toEqual(["9 Typed Street", "Mysuru"]);
      // Going back to correct the address corrects the bill too
      expect(await postStep({ step: 2, address: "10 Typed Street", city: "Mysuru", pincode: "570001" })).toBe(200);
      expect(await firstOutlet()).toEqual(["10 Typed Street", "Mysuru"]);
      // An outlet given its own address keeps it
      expect(await postStep({ step: 3, outletAddress: "Market Branch", outletCity: "Hassan" })).toBe(200);
      expect(await postStep({ step: 2, address: "11 Typed Street", city: "Mysuru", pincode: "570001" })).toBe(200);
      expect(await firstOutlet()).toEqual(["Market Branch", "Hassan"]);

      // Staff added in the wizard (step 6) must be stored with a role that has permissions.
      // Covers the current option values, a legacy alias, and a privileged value that must be downgraded.
      const staffTag = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
      const wizardStaff = [
        { email: `onb-mgr-${staffTag}@example.com`, name: "Wizard Manager", role: "MANAGER", expected: "MANAGER" },
        { email: `onb-kds-${staffTag}@example.com`, name: "Wizard Chef", role: "KITCHEN_STAFF", expected: "KITCHEN_STAFF" },
        { email: `onb-legacy-${staffTag}@example.com`, name: "Legacy Manager", role: "OUTLET_MANAGER", expected: "MANAGER" },
        { email: `onb-escalate-${staffTag}@example.com`, name: "Escalation Attempt", role: "OWNER", expected: "CASHIER" },
      ];

      // Complete 10 steps cleanly via API & verify dashboard loads
      for (const payload of [
        { step: 1, name: data.restaurantName, businessType: "Casual Dining", phone: "+919000001199", email: data.ownerEmail },
        { step: 2, address: data.primaryOutlet.address, city: data.primaryOutlet.city, state: "Karnataka", pincode: "560001", country: "IN" },
        { step: 3, outletName: data.primaryOutlet.name, outletAddress: data.primaryOutlet.address, outletCity: data.primaryOutlet.city, outletPhone: data.primaryOutlet.phone, serviceModes: ["DINE_IN", "TAKEAWAY"] },
        { step: 4, gstPct: "5", receiptHeader: data.restaurantName, receiptFooter: "Thank you!" },
        { step: 5 },
        { step: 6, staffList: wizardStaff.map(({ email, name, role }) => ({ email, name, role })) },
        { step: 7, autoSendInvoice: false },
        { step: 8, printerType: "thermal", printerWidth: "80mm" },
        { step: 9, tableCount: 1, enableKOT: true },
        { step: 10 },
      ]) {
        const st = await page.evaluate(async (p) => {
          const r = await fetch("/api/onboarding/step", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(p),
          });
          return r.status;
        }, payload);
        expect(st).toBe(200);

        // Step 4 on screen: no rate is filled in for the owner, none is accepted by accident, and the chosen one is stored
        if (payload.step === 3) {
          await gotoAppIdle(page, "/app/onboarding");
          await expect(page.locator("body")).toContainText("Step 4 of 10");
          const rate = page.getByLabel("GST Rate %");
          const saveStep4 = page.getByRole("button", { name: /Continue to Menu Setup/ });
          await expect(rate).toHaveValue("");
          // No GST number is fine at 0%; charging GST without one is pointed out
          const warning = page.getByText("A restaurant without a GST number must not charge GST.");
          await expect(warning).toHaveCount(0);
          await rate.fill("5");
          await expect(warning).toBeVisible();
          await rate.fill("");
          await diagnostics.withExpectedStatus("/api/onboarding/step", [400], async () => {
            const refused = page.waitForResponse((r) => r.url().includes("/api/onboarding/step"));
            await saveStep4.click();
            expect((await refused).status()).toBe(400);
            await expect(page.locator("body")).toContainText("Enter a GST rate between 0 and 40%");
          });
          await rate.fill("5");
          await saveStep4.click();
          await expect(page.locator("body")).toContainText("Step 5 of 10");
          const totalBps = await page.evaluate(async () => (await (await fetch("/api/tax")).json()).totalRateBps);
          expect(totalBps).toBe(500);
          await gotoAppIdle(page, "/app/onboarding");
          await page.getByRole("button", { name: /Back/ }).click();
          await expect(page.getByLabel("GST Rate %")).toHaveValue("5");
        }
      }

      await gotoAppIdle(page, "/app/dashboard");
      await expect(page).toHaveURL(/\/app\/dashboard/);
      await expect(page.locator("body")).toContainText(data.restaurantName);

      const staffRoles = await page.evaluate(async () => {
        const r = await fetch("/api/staff");
        const j = await r.json();
        return { status: r.status, members: (j.memberships || []).map((m: any) => ({ email: m.user?.email, role: m.role })) };
      });
      expect(staffRoles.status).toBe(200);
      for (const st of wizardStaff) {
        expect(staffRoles.members.find((m: { email?: string }) => m.email === st.email)?.role, st.email).toBe(st.expected);
      }
      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await deleteClerkUser(owner.id);
    }
  });

  test("organization creation, multi-org switching, secondary outlet creation, and business settings", async ({
    browser,
    diagnostics,
  }) => {
    test.setTimeout(120_000); // many full pages in one test; each check keeps its own limit
    const sandbox = await provisionSandboxTenant(browser, { prefix: "org" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, data } = sandbox;

      // Create second organization in /app/organization UI
      await gotoAppIdle(ownerPage, "/app/organization");
      await ownerPage.locator('input[placeholder*="Spice Route"]').fill(data.secondaryOrgName);
      const createProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/tenants") && r.request().method() === "POST" && !r.url().includes("/select")
      );
      await ownerPage.getByRole("button", { name: /Create Restaurant/i }).click();
      expect((await createProm).status()).toBe(200);

      // Return to /app/organization and switch back to primary restaurant
      await gotoAppIdle(ownerPage, "/app/organization");
      await expect(ownerPage.locator("body")).toContainText(data.restaurantName);
      await expect(ownerPage.locator("body")).toContainText(data.secondaryOrgName);

      const primaryRow = ownerPage
        .locator("div", { hasText: data.restaurantName })
        .filter({ has: ownerPage.getByRole("button", { name: /Select/i }) })
        .last();
      const selProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/tenants/select") && r.request().method() === "POST"
      );
      await primaryRow.getByRole("button", { name: /Select/i }).first().click();
      expect((await selProm).status()).toBe(200);

      // Create secondary outlet in /app/outlets
      await gotoAppIdle(ownerPage, "/app/outlets");
      const addOutletBtn = ownerPage.getByRole("button", { name: /Add New Outlet/i });
      await addOutletBtn.click();
      await ownerPage.locator('input[placeholder*="Indiranagar"], input[placeholder*="Branch Name"], input').first().waitFor();
      const createOutletRes = await ownerPage.evaluate(async (o) => {
        const r = await fetch("/api/outlets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: o.name,
            address: o.address,
            city: o.city,
            phone: o.phone,
            serviceModes: ["TAKEAWAY", "DELIVERY"],
          }),
        });
        return { status: r.status, body: await r.json() };
      }, data.secondaryOutlet);
      expect(createOutletRes.status).toBe(200);

      await reloadAppIdle(ownerPage);
      await expect(ownerPage.locator("body")).toContainText(data.secondaryOutlet.name);

      // Business settings save (/app/settings)
      await gotoAppIdle(ownerPage, "/app/settings");
      await expect(ownerPage.locator("body")).toContainText(data.restaurantName);

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("deactivating an outlet via /app/outlets succeeds without RLS RETURNING violation", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, {
      prefix: "out-deact",
      createSecondaryOutlet: true,
    });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, outlet2Id } = sandbox;
      await gotoAppIdle(ownerPage, "/app/outlets");
      const patchRes = await ownerPage.evaluate(async (id) => {
        const r = await fetch("/api/outlets", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, status: "INACTIVE" }),
        });
        return { status: r.status, body: await r.json().catch(() => null) };
      }, outlet2Id);
      expect(patchRes.status).toBe(200);
      expect(patchRes.body?.outlet?.status).toBe("INACTIVE");

      // Owner can still inspect & reactivate INACTIVE outlet via outletId under RLS
      const reactivateRes = await ownerPage.evaluate(async (outletId) => {
        const r = await fetch("/api/outlets", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ outletId, status: "ACTIVE" }),
        });
        return { status: r.status, body: await r.json().catch(() => null) };
      }, outlet2Id);
      expect(reactivateRes.status).toBe(200);
      expect(reactivateRes.body?.outlet?.status).toBe("ACTIVE");

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("subscription limit blocks outlet creation beyond plan maxOutlets", async ({ browser, diagnostics }) => {
    const tag = uniqueTag("sub-cap");
    const data = buildSyntheticRestaurantData(tag);
    const { razorpayKeySecret } = resolvePlaywrightEnv();
    const owner = await createSyntheticClerkUser(data.ownerEmail, "Sub", "Limit");
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    diagnostics.attach(page);
    diagnostics.allowExpectedStatus("/api/outlets", [403]);

    try {
      // Provision Starter (maxOutlets = 1)
      await signInWithClerkTicket(page, owner.id, "/get-started?plan=starter");
      await page.evaluate(
        async ({ businessName, email }) => {
          await fetch("/api/pending-registrations", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              businessName,
              ownerName: "Starter Owner",
              email,
              phone: "+919000001201",
              planSlug: "starter",
              billingCycle: "MONTHLY",
              outletCount: 1,
            }),
          });
        },
        { businessName: data.restaurantName, email: data.ownerEmail }
      );

      const ord = await page.evaluate(async () => {
        const r = await fetch("/api/checkout/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ planSlug: "starter", billingCycle: "MONTHLY", outletCount: 1 }),
        });
        return r.json();
      });
      const oid = ord.orderId || ord.id;
      const pid = `pay_starter_${tag}`;
      const sig = crypto.createHmac("sha256", razorpayKeySecret).update(`${oid}|${pid}`).digest("hex");
      await page.evaluate(
        async ({ oid, pid, sig }) => {
          await fetch("/api/checkout/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              razorpay_order_id: oid,
              razorpay_payment_id: pid,
              razorpay_signature: sig,
              planSlug: "starter",
              billingCycle: "MONTHLY",
              outletCount: 1,
            }),
          });
        },
        { oid, pid, sig }
      );

      const secondOutletRes = await page.evaluate(async () => {
        const r = await fetch("/api/outlets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Blocked Extra Branch", city: "Bengaluru" }),
        });
        return r.status;
      });
      expect(secondOutletRes).toBe(403);
      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await ctx.close();
      await deleteClerkUser(owner.id);
    }
  });
});
