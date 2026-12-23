import { test, expect } from "../../fixtures/restronex.fixture";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle } from "../../helpers/network-idle";

/** Just after midnight in India it is still the day before in UTC. Screens must show India's date. */
test("Orders and reservations use the restaurant's date just after midnight", async ({ browser }) => {
  const sandbox = await provisionSandboxTenant(browser, { prefix: "today" });
  try {
    const page = sandbox.ownerPage;
    const utcDay = new Date().toISOString().slice(0, 10);
    const afterMidnight = new Date(`${utcDay}T19:35:00Z`); // 1:05 am the next day in India
    const day = (n: number) => new Date(Date.parse(`${utcDay}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

    await gotoAppIdle(page, "/app/orders");
    await page.clock.setFixedTime(afterMidnight);
    const range = page.locator("select", { has: page.locator('option[value="LAST_7_DAYS"]') }).first();
    const askedFor = async (value: string) => {
      const [request] = await Promise.all([
        page.waitForRequest((r) => r.url().includes("/api/orders?") && r.url().includes("limit=150")),
        range.selectOption(value),
      ]);
      const query = new URL(request.url()).searchParams;
      return [query.get("startDate"), query.get("endDate")];
    };
    expect(await askedFor("YESTERDAY")).toEqual([day(0), day(0)]);
    expect(await askedFor("TODAY")).toEqual([day(1), null]);
    expect(await askedFor("LAST_7_DAYS")).toEqual([day(-6), null]);
    expect(await askedFor("THIS_MONTH")).toEqual([`${day(1).slice(0, 7)}-01`, null]);

    await page.clock.setFixedTime(new Date());
    await gotoAppIdle(page, "/app/tables");
    await page.clock.setFixedTime(afterMidnight);
    const [bookings] = await Promise.all([
      page.waitForRequest((r) => r.url().includes("/api/reservations?")),
      page.getByRole("button", { name: /Reservations Calendar/i }).click(),
    ]);
    expect(new URL(bookings.url()).searchParams.get("date")).toBe(day(1));
  } finally {
    await sandbox.cleanup();
  }
});

test("An offer is saved, shown and reopened with the days that were chosen", async ({ browser }) => {
  const sandbox = await provisionSandboxTenant(browser, { prefix: "offer" });
  try {
    const page = sandbox.ownerPage;
    const utcDay = new Date().toISOString().slice(0, 10);
    await gotoAppIdle(page, "/app/customers");
    await page.clock.setFixedTime(new Date(`${utcDay}T19:35:00Z`)); // 1:05 am the next day in India
    const today = new Date(Date.parse(`${utcDay}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

    await page.getByRole("button", { name: /Memberships & Coupons/ }).click();
    await page.getByRole("button", { name: "Create Coupon" }).click();
    const form = page.locator("form", { hasText: "Coupon Code" });
    const [from, until] = [form.locator('input[type="date"]').first(), form.locator('input[type="date"]').last()];
    await expect(from).toHaveValue(today);
    await form.getByPlaceholder("e.g. FESTIVE20").fill("DAYS10");
    await form.getByPlaceholder("e.g. 20% Off on Weekend Family Feast").fill("One day only");
    await until.fill(today);
    const [saved] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/customers/offers") && r.request().method() === "POST"),
      form.getByRole("button", { name: "Create Coupon" }).click(),
    ]);
    expect(saved.status()).toBe(200);
    const { coupon } = await saved.json();
    expect([coupon.validFrom, coupon.validUntil]).toEqual([today, today]);

    const card = page.locator("div.rounded-2xl", { hasText: "DAYS10" }).filter({ has: page.getByTitle("Edit Coupon") }).last();
    const [y, m, d] = today.split("-").map(Number);
    await expect(card).toContainText(await page.evaluate(([y, m, d]) => new Date(y, m - 1, d).toLocaleDateString(), [y, m, d]));
    await card.getByTitle("Edit Coupon").click();
    await expect(from).toHaveValue(today);
    await expect(until).toHaveValue(today);
  } finally {
    await sandbox.cleanup();
  }
});
