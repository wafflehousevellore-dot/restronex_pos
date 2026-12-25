import { test, expect, type Page } from "@playwright/test";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle } from "../../helpers/network-idle";

const message = async (page: Page) => {
  const link = page.getByRole("link", { name: "Send on WhatsApp" });
  await expect(link).toBeVisible();
  const url = new URL((await link.getAttribute("href"))!);
  return { to: url.pathname.slice(1), text: url.searchParams.get("text") || "" };
};

test("a paid bill can be sent from the shop's own WhatsApp, and its links open for the customer", async ({ browser }) => {
  test.setTimeout(120_000);
  const sb = await provisionSandboxTenant(browser, { prefix: "pos-wa" });
  try {
    const p = sb.ownerPage;
    await gotoAppIdle(p, "/app/pos");
    await p.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
    await p.getByPlaceholder(/Customer Phone/i).filter({ visible: true }).first().fill("9876543210");
    await p.locator(`text="${sb.data.menu.margheritaName}"`).first().click();
    await p.getByRole("button", { name: /Cash \(F9\)/i }).first().click();

    const pos = await message(p);
    expect(pos.to).toBe("919876543210");
    expect(pos.text).toContain("Payment: Paid (CASH)");
    // Nothing goes out by itself here, and the till says so
    for (const claim of ["QUEUED", "SENT"]) await expect(p.getByText(claim, { exact: true })).toHaveCount(0);
    await expect(p.getByText("Not set up", { exact: true })).toHaveCount(2);
    if (process.env.WA_SHOT) {
      await p.waitForTimeout(600);
      await p.screenshot({ path: `${process.env.WA_SHOT}/pos.png` });
    }

    const [saved] = await p.evaluate(
      async (id) => (await fetch(`/api/orders?outletId=${id}`)).json(),
      sb.outlet1Id
    );
    expect(pos.text).toContain(`Bill: ${saved.invoice.invoiceNumber}`);

    // The customer is not signed in
    const customer = await browser.newContext();
    const [page, pdf] = pos.text.match(/https?:\/\/\S+/g)!.map((u) => new URL(u));
    const base = new URL(p.url()).origin;
    const bill = await customer.newPage();
    await bill.goto(base + page.pathname);
    await expect(bill.getByText(saved.invoice.invoiceNumber).first()).toBeVisible();
    const file = await customer.request.get(base + pdf.pathname + pdf.search);
    expect(file.status()).toBe(200);
    expect((await file.body()).subarray(0, 5).toString()).toBe("%PDF-");
    expect((await customer.request.get(`${base}${pdf.pathname}?token=wrong`)).status()).toBeGreaterThanOrEqual(400);
    await customer.close();

    // The same bill from the Orders page
    await gotoAppIdle(p, "/app/orders");
    await p.getByText(saved.orderNumber).filter({ visible: true }).first().click();
    const again = await message(p);
    expect(again.to).toBe("919876543210");
    expect(again.text).toContain(`Bill: ${saved.invoice.invoiceNumber}`);
    expect(again.text).not.toContain("null");
    if (process.env.WA_SHOT) {
      await p.waitForTimeout(600);
      await p.screenshot({ path: `${process.env.WA_SHOT}/orders.png` });
    }
  } finally {
    await sb.cleanup();
  }
});

test("a bill without a customer number still opens WhatsApp to pick a contact", async ({ browser }) => {
  test.setTimeout(120_000);
  const sb = await provisionSandboxTenant(browser, { prefix: "pos-wa-nonum" });
  try {
    const p = sb.ownerPage;
    await gotoAppIdle(p, "/app/pos");
    await p.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
    await p.locator(`text="${sb.data.menu.margheritaName}"`).first().click();
    await p.getByRole("button", { name: /Cash \(F9\)/i }).first().click();
    const bill = await message(p);
    expect(bill.to).toBe("");
    expect(bill.text).toContain("Hello,");
  } finally {
    await sb.cleanup();
  }
});

test("the cashier ticks a box when the customer agrees, and each bill keeps its own choice", async ({ browser }) => {
  test.setTimeout(180_000);
  const sb = await provisionSandboxTenant(browser, { prefix: "pos-wa-agree" });
  try {
    const p = sb.ownerPage;
    const phone = () => p.getByPlaceholder(/Customer (Phone|Mobile)/i).filter({ visible: true }).first();
    const box = () => p.getByRole("checkbox", { name: "Customer agreed to get this bill on WhatsApp" }).filter({ visible: true });
    const addDish = () => p.locator(`text="${sb.data.menu.margheritaName}"`).first().click();
    const consentOf = async (customerPhone: string) => {
      const orders = await p.evaluate(async (id) => (await fetch(`/api/orders?outletId=${id}`)).json(), sb.outlet1Id);
      return orders.find((o: { customerPhone?: string }) => o.customerPhone?.endsWith(customerPhone))?.whatsappConsent;
    };
    const payCash = async () => {
      await p.getByRole("button", { name: /Cash \(F9\)/i }).first().click();
      await expect(p.getByRole("link", { name: "Send on WhatsApp" })).toBeVisible();
    };

    await gotoAppIdle(p, "/app/pos");
    await p.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
    await expect(box()).toHaveCount(0);

    // Not ticked by itself, and a new number clears the last customer's tick
    await phone().fill("9876543210");
    await expect(box()).not.toBeChecked();
    await box().check();
    await phone().fill("9876543211");
    await expect(box()).not.toBeChecked();
    await addDish();
    await payCash();
    expect(await consentOf("9876543211")).toBe(false);

    // A held bill comes back with its tick
    await gotoAppIdle(p, "/app/pos");
    await p.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
    await phone().fill("9876543212");
    await box().check();
    await addDish();
    if (process.env.WA_SHOT) await p.screenshot({ path: `${process.env.WA_SHOT}/consent.png` });
    await p.getByRole("button", { name: "Hold", exact: true }).first().click();
    await expect(p.locator("body")).toContainText("Current cart is empty");
    await expect(box()).toHaveCount(0);
    await p.getByRole("button", { name: /Held Orders/i }).first().click();
    await p.getByRole("dialog").getByRole("button", { name: /Resume/i }).first().click();
    await expect(box()).toBeChecked();
    await payCash();
    expect(await consentOf("9876543212")).toBe(true);

    // The phone-size cart has it too
    await p.setViewportSize({ width: 390, height: 844 });
    await gotoAppIdle(p, "/app/pos");
    await addDish();
    await p.getByRole("button", { name: /^View Cart/ }).click();
    await phone().fill("9876543213");
    await expect(box()).toHaveCount(1);
    await expect(box()).not.toBeChecked();
    if (process.env.WA_SHOT) await p.screenshot({ path: `${process.env.WA_SHOT}/consent-phone.png` });
  } finally {
    await sb.cleanup();
  }
});
