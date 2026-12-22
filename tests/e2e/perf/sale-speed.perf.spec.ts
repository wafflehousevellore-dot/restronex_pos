import { writeFileSync } from "node:fs";
import { test, expect } from "../../fixtures/restronex.fixture";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

/**
 * How long a sale takes, and how many database round trips it makes. Opt-in: RUN_SALE_PERF=1.
 * PG_CTL_URL is a delay proxy in front of the test database: ?ms=<one way>, /reset, /count, /log.
 */
test.skip(!process.env.RUN_SALE_PERF, "Sale speed profile is opt-in (RUN_SALE_PERF=1)");
test.setTimeout(10 * 60_000);

const CTL = process.env.PG_CTL_URL!;
const ROUNDS = Number(process.env.SALE_ROUNDS || 10);
const RTTS = (process.env.SALE_RTTS || "2,80,130").split(",").map(Number);

test("sale speed", async ({ browser }) => {
  const sb = await provisionSandboxTenant(browser, { prefix: "saleperf" });
  const ctl = async (p: string) => (await fetch(`${CTL}${p}`)).text();
  const page = sb.ownerPage;
  const call = (url: string, body?: unknown) =>
    page.evaluate(
      async ({ url, body }) => {
        const t = performance.now();
        const r = await fetch(url, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
        const j = await r.json();
        return { ms: Math.round(performance.now() - t), status: r.status, j };
      },
      { url, body }
    );
  try {
    const ingredients = [];
    for (const name of ["Flour", "Cheese", "Sauce"]) {
      const r = await call("/api/inventory", { name, unit: "KG", currentStock: 1000, lowStockThreshold: 1, costPerUnitPaise: 100, outletId: sb.outlet1Id });
      ingredients.push({ inventoryItemId: r.j.item?.id ?? r.j.id, quantity: 0.1, unit: "KG" });
    }
    const recipe = await call("/api/recipes", { menuItemId: sb.beverageItemId, yieldQty: 1, ingredients });
    expect(recipe.status, JSON.stringify(recipe.j)).toBe(200);

    const sale = (menuItemId: string, extra = {}) => () =>
      call("/api/orders", { outletId: sb.outlet1Id, type: "TAKEAWAY", items: [{ menuItemId, name: "Item", quantity: 1, unitPricePaise: 100 }], paymentMethod: "CASH", idempotencyKey: crypto.randomUUID(), ...extra });
    const cases: Array<[string, () => Promise<{ ms: number; status: number; j: any }>]> = [
      ["cash sale", sale(sb.pizzaItemId)],
      ["sale with 3 ingredients", sale(sb.beverageItemId)],
      ["table sale", sale(sb.pizzaItemId, { type: "DINE_IN", tableId: sb.table1Id })],
      [
        "pay a guest's bill",
        async () => {
          const q = await call(`/api/qr/${sb.table1QrToken}`, { items: [{ menuItemId: sb.pizzaItemId, quantity: 1 }], customerName: "Guest", idempotencyKey: crypto.randomUUID() });
          expect(q.status, JSON.stringify(q.j)).toBe(200);
          await ctl("/reset");
          return call("/api/payments/record-offline", { orderId: q.j.orderId, method: "CASH" });
        },
      ],
      ["read orders", () => call("/api/orders?limit=5")],
    ];
    const rows: unknown[] = [];
    const logs: Record<string, string[]> = {};
    for (const rtt of RTTS) {
      for (const [name, run] of cases) {
        await ctl("/?ms=0");
        await run(); // warm up
        const ms: number[] = [];
        let trips = 0;
        for (let i = 0; i < ROUNDS; i++) {
          await ctl(`/?ms=${rtt / 2}`);
          await ctl("/reset");
          const r = await run();
          expect(r.status, JSON.stringify(r.j)).toBe(200);
          trips = Number(await ctl("/count"));
          ms.push(r.ms);
          await page.waitForTimeout(rtt * 30 + 100); // let work after the response finish
          logs[name] = JSON.parse(await ctl("/log"));
        }
        ms.sort((a, b) => a - b);
        const row = { rtt, name, median: ms[Math.floor(ms.length / 2)], slowest: ms[ms.length - 1], tripsBeforeResponse: trips, tripsTotal: logs[name].length };
        rows.push(row);
        console.log(`SALEPERF ${JSON.stringify(row)}`);
      }
    }
    if (process.env.SALE_PERF_OUT) writeFileSync(process.env.SALE_PERF_OUT, JSON.stringify({ rows, logs }));
  } finally {
    await ctl("/?ms=0");
    await sb.cleanup();
  }
});
