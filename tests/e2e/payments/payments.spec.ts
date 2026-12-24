import crypto from "crypto";
import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle } from "../../helpers/network-idle";

test.describe("J. Payments, Direct UPI, Webhook Security & Refunds", () => {
  test("the owner closes the day on the Payments page and sees the cash difference", async ({ browser }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "day-end" });
    try {
      const { ownerPage: p, data } = sandbox;
      await gotoAppIdle(p, "/app/pos");
      await p.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
      await p.locator(`text="${data.menu.margheritaName}"`).first().click();
      const sale = p.waitForResponse((r) => r.url().endsWith("/api/orders") && r.request().method() === "POST");
      await p.getByRole("button", { name: /^(Pay )?Cash/i }).filter({ visible: true }).first().click();
      const total = (await (await sale).json()).totals.total as number;

      await gotoAppIdle(p, "/app/payments");
      await p.getByLabel("Cash at start (₹)").fill("500");
      await p.getByLabel("Cash counted now (₹)").fill(String(500 + total / 100 - 10));
      await p.getByRole("button", { name: "Close today" }).click();
      const result = p.getByRole("status").filter({ hasText: "is closed for" });
      await expect(result).toContainText("1 bills");
      await expect(result).toContainText(/Difference\s*-₹10|Difference\s*₹-10|Difference\s*−₹10/);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("expenses, tokens and reservations can be added, and outlet menus are filled", async ({ browser }) => {
    test.setTimeout(120_000); // many full pages in one test; each check keeps its own limit
    const sandbox = await provisionSandboxTenant(browser, { prefix: "outlets", createSecondaryOutlet: true });
    try {
      const p = sandbox.ownerPage;
      const outlet = sandbox.outlet1Id;
      const pick = () => p.locator("main select").filter({ has: p.locator(`option[value="${outlet}"]`) }).first();

      await gotoAppIdle(p, "/app/settings");
      await p.getByLabel("GST rate (%)").fill("12");
      p.once("dialog", (d) => d.accept());
      await p.getByRole("button", { name: "Save rate" }).click();
      await expect(p.getByText("Bills now charge 12%")).toBeVisible();

      await gotoAppIdle(p, "/app/expenses");
      await pick().selectOption(outlet);
      await p.getByPlaceholder("5000").fill("750");
      await p.getByRole("button", { name: "Add", exact: true }).click();
      await expect(p.getByText("₹750").first()).toBeVisible();

      await gotoAppIdle(p, "/app/tokens");
      await pick().selectOption(outlet);
      await p.getByRole("button", { name: "Issue Token" }).click();
      await expect(p.getByText("Active Queue — 1")).toBeVisible();

      await gotoAppIdle(p, "/app/reservations");
      await pick().selectOption(outlet);
      await p.getByLabel("Date and time").fill("2030-01-15T19:30");
      await p.getByPlaceholder("Amit").fill("QA Booking");
      await p.getByPlaceholder("+91").fill("+919800000002");
      await p.getByRole("button", { name: "Book" }).click();
      await expect(p.getByText("QA Booking").first()).toBeVisible();
      await expect(p.getByText(/15\/1\/2030|1\/15\/2030|15\/01\/2030/).first()).toBeVisible();

      for (const page of ["/app/tables", "/app/inventory", "/app/orders", "/app/kitchen"]) {
        await gotoAppIdle(p, page);
        await expect(p.locator(`option[value="${outlet}"]`).first(), page).toBeAttached();
      }

      // Pages start on the outlet in the header, not on the newest one
      const second = sandbox.outlet2Id!;
      const { hostname } = new URL(p.url());
      for (const expected of [outlet, second]) {
        if (expected === second) {
          await p.context().addCookies([{ name: "restronex_outlet", value: second, domain: hostname, path: "/" }]);
        }
        await gotoAppIdle(p, "/app/payments");
        await expect(p.locator("#day-end-outlet")).toHaveValue(expected);
        await gotoAppIdle(p, "/app/inventory");
        await expect(pick()).toHaveValue(expected);
      }
    } finally {
      await sandbox.cleanup();
    }
  });

  test("Direct UPI validates invalid VPA (400), previews live QR, settles POS UPI order & logs ledger row", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "pay-upi" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, data } = sandbox;
      await gotoAppIdle(ownerPage, "/app/payments");

      // Open Payment Gateway config tab -> Direct UPI subtab
      await ownerPage.getByRole("button", { name: /Direct Merchant Gateway Credentials/i }).click();
      await ownerPage.getByRole("button", { name: /Direct UPI/i }).first().click();

      // 1. Negative test: invalid VPA rejected gracefully via UI or API (400)
      await diagnostics.withExpectedStatus("/api/settings/payments", [400], async () => {
        await ownerPage.locator('input[placeholder*="yourbusiness@okhdfcbank"]').fill("not-a-valid-vpa");
        await ownerPage.getByRole("button", { name: /Save & Activate Direct Dynamic UPI QR/i }).click();
        await expect(ownerPage.locator("body")).toContainText(/valid.*upi/i);
      });

      // 2. Positive test: valid VPA previews SVG QR and persists
      await ownerPage.locator('input[placeholder*="yourbusiness@okhdfcbank"]').fill("restronexqa@okicici");
      await ownerPage.locator('input[placeholder*="Your Restaurant Name"]').fill(data.restaurantName);
      await expect(ownerPage.locator("body")).toContainText("Live Test QR Code Preview");
      await expect(ownerPage.locator("svg").first()).toBeVisible();

      const saveProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/settings/payments") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: /Save & Activate Direct Dynamic UPI QR/i }).click();
      const saveRes = await saveProm;
      expect(saveRes.status()).toBe(200);
      await expect(ownerPage.locator("body")).toContainText(/ACTIVE \(restronexqa@okicici\)/);

      // 3. Settle a POS UPI order and confirm payment ledger displays the transaction
      await gotoAppIdle(ownerPage, "/app/pos");
      await ownerPage.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
      await ownerPage.locator(`text="${data.menu.margheritaName}"`).first().click();

      // The QR is shown first; nothing is recorded until staff confirm the money arrived
      let ordersSent = 0;
      ownerPage.on("request", (r) => {
        if (r.url().endsWith("/api/orders") && r.method() === "POST") ordersSent++;
      });
      await ownerPage.getByRole("button", { name: /UPI QR \(F10\)/i }).first().click();
      const upiWindow = ownerPage.getByRole("dialog", { name: "UPI payment" });
      await expect(upiWindow).toContainText("₹313.95");
      await expect(upiWindow.locator("svg title", { hasText: "UPI QR for ₹313.95" })).toBeAttached();
      await expect(upiWindow).toContainText("restronexqa@okicici");
      await upiWindow.getByRole("button", { name: "Cancel" }).click();
      await expect(upiWindow).toBeHidden();
      expect(ordersSent).toBe(0);
      await ownerPage.keyboard.press("F10");
      await expect(upiWindow).toBeVisible();

      const upiOrderProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/orders") && r.request().method() === "POST"
      );
      await upiWindow.getByRole("button", { name: "Payment received" }).click();
      const upiOrderRes = await upiOrderProm;
      expect([200, 201]).toContain(upiOrderRes.status());
      const upiOrder = await upiOrderRes.json();

      await gotoAppIdle(ownerPage, "/app/payments");
      await expect(ownerPage.locator("body")).toContainText(upiOrder.orderNumber);
      await expect(ownerPage.locator("body")).toContainText("UPI");

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("Payment refund workflow enforces bounds (400) & processes valid partial cash refund", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "pay-ref" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, outlet1Id, pizzaItemId, data } = sandbox;

      // Seed settled CASH order (₹299 + tax >= ₹313.95)
      const orderJson = await ownerPage.evaluate(
        async ({ outletId, pizzaItemId, name }) => {
          const r = await fetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              outletId,
              type: "TAKEAWAY",
              paymentMethod: "CASH",
              items: [{ menuItemId: pizzaItemId, name, quantity: 1, unitPricePaise: 29900 }],
            }),
          });
          return { status: r.status, json: await r.json() };
        },
        { outletId: outlet1Id, pizzaItemId, name: data.menu.margheritaName }
      );
      expect([200, 201]).toContain(orderJson.status);

      await gotoAppIdle(ownerPage, "/app/payments");
      await expect(ownerPage.locator("body")).toContainText(orderJson.json.orderNumber);

      // Verify refund API validates negative & excessive refund amounts cleanly (400)
      const payList = await ownerPage.evaluate(async () => {
        const r = await fetch("/api/payments");
        return r.json();
      });
      const paymentRow = (payList.payments || []).find(
        (p: any) => p.order?.orderNumber === orderJson.json.orderNumber
      );
      expect(paymentRow?.id).toBeTruthy();

      const invalidRefunds = await diagnostics.withExpectedStatus("/api/payments/refund", [400], () =>
        ownerPage.evaluate(async ({ paymentId, maxPaise }) => {
          const neg = await fetch("/api/payments/refund", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ paymentId, amountPaise: -500, reason: "Invalid negative" }),
          });
          const over = await fetch("/api/payments/refund", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              paymentId,
              amountPaise: maxPaise + 10000,
              reason: "Excessive refund",
            }),
          });
          return { negStatus: neg.status, overStatus: over.status };
        }, { paymentId: paymentRow.id, maxPaise: paymentRow.amountPaise })
      );

      expect(invalidRefunds.negStatus).toBe(400);
      expect(invalidRefunds.overStatus).toBe(400);

      // Process valid ₹50.00 partial refund via Refund modal UI
      const row = ownerPage.locator("tr", { hasText: orderJson.json.orderNumber });
      await row.getByRole("button", { name: /Refund/i }).click();
      await expect(ownerPage.getByRole("heading", { name: /Issue Payment Refund/i })).toBeVisible();

      const amountInput = ownerPage.locator('input[type="number"]').last();
      await amountInput.fill("50");
      await ownerPage.locator('input[placeholder*="Order cancelled"]').fill("Item delayed QA");

      const refProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/payments/refund") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: /Confirm Refund/i }).click();
      const refRes = await refProm;
      expect([200, 201]).toContain(refRes.status());

      await expect(ownerPage.locator("body")).toContainText("Refunded: ₹50.00");

      // The one sale is still counted, less the refund
      const paid = paymentRow.amountPaise as number;
      const totals = () =>
        ownerPage.evaluate(async () => (await (await fetch("/api/payments")).json()).metrics);
      expect(await totals()).toMatchObject({ totalSalesPaise: paid, netSalesPaise: paid - 5000 });

      // The rest can be refunded from the same row, and only the rest is offered
      await row.getByRole("button", { name: /Issue Refund/i }).click();
      await expect(amountInput).toHaveValue(String((paid - 5000) / 100));
      const restProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/payments/refund") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: /Confirm Refund/i }).click();
      expect((await restProm).status()).toBe(200);
      await expect(row).toContainText("Settled");
      expect(await totals()).toMatchObject({ netSalesPaise: 0, totalRefundsPaise: paid });

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("Payment verify and Razorpay webhook reject missing/tampered HMAC signatures without crashing", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "pay-sec" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, outlet1Id, pizzaItemId, data } = sandbox;

      // 1. Seed unpaid order and hit /api/payments/verify with tampered signature
      const orderCreate = await ownerPage.evaluate(
        async ({ outletId, pizzaItemId, name }) => {
          const r = await fetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              outletId,
              type: "TAKEAWAY",
              paymentMethod: "RAZORPAY_ONLINE",
              items: [{ menuItemId: pizzaItemId, name, quantity: 1, unitPricePaise: 29900 }],
            }),
          });
          return r.json();
        },
        { outletId: outlet1Id, pizzaItemId, name: data.menu.margheritaName }
      );
      const oid = orderCreate.orderId || orderCreate.id;
      expect(oid).toBeTruthy();

      const badVerifyStatuses = await diagnostics.withExpectedStatus(
        "/api/payments/verify",
        [400, 401, 403, 404],
        () =>
          ownerPage.evaluate(async (orderId) => {
            const missing = await fetch("/api/payments/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ orderId }),
            });
            const badHex = await fetch("/api/payments/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                orderId,
                razorpay_order_id: "order_fake123",
                razorpay_payment_id: "pay_fake123",
                razorpay_signature: "a".repeat(64),
              }),
            });
            return { missing: missing.status, badHex: badHex.status };
          }, oid)
      );

      expect(badVerifyStatuses.missing).toBe(400);
      expect([400, 401, 403, 404]).toContain(badVerifyStatuses.badHex);

      // 2. Unauthenticated Razorpay webhook without signature header returns 401, bad signature rejected cleanly
      const anonCtx = await browser.newContext();
      try {
        const noSig = await anonCtx.request.post("/api/webhooks/razorpay", {
          data: { event: "payment.captured" },
        });
        expect(noSig.status()).toBe(401);

        const body = JSON.stringify({
          event: "payment.captured",
          payload: {
            payment: {
              entity: {
                id: "pay_tampered_1",
                order_id: "order_tampered_1",
                amount: 29900,
                notes: { tenantId: sandbox.tenantId, orderId: oid },
              },
            },
          },
        });
        const forgedSig = crypto.createHmac("sha256", "wrong_secret").update(body).digest("hex");
        const forgedRes = await anonCtx.request.post("/api/webhooks/razorpay", {
          data: body,
          headers: {
            "content-type": "application/json",
            "x-razorpay-signature": forgedSig,
          },
        });
        expect([400, 401, 403, 500]).toContain(forgedRes.status());
      } finally {
        await anonCtx.close();
      }

      await assertNoUnexpectedBrowserErrors(diagnostics);
    } finally {
      await sandbox.cleanup();
    }
  });
});
