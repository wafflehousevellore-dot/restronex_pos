import { test, expect } from "@playwright/test";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { gotoAppIdle } from "../../helpers/network-idle";

test("the POS menu is easy to tap on every screen, and each size is sold at its own price", async ({ browser }) => {
  test.setTimeout(240_000);
  const sb = await provisionSandboxTenant(browser, { prefix: "pos-menu" });
  try {
    const p = sb.ownerPage;
    const biryani = `Hyderabadi Chicken Dum Biryani ${sb.tag}`;
    const created = await p.evaluate(async (name) => {
      const { categories } = await (await fetch("/api/menu")).json();
      const r = await fetch("/api/menu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "item",
          categoryId: categories[0].id,
          name,
          pricePaise: 10000,
          isVeg: false,
          variants: [
            { name: "Full", pricePaise: 32000 },
            { name: "Half", pricePaise: 18000 },
          ],
        }),
      });
      return r.status;
    }, biryani);
    expect(created).toBe(200);

    for (const [width, height] of [[1280, 800], [1024, 768], [768, 1024], [375, 812]]) {
      await p.setViewportSize({ width, height });
      await gotoAppIdle(p, "/app/pos");
      const cards = p.getByTestId("pos-menu-card");
      const half = cards.filter({ has: p.getByText("Half", { exact: true }) });
      await expect(cards).toHaveCount(5);
      await expect(cards.first()).toBeVisible();
      for (const card of await cards.all()) {
        const box = (await card.boundingBox())!;
        expect(box.width, `card width at ${width}`).toBeGreaterThanOrEqual(155);
        expect(box.height, `card height at ${width}`).toBeGreaterThanOrEqual(155);
      }
      // At least two whole rows of the menu are in view without scrolling the page
      const first = (await cards.first().boundingBox())!;
      const last = (await cards.nth(width === 768 ? 4 : 3).boundingBox())!;
      expect(last.y, `second row at ${width}`).toBeGreaterThan(first.y);
      expect(last.y + last.height, `second row at ${width}`).toBeLessThanOrEqual(height);
      expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), `sideways scroll at ${width}`).toBeLessThanOrEqual(0);
      await half.click();
      await expect(half.getByText("On this bill:")).toBeAttached();
      await expect(half).toHaveCSS("border-color", await p.getByTestId("pos-menu-plus").first().evaluate((el) => getComputedStyle(el).backgroundColor));
      await p.screenshot({ path: test.info().outputPath(`menu-${width}.png`) });
    }

    // With the side menu left open, the menu still shows at least two items side by side
    const sideBySide = async (label: string) => {
      const boxes = async () => Promise.all((await p.getByTestId("pos-menu-card").all()).slice(0, 2).map((c) => c.boundingBox()));
      await expect.poll(async () => { const [a, b] = await boxes(); return a!.y === b!.y && b!.x > a!.x; }, { message: label }).toBe(true);
      expect((await boxes())[0]!.width, label).toBeGreaterThanOrEqual(155);
    };
    await p.evaluate(() => localStorage.setItem("restronex_sidebar_collapsed", "false"));
    for (const width of [1024, 1100, 1279, 1280, 1366, 1440, 1536, 1920]) {
      await p.setViewportSize({ width, height: 768 });
      await gotoAppIdle(p, "/app/pos");
      await sideBySide(`open side menu at ${width}`);
      await p.screenshot({ path: test.info().outputPath(`side-${width}.png`) });
    }
    // Shrinking the window or turning a tablet, without a reload
    await p.setViewportSize({ width: 800, height: 1100 });
    await p.setViewportSize({ width: 1024, height: 768 });
    await sideBySide("after a resize");
    // Opened on purpose it lies over the page, closes on the next tap, and other pages keep the user's choice
    await p.getByTitle("Expand sidebar").click();
    await expect(p.getByTitle("Collapse sidebar")).toBeVisible();
    await sideBySide("side menu over the POS");
    await p.getByPlaceholder(/Search items/).click();
    await expect(p.getByTitle("Expand sidebar")).toBeVisible();
    await gotoAppIdle(p, "/app/orders");
    await expect(p.getByTitle("Collapse sidebar")).toBeVisible();

    await p.setViewportSize({ width: 1280, height: 800 });
    await gotoAppIdle(p, "/app/pos");
    await p.getByRole("button", { name: "TAKEAWAY", exact: true }).first().click();
    const cards = p.getByTestId("pos-menu-card");
    const half = cards.filter({ has: p.getByText("Half", { exact: true }) });
    await half.click();
    await half.click();
    await cards.filter({ has: p.getByText("Full", { exact: true }) }).click();
    const reply = p.waitForResponse((r) => r.url().includes("/api/orders") && r.request().method() === "POST");
    await p.getByRole("button", { name: /Cash \(F9\)/i }).first().click();
    const order = await (await reply).json();
    expect(order.totals.subtotal).toBe(2 * 18000 + 32000);
    const saved = await p.evaluate(async (id) => (await fetch(`/api/orders?orderId=${id}`)).json(), order.orderId);
    expect(saved.items.map((i: any) => [i.variantName, i.quantity, i.unitPricePaise]).sort()).toEqual([
      ["Full", 1, 32000],
      ["Half", 2, 18000],
    ]);
  } finally {
    await sb.cleanup();
  }
});
