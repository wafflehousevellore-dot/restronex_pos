import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

test.describe("E. POS Billing, Tax, Hold/Resume, Payments & Duplicate Protection", () => {
  test("POS item search, quantity controls, hold/resume, cash checkout, invoice & print preview", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "pos" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, data } = sandbox;
      await ownerPage.goto("/app/pos", { waitUntil: "networkidle" });
      await expect(ownerPage.locator("body")).toContainText(data.menu.margheritaName);

      // Search & category filtering
      const searchBox = ownerPage.locator('input[placeholder*="Search items"]').first();
      await searchBox.fill("Cold Brew");
      await expect(ownerPage.locator("body")).toContainText(data.menu.coffeeName);
      await searchBox.fill("");

      // Add item, increment quantity (+), then Hold & Resume
      await ownerPage.locator(`text="${data.menu.margheritaName}"`).first().click();
      await expect(ownerPage.locator("body")).toContainText("₹299.00");

      const plusBtn = ownerPage
        .locator('button:has-text("Edit")')
        .locator("..")
        .locator("..")
        .locator("button:has(svg.lucide-plus)")
        .first();
      await plusBtn.click();
      await expect(ownerPage.locator("body")).toContainText("₹598.00");

      // Hold Order & verify cart clears cleanly
      await ownerPage.getByRole("button", { name: "Hold", exact: true }).first().click();
      await expect(ownerPage.locator("body")).toContainText("Current cart is empty");

      // Resume held order
      await ownerPage.getByRole("button", { name: /Held Orders/i }).click();
      await expect(ownerPage.locator("body")).toContainText(data.menu.margheritaName);
      await ownerPage.getByRole("button", { name: /Resume|Recall/i }).first().click();
      await expect(ownerPage.locator("body")).toContainText("₹598.00");

      // Switch to TAKEAWAY & complete Cash (F9) checkout
      await ownerPage.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
      const orderProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/orders") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: /Cash \(F9\)/i }).first().click();
      const orderRes = await orderProm;
      expect([200, 201]).toContain(orderRes.status());
      const orderJson = await orderRes.json();
      expect(orderJson.orderNumber).toMatch(/^ORD-/);

      // Receipt modal appears with invoice & print actions
      await expect(ownerPage.locator("body")).toContainText(orderJson.orderNumber);
      await expect(ownerPage.locator("#thermal-receipt-printable")).toContainText(data.restaurantName);
      await expect(ownerPage.locator("#thermal-receipt-printable")).toContainText("Powered by RestroNex");
      await expect(ownerPage.locator("#thermal-receipt-printable")).not.toContainText("33AAACW1234F1Z5");

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("POS Split Bill modal handles exact paise totals and records split payment", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "pos-split" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, data } = sandbox;
      await ownerPage.goto("/app/pos", { waitUntil: "networkidle" });

      await ownerPage.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
      await ownerPage.locator(`text="${data.menu.margheritaName}"`).first().click(); // ₹299 + 5% = ₹313.95 (has 95 paise)

      await ownerPage.getByRole("button", { name: "Split Bill", exact: true }).first().click();
      await expect(ownerPage.getByRole("heading", { name: /Split Bill Payment/i })).toBeVisible();

      // A valid 5% GST bill like ₹313.95 MUST be settleable via Split Bill without disabled confirm button
      const confirmSplitBtn = ownerPage.getByRole("button", { name: /Confirm Split/i });
      await expect(confirmSplitBtn).toBeEnabled();
      await expect(ownerPage.locator("body")).toContainText("Remaining");

      // Enter custom decimal paise split (₹200.50 Cash + ₹113.45 UPI = ₹313.95) and submit end-to-end
      const splitInputs = ownerPage.locator('input[type="number"][step="0.01"]');
      await splitInputs.nth(0).fill("200.50");
      await splitInputs.nth(1).fill("113.45");
      await expect(confirmSplitBtn).toBeEnabled();

      const splitOrderProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/orders") && r.request().method() === "POST"
      );
      await confirmSplitBtn.click();
      const splitRes = await splitOrderProm;
      expect([200, 201]).toContain(splitRes.status());

      const reqBody = splitRes.request().postDataJSON();
      expect(reqBody.paymentMethod).toBe("SPLIT");
      expect(reqBody.splitPayments).toEqual([
        { method: "CASH", amountPaise: 20050 },
        { method: "UPI", amountPaise: 11345 },
      ]);

      const splitOrderJson = await splitRes.json();
      expect(splitOrderJson.totals.total).toBe(31395);
      await expect(ownerPage.locator("#thermal-receipt-printable")).toContainText("PAYMENT:");

      // Verify persisted split payments on server order record
      const fetchedOrder = await ownerPage.evaluate(async (orderId) => {
        const r = await fetch(`/api/orders?orderId=${encodeURIComponent(orderId)}`);
        return await r.json();
      }, splitOrderJson.orderId);
      const paymentMap = Object.fromEntries(
        (fetchedOrder.payments || []).map((p: any) => [p.method, p.amountPaise])
      );
      expect(paymentMap).toEqual({ CASH: 20050, UPI: 11345 });

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("POS add-on modifier selection persists onto server OrderItem & OrderItemAddon", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "pos-addon" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, pizzaItemId, data } = sandbox;

      // Create addon group & link to pizza using exact /api/menu/addons contract
      const addonRes = await ownerPage.evaluate(async (menuItemId) => {
        const gRes = await fetch("/api/menu/addons", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "create_group",
            name: "Extra Toppings",
            selectionType: "MULTIPLE",
            minSelections: 0,
            maxSelections: 3,
            menuItemId,
            options: [{ name: "Extra Burrata", pricePaise: 5000 }],
          }),
        });
        const grp = await gRes.json();
        const gid = grp.id || grp.group?.id || grp.addonGroup?.id;
        let linkStatus = 200;
        if (gid) {
          const lRes = await fetch("/api/menu/addons", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "set_product_groups",
              menuItemId,
              addonGroupIds: [gid],
            }),
          });
          linkStatus = lRes.status;
        }
        return { gStatus: gRes.status, linkStatus, gid };
      }, pizzaItemId);
      expect(addonRes.gStatus).toBeLessThan(400);
      expect(addonRes.linkStatus).toBeLessThan(400);

      await ownerPage.goto("/app/pos", { waitUntil: "networkidle" });
      await ownerPage.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
      await ownerPage.locator(`text="${data.menu.margheritaName}"`).first().click();

      // Customise modal should open cleanly when addons exist
      await ownerPage.locator('text="Extra Burrata"').first().click();
      await ownerPage.getByRole("button", { name: /Add to Current Order/i }).first().click();

      const orderProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/orders") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: /Cash \(F9\)/i }).first().click();
      const orderRes = await orderProm;
      expect([200, 201]).toContain(orderRes.status());
      const created = await orderRes.json();

      // Server subtotal MUST reflect ₹299.00 base + ₹50.00 Extra Burrata = ₹349.00 (34900 paise)
      expect(created.totals.subtotal).toBe(34900);

      // Confirm OrderItem & OrderItemAddon persisted in DB
      const persisted = await ownerPage.evaluate(async (orderId) => {
        const r = await fetch(`/api/orders?orderId=${encodeURIComponent(orderId)}`);
        return await r.json();
      }, created.orderId);
      expect(persisted.items?.[0]?.totalPaise).toBe(34900);
      expect(persisted.items?.[0]?.addons).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            optionNameSnapshot: "Extra Burrata",
            pricePaiseSnapshot: 5000,
          }),
        ])
      );

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("duplicate idempotencyKey submission replays single order without double-charging", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "pos-idem" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, outlet1Id, pizzaItemId, data } = sandbox;
      const key = `pw-idem-${sandbox.tag}`;
      const resPair = await ownerPage.evaluate(
        async ({ outletId, menuItemId, name, key }) => {
          const payload = {
            outletId,
            type: "TAKEAWAY",
            paymentMethod: "CASH",
            idempotencyKey: key,
            items: [{ menuItemId, name, quantity: 1, unitPricePaise: 29900 }],
          };
          const r1 = await fetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const j1 = await r1.json();
          const r2 = await fetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const j2 = await r2.json();
          return {
            s1: r1.status,
            s2: r2.status,
            id1: j1.orderId || j1.id,
            id2: j2.orderId || j2.id,
            total1: j1.totals?.total,
            total2: j2.totals?.total,
            replayed: j2.replayed,
          };
        },
        { outletId: outlet1Id, menuItemId: pizzaItemId, name: data.menu.margheritaName, key }
      );
      expect([200, 201]).toContain(resPair.s1);
      expect([200, 201]).toContain(resPair.s2);
      expect(resPair.id2).toBe(resPair.id1);
      expect(resPair.total2).toBe(resPair.total1);
      expect(resPair.replayed).toBe(true);
      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("POS cart and thermal receipt use configured 18% GST and 0% GST tax rates", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox18 = await provisionSandboxTenant(browser, {
      prefix: "pos-tax18",
      taxRateBpsPerComponent: 900,
    });
    diagnostics.attach(sandbox18.ownerPage);
    try {
      const { ownerPage, data } = sandbox18;
      await ownerPage.goto("/app/pos", { waitUntil: "networkidle" });
      await ownerPage.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
      await ownerPage.locator(`text="${data.menu.margheritaName}"`).first().click();

      await expect(ownerPage.locator("body")).toContainText("Taxes (CGST 9% + SGST 9%)");
      await expect(ownerPage.locator("body")).toContainText("₹352.82");

      const orderProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/orders") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: /Cash \(F9\)/i }).first().click();
      const orderRes = await orderProm;
      expect([200, 201]).toContain(orderRes.status());
      const created = await orderRes.json();
      expect(created.totals.subtotal).toBe(29900);
      expect(created.totals.tax).toBe(5382);
      expect(created.totals.total).toBe(35282);
      expect(created.taxBreakdown.cgstPaise).toBe(2691);
      expect(created.taxBreakdown.sgstPaise).toBe(2691);

      await expect(ownerPage.locator("#thermal-receipt-printable")).toContainText("CGST (9%)");
      await expect(ownerPage.locator("#thermal-receipt-printable")).toContainText("SGST (9%)");
      await expect(ownerPage.locator("#thermal-receipt-printable")).not.toContainText("2.5%");

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox18.cleanup();
    }

    const sandbox0 = await provisionSandboxTenant(browser, {
      prefix: "pos-tax0",
      taxRateBpsPerComponent: 0,
    });
    diagnostics.attach(sandbox0.ownerPage);
    try {
      const { ownerPage, data } = sandbox0;
      await ownerPage.goto("/app/pos", { waitUntil: "networkidle" });
      await ownerPage.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
      await ownerPage.locator(`text="${data.menu.margheritaName}"`).first().click();

      await expect(ownerPage.locator("body")).toContainText("₹299.00");
      const orderProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/orders") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: /Cash \(F9\)/i }).first().click();
      const orderRes = await orderProm;
      expect([200, 201]).toContain(orderRes.status());
      const created = await orderRes.json();
      expect(created.totals.tax).toBe(0);
      expect(created.totals.total).toBe(29900);

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox0.cleanup();
    }
  });
});
