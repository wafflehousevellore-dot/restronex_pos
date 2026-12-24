import pg from "pg";
import { test, expect } from "../../fixtures/restronex.fixture";
import { gotoAppIdle } from "../../helpers/network-idle";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

/** Needs TEST_DATABASE_URL: an owner login of the LOCAL test database, to move a plan's dates. */
const url = process.env.TEST_DATABASE_URL ?? "";

test("an ended plan locks sales, keeps the data, and a renewed plan opens the same restaurant again", async ({ browser }) => {
  test.skip(!/@(127\.0\.0\.1|localhost)[:/]/.test(url), "needs a local test database");
  test.setTimeout(240_000);
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  const [a, b] = await Promise.all([provisionSandboxTenant(browser, { prefix: "lock-a" }), provisionSandboxTenant(browser, { prefix: "lock-b" })]);
  const call = (page: typeof a.ownerPage, path: string, method = "GET", body?: unknown) =>
    page.evaluate(
      async ({ path, method, body }) => {
        const r = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
        return { status: r.status, body: await r.json().catch(() => null) };
      },
      { path, method, body }
    );
  const line = (s: typeof a) => ({ menuItemId: s.beverageItemId, name: s.data.menu.coffeeName, quantity: 1, unitPricePaise: 15000 });
  const bill = (s: typeof a) => ({ outletId: s.outlet1Id, type: "TAKEAWAY", paymentMethod: "CASH", items: [line(s)] });
  const endsInDays = (n: number) =>
    db.query(`UPDATE "Subscription" SET "currentPeriodEnd" = (now() at time zone 'UTC') + $2 * interval '1 day', "gracePeriodEndsAt" = NULL WHERE "tenantId" = $1`, [a.tenantId, n]);
  try {
    const first = await call(a.ownerPage, "/api/orders", "POST", bill(a));
    expect(first.status, JSON.stringify(first.body)).toBeLessThan(300);
    const counts = async () =>
      (await db.query(`SELECT (SELECT count(*)::int FROM "Order" WHERE "tenantId"=$1) o, (SELECT count(*)::int FROM "MenuItem" WHERE "tenantId"=$1) m, (SELECT count(*)::int FROM "Tenant" WHERE id=$1) t`, [a.tenantId])).rows[0];
    const before = await counts();

    await endsInDays(-2);
    const refused: [string, string, unknown][] = [
      ["/api/orders", "POST", bill(a)],
      ["/api/menu", "POST", { type: "category", name: "New", sortOrder: 9 }],
      ["/api/tables", "POST", { outletId: a.outlet1Id, number: "T77", capacity: 2 }],
      ["/api/pos/catalog", "GET", undefined],
    ];
    for (const [path, method, body] of refused) expect((await call(a.ownerPage, path, method, body)).status, `${method} ${path}`).toBe(402);
    expect((await call(a.ownerPage, `/api/qr/${a.table1QrToken}`, "POST", { items: [line(a)] })).status).toBe(403);
    // Reading stays possible, and nothing is gone
    expect((await call(a.ownerPage, "/api/orders")).status).toBe(200);
    expect(await counts()).toEqual(before);
    await gotoAppIdle(a.ownerPage, "/app/pos");
    await expect(a.ownerPage.locator("body")).toContainText("Subscription Required for POS");
    await gotoAppIdle(a.ownerPage, "/app/subscription");
    await expect(a.ownerPage.getByRole("button", { name: /renew/i }).or(a.ownerPage.getByRole("link", { name: /renew/i })).first()).toBeVisible();
    // The neighbour is not touched
    expect((await call(b.ownerPage, "/api/orders", "POST", bill(b))).status).toBeLessThan(300);
    // One restaurant cannot read or sell another's things
    const foreign = await call(b.ownerPage, "/api/orders", "POST", { ...bill(b), items: [line(a)] });
    expect(foreign.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify((await call(b.ownerPage, "/api/orders")).body)).not.toContain(first.body.orderNumber + '","tenantId":"' + a.tenantId);

    await endsInDays(25);
    expect((await call(a.ownerPage, "/api/orders", "POST", bill(a))).status).toBeLessThan(300);
    await gotoAppIdle(a.ownerPage, "/app/pos");
    await expect(a.ownerPage.locator("body")).toContainText(a.data.menu.coffeeName);
    expect((await counts()).o).toBe(before.o + 1);
  } finally {
    await db.end();
    await a.cleanup();
    await b.cleanup();
  }
});

test("the platform's own pages open for its owner and nobody else", async ({ browser }) => {
  test.skip(!/@(127\.0\.0\.1|localhost)[:/]/.test(url), "needs a local test database");
  test.setTimeout(240_000);
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  const a = await provisionSandboxTenant(browser, { prefix: "platform" });
  const page = a.ownerPage;
  try {
    await gotoAppIdle(page, "/platform/lifecycle");
    await expect(page.locator("body")).not.toContainText("Plans and data retention");
    const refused = await page.evaluate(async () => (await fetch("/api/platform/deletion-reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status);
    expect([401, 403]).toContain(refused);

    await db.query(`UPDATE "User" SET "isPlatformAdmin" = true, role = 'PLATFORM_OWNER' WHERE email = $1`, [a.data.ownerEmail]);
    await gotoAppIdle(page, "/platform/lifecycle");
    await expect(page.locator("body")).toContainText("Plans and data retention");
    await expect(page.locator("body")).toContainText(a.data.restaurantName);
    await expect(page.locator("body")).toContainText("No restaurant has passed its 90 days");
    for (const path of ["", "/tenants", "/payments", "/audit-logs", "/notifications", "/revenue"]) {
      await gotoAppIdle(page, `/platform${path}`);
      await expect(page.locator("body"), path).not.toContainText(/Application error|Something went wrong/);
    }
    await gotoAppIdle(page, "/platform/tenants");
    await expect(page.locator("body")).toContainText(a.data.restaurantName);
  } finally {
    await db.end();
    await a.cleanup();
  }
});
