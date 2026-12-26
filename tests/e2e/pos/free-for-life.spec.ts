import pg from "pg";
import { test, expect } from "../../fixtures/restronex.fixture";
import { gotoAppIdle } from "../../helpers/network-idle";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

/** Needs TEST_DATABASE_URL: an owner login of the LOCAL test database, to move a plan's dates. */
const url = process.env.TEST_DATABASE_URL ?? "";

test("a plan that is free for life offers nothing to pay, renew or cancel", async ({ browser }, info) => {
  test.skip(!/@(127\.0\.0\.1|localhost)[:/]/.test(url), "needs a local test database");
  test.setTimeout(240_000);
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  const a = await provisionSandboxTenant(browser, { prefix: "life" });
  const page = a.ownerPage;
  const main = page.locator("main");
  const post = (path: string, body: unknown = {}) =>
    page.evaluate(
      async ({ path, body }) => {
        const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        return { status: r.status, text: await r.text() };
      },
      { path, body }
    );
  const rows = async () =>
    (await db.query(`SELECT id, status, "planId", "currentPeriodEnd", "cancelAtPeriodEnd", (SELECT count(*)::int FROM "SubscriptionPayment" p WHERE p."subscriptionId" = s.id) payments FROM "Subscription" s WHERE "tenantId" = $1 ORDER BY id`, [a.tenantId])).rows;
  try {
    // An ordinary plan keeps its buttons
    await gotoAppIdle(page, "/app/subscription");
    await expect(main.getByRole("button", { name: /Renew Subscription/ })).toBeVisible();
    await expect(main.getByRole("button", { name: "Cancel Plan" })).toBeVisible();
    await expect(main).toContainText("Available SaaS Subscription Tiers");
    await expect(main).not.toContainText(/free for life/i);

    await db.query(`UPDATE "Subscription" SET "currentPeriodEnd" = '2099-12-31T12:00:00', "gracePeriodEndsAt" = '2099-12-31T18:29:59.999' WHERE "tenantId" = $1 AND status = 'ACTIVE'`, [a.tenantId]);
    const before = await rows();
    await gotoAppIdle(page, "/app/subscription");
    await expect(main).toContainText("Free for life. Nothing to pay or renew.");
    await expect(main).toContainText("No renewal needed");
    await expect(main).toContainText("Outlets registered");
    await expect(main.getByRole("button", { name: /renew|cancel plan|checkout|switch to/i })).toHaveCount(0);
    await expect(main).not.toContainText(/2099|days remaining|Billed|Subscription Tiers/);
    await page.screenshot({ path: info.outputPath("free-desktop.png") });
    await page.setViewportSize({ width: 375, height: 812 });
    await gotoAppIdle(page, "/app/subscription");
    const card = main.getByText("Free for life. Nothing to pay or renew.");
    await expect(card).toBeVisible();
    const box = (await card.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
    await page.screenshot({ path: info.outputPath("free-phone.png"), animations: "disabled" });

    // Reaching the payment or cancel routes another way changes nothing
    for (const [path, body] of [
      ["/api/subscription/manual-renew", {}],
      ["/api/subscription/cancel", {}],
      ["/api/checkout/create-order", { planSlug: "business", billingCycle: "MONTHLY", outletCount: 1, tenantId: a.tenantId }],
    ] as const) {
      const r = await post(path, body);
      expect(r.status, `${path} ${r.text}`).toBe(409);
      expect(r.text).toContain("free for life");
    }
    expect(await rows()).toEqual(before);
    const sale = await post("/api/orders", { outletId: a.outlet1Id, type: "TAKEAWAY", paymentMethod: "CASH", items: [{ menuItemId: a.beverageItemId, name: a.data.menu.coffeeName, quantity: 1, unitPricePaise: 15000 }] });
    expect(sale.status, sale.text).toBeLessThan(300);
  } finally {
    await db.end();
    await a.cleanup();
  }
});
