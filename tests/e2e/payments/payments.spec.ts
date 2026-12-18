import crypto from "crypto";
import { test, expect } from "../../fixtures/restronex.fixture";
import { assertNoUnexpectedBrowserErrors } from "../../helpers/diagnostics";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

test.describe("J. Payments, Direct UPI, Webhook Security & Refunds", () => {
  test("Direct UPI validates invalid VPA (400), previews live QR, settles POS UPI order & logs ledger row", async ({
    browser,
    diagnostics,
  }) => {
    const sandbox = await provisionSandboxTenant(browser, { prefix: "pay-upi" });
    diagnostics.attach(sandbox.ownerPage);
    try {
      const { ownerPage, data } = sandbox;
      await ownerPage.goto("/app/payments", { waitUntil: "networkidle" });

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
      await ownerPage.goto("/app/pos", { waitUntil: "networkidle" });
      await ownerPage.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
      await ownerPage.locator(`text="${data.menu.margheritaName}"`).first().click();

      const upiOrderProm = ownerPage.waitForResponse(
        (r) => r.url().includes("/api/orders") && r.request().method() === "POST"
      );
      await ownerPage.getByRole("button", { name: /UPI QR \(F10\)/i }).first().click();
      const upiOrderRes = await upiOrderProm;
      expect([200, 201]).toContain(upiOrderRes.status());
      const upiOrder = await upiOrderRes.json();

      await ownerPage.goto("/app/payments", { waitUntil: "networkidle" });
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

      await ownerPage.goto("/app/payments", { waitUntil: "networkidle" });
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
