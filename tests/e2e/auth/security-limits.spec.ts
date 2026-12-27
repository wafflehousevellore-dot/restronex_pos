import { expect, test } from "../../fixtures/restronex.fixture";
import { createSyntheticClerkUser, signInWithClerkTicket } from "../../helpers/clerk";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

test("a waiter cannot make points, and a guest cannot send a huge or harmful order", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const s = await provisionSandboxTenant(browser, { prefix: "sec-limits" });
  const call = (page: any, p: string, method = "GET", body?: unknown) =>
    page.evaluate(
      async ({ p, method, body }: any) => {
        const r = await fetch(p, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
        const text = await r.text();
        let json: any = null;
        try { json = JSON.parse(text); } catch {}
        return { status: r.status, text, json };
      },
      { p, method, body }
    );
  try {
    const owner = s.ownerPage;
    const item = (quantity = 1) => ({ menuItemId: s.beverageItemId, name: "x", quantity, unitPricePaise: 15000 });
    const sale = { outletId: s.outlet1Id, type: "TAKEAWAY", paymentMethod: "CASH", customerName: "=1+1", customerPhone: "9876500001", items: [item()] };
    expect((await call(owner, "/api/orders", "POST", sale)).status).toBe(200);

    // The guest page: limits first, then an ordinary order still goes through
    const guest = async (body: unknown) => {
      const r = await fetch(`${baseURL}/api/qr/${s.table1QrToken}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, json: await r.json().catch(() => null) };
    };
    for (const body of [{ items: [item(9999)] }, { items: [item(999999999)] }, { items: [item(-5)] }, { items: [item()], customerName: { a: 1 } }, { items: [item()], notes: "N".repeat(600) }]) {
      const r = await guest(body);
      expect(r.status).toBe(400);
      expect(r.json.error).toBeTruthy();
    }
    expect((await guest({ items: [item()], notes: "N".repeat(1_000_000) })).status).toBe(413);

    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await page.goto(`${baseURL}/order/table/${s.table1QrToken}`);
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.screenshot({ path: test.info().outputPath("guest.png") });
    await ctx.close();
    expect((await guest({ items: [item(2)], customerName: '=HYPERLINK("http://x","y")', customerPhone: "9876500002", notes: "Less spicy", whatsappConsent: false, payOnline: false })).status).toBe(200);

    // Spreadsheets: the names arrive as text
    const csv = (await call(owner, "/api/customers?export=csv")).text;
    expect(csv).toContain(`"'=1+1"`);
    await owner.goto("/app/orders");
    await expect(owner.getByText(/^QR-\d+/).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
    const download = owner.waitForEvent("download");
    await owner.getByRole("button", { name: /export/i }).first().click();
    const file = await (await import("node:fs/promises")).readFile((await (await download).path())!, "utf8");
    expect(file).toContain(`"'=HYPERLINK(""http://x"",""y"")"`);

    // Browser protection header
    expect((await fetch(`${baseURL}/`)).headers.get("content-security-policy")).toContain("object-src 'none'");

    // The waiter
    const email = `sec-w-${Date.now()}@example.com`;
    const user = await createSyntheticClerkUser(email, "Wait", "Er");
    s.createdClerkIds.push(user.id);
    const invite = (await call(owner, "/api/staff", "POST", { email, name: "Wait Er", role: "WAITER", outletId: s.outlet1Id })).json;
    const token = invite.rawToken || invite.token || String(invite.inviteUrl).split("/").pop()!.replace(/^.*token=/, "");
    const wctx = await browser.newContext();
    const waiter = await wctx.newPage();
    await signInWithClerkTicket(waiter, user.id, `/staff/accept-invitation?token=${encodeURIComponent(token)}`);
    await waiter.getByRole("button", { name: /Accept & Enter Staff Workspace/i }).click();
    await waiter.waitForURL(/\/staff\/(?!accept)/, { timeout: 25_000 });
    await waiter.waitForLoadState("networkidle").catch(() => {});
    const points = async () => (await call(owner, "/api/customers?q=9876500001")).json.customers[0].loyaltyPoints;
    const before = await points();
    for (const body of [
      { action: "EARN", customerPhone: "9876500001", eligibleAmountPaise: 100_000_000 },
      { action: "REDEEM", customerPhone: "9876500001", pointsToRedeem: 50 },
      { action: "ADJUST", customerPhone: "9876500001", points: 500 },
    ]) expect((await call(waiter, "/api/customers/loyalty", "POST", body)).status).toBe(403);
    expect(await points()).toBe(before);
    // ...but the points of a real sale still arrive
    expect((await call(waiter, "/api/orders", "POST", { ...sale, customerName: undefined })).status).toBe(200);
    expect(await points()).toBeGreaterThan(before);
    await wctx.close();
  } finally {
    await s.cleanup();
  }
});
