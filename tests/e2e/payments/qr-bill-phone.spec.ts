import { test, expect } from "@playwright/test";

// The page is real; only the server's answers are given here, so no payment gateway is needed.
test("the number a guest types while paying their table bill is sent with the payment", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/qr/demo-table", (route) =>
    route.fulfill({
      json: {
        table: { id: "t1", number: "T1" },
        outlet: { id: "o1", name: "Main", city: "Bengaluru" },
        restaurant: { name: "Alpha Kitchen" },
        categories: [],
        paymentConfig: { phonepeEnabled: true, cashEnabled: true },
        activeOrder: { id: "ord_1", orderNumber: "QR-1", status: "SERVED", isPaid: false, totalPaise: 25000, items: [] },
      },
    })
  );
  const sent: Record<string, unknown>[] = [];
  await page.route("**/api/payments/phonepe/initiate", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 400, json: { error: "Check the WhatsApp number, or leave it empty to pay without it." } });
  });
  const alerts: string[] = [];
  page.on("dialog", (d) => {
    alerts.push(d.message());
    void d.accept();
  });

  await page.goto("/order/table/demo-table");
  await page.getByRole("button", { name: /Pay via PhonePe/ }).click();
  const pay = page.getByRole("button", { name: /Pay ₹250.*via PhonePe/ });
  await expect(page.getByText("WhatsApp number for your bill (optional)")).toBeVisible();
  await pay.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].billPhone).toBeUndefined();

  await page.getByPlaceholder("+91 98765 43210").filter({ visible: true }).fill(" 9876511111 ");
  await pay.click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ orderId: "ord_1", token: "demo-table", billPhone: "9876511111" });
  await expect.poll(() => alerts.at(-1)).toContain("Check the WhatsApp number");
});

test("the WhatsApp box on the guest's order starts empty, and only a tick asks for the bill", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const item = { id: "i1", name: "Paneer Tikka", pricePaise: 25000, isVeg: true, isSoldOut: false, addonGroups: [] };
  const orders: Record<string, unknown>[] = [];
  await page.route("**/api/qr/demo-table", (route) => {
    if (route.request().method() === "POST") {
      orders.push(route.request().postDataJSON());
      return route.fulfill({ status: 400, json: { error: "Test stop" } });
    }
    return route.fulfill({
      json: {
        table: { id: "t1", number: "T1" },
        outlet: { id: "o1", name: "Main", city: "Bengaluru" },
        restaurant: { name: "Alpha Kitchen" },
        categories: [{ id: "c1", name: "Mains", items: [item] }],
        paymentConfig: { phonepeEnabled: false, cashEnabled: true },
        activeOrder: null,
      },
    });
  });
  page.on("dialog", (d) => void d.accept());

  await page.goto("/order/table/demo-table");
  await page.getByRole("button", { name: "+ Add" }).first().click();
  await page.getByRole("button", { name: /View Cart/i }).first().click();
  const box = page.getByRole("checkbox", { name: "Send my bill to WhatsApp after I pay" });
  const send = page.getByRole("button", { name: /Send Table .* Order to Kitchen|Order/i }).last();
  await expect(box).not.toBeChecked();
  await page.getByPlaceholder("+91 98765 43210").fill("9876511111");
  await expect(box).not.toBeChecked();
  if (process.env.WA_SHOT) await page.screenshot({ path: `${process.env.WA_SHOT}/qr-box.png` });
  await send.click();
  await expect.poll(() => orders.length).toBe(1);
  expect(orders[0]).toMatchObject({ customerPhone: "9876511111", whatsappConsent: false });

  await box.check();
  await send.click();
  await expect.poll(() => orders.length).toBe(2);
  expect(orders[1]).toMatchObject({ customerPhone: "9876511111", whatsappConsent: true });
});
