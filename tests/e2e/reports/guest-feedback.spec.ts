import { test, expect } from "../../fixtures/restronex.fixture";
import { gotoAppIdle } from "../../helpers/network-idle";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

test("A guest rates their bill from the copied link, once, and the owner sees it", async ({ browser }) => {
  const sandbox = await provisionSandboxTenant(browser, { prefix: "rate" });
  const page = sandbox.ownerPage;
  const guestCtx = await browser.newContext({ viewport: { width: 375, height: 667 } });
  try {
    await sandbox.ownerCtx.grantPermissions(["clipboard-read", "clipboard-write"]);
    const copy = page.getByRole("button", { name: "Copy last bill's feedback link" });
    await gotoAppIdle(page, "/app/feedback");
    await copy.click();
    await expect(page.getByRole("status")).toContainText("No paid bill to share yet");

    const bill = await page.evaluate(
      async ({ outletId, menuItemId, name }) => {
        const r = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            outletId, type: "TAKEAWAY", paymentMethod: "CASH",
            items: [{ menuItemId, name, quantity: 1, unitPricePaise: 29900 }],
          }),
        });
        return { status: r.status, ...(await r.json()) };
      },
      { outletId: sandbox.outlet1Id, menuItemId: sandbox.pizzaItemId, name: sandbox.data.menu.margheritaName }
    );
    expect(bill.status).toBe(200);
    await copy.click();
    await expect(page.getByRole("status")).toContainText(`bill ${bill.orderNumber}`);
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(link).toContain(`/feedback/${bill.publicToken}`);

    // The guest is signed out, on a phone, and starts from their digital bill
    const guest = await guestCtx.newPage();
    await guest.goto(`/invoice/${bill.publicToken}`);
    await guest.getByRole("link", { name: "Rate your visit" }).click();
    await expect(guest).toHaveURL(link);
    const submit = guest.getByRole("button", { name: /Submit Feedback/ });
    await expect(submit).toBeDisabled();
    await guest.getByRole("button", { name: "4 stars" }).click();
    await guest.getByLabel("Tell us more (optional)").fill("Lovely pizza");
    await submit.click();
    await expect(guest.locator("body")).toContainText("Feedback recorded");

    // A second rating, or a made-up link, is refused and never called recorded
    for (const [url, message] of [
      [link, "This bill has already been rated"],
      ["/feedback/demo-table", "not valid or has expired"],
    ]) {
      await guest.goto(url);
      await guest.getByRole("button", { name: "5 stars" }).click();
      await submit.click();
      await expect(guest.getByRole("alert").filter({ hasText: message })).toBeVisible();
      await expect(guest.locator("body")).not.toContainText("Feedback recorded");
    }

    await gotoAppIdle(page, "/app/feedback");
    await expect(page.locator("body")).toContainText("Lovely pizza");
    await expect(page.locator("body")).toContainText("1 review");
  } finally {
    await guestCtx.close();
    await sandbox.cleanup();
  }
});
