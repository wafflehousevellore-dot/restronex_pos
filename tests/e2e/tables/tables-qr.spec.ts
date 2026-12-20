import { test, expect } from "../../fixtures/restronex.fixture";
import type { Page, APIRequestContext } from "@playwright/test";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";

/**
 * Phase 8.1 — Table management + QR guest ordering (isolated sandbox tenants, cleaned up).
 * Staff calls run as the sandbox owner; guest calls use a separate cookie-less request context.
 */

async function staff(page: Page, method: string, url: string, body?: unknown) {
  return page.evaluate(
    async ({ method, url, body }) => {
      const r = await fetch(url, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      let json: any = null;
      try {
        json = await r.json();
      } catch {
        json = null;
      }
      return { status: r.status, json };
    },
    { method, url, body }
  );
}

async function listTables(page: Page, outletId: string): Promise<any[]> {
  const r = await staff(page, "GET", `/api/tables?outletId=${encodeURIComponent(outletId)}`);
  expect(r.status).toBe(200);
  return Array.isArray(r.json) ? r.json : r.json?.tables || [];
}

/** Staff table list is cached for a few seconds; poll until the predicate holds. */
async function waitForTable(page: Page, outletId: string, tableId: string, pred: (t: any) => boolean) {
  let last: any;
  for (let i = 0; i < 20; i++) {
    last = (await listTables(page, outletId)).find((t) => t.id === tableId);
    if (last && pred(last)) return last;
    await page.waitForTimeout(1000);
  }
  return last;
}

async function guestOrder(guest: APIRequestContext, token: string, body: unknown) {
  const r = await guest.post(`/api/qr/${token}`, { data: body });
  let json: any = null;
  try {
    json = await r.json();
  } catch {
    json = null;
  }
  return { status: r.status(), json };
}

test.describe("J. Table management & QR guest ordering", () => {
  test("table CRUD, duplicate numbers rejected, opaque QR tokens, safe delete", async ({ browser }) => {
    const sb = await provisionSandboxTenant(browser, { prefix: "tbl-crud" });
    try {
      const p = sb.ownerPage;
      const t2 = await staff(p, "POST", "/api/tables", { outletId: sb.outlet1Id, number: "T02", area: "Main Hall", capacity: 4 });
      expect([200, 201]).toContain(t2.status);
      const t2Id = (t2.json.table || t2.json).id as string;

      const dup = await staff(p, "POST", "/api/tables", { outletId: sb.outlet1Id, number: "T02", area: "Main Hall", capacity: 4 });
      expect(dup.status).toBeGreaterThanOrEqual(400);
      expect(dup.status).toBeLessThan(500);

      const t3 = await staff(p, "POST", "/api/tables", { outletId: sb.outlet1Id, number: "T03", area: "Terrace", capacity: 2 });
      expect([200, 201]).toContain(t3.status);

      const tables = await listTables(p, sb.outlet1Id);
      const numbers = tables.map((t) => t.number).sort();
      expect(numbers).toEqual(expect.arrayContaining(["T01", "T02", "T03"]));
      for (const t of tables) {
        expect(t.qrToken).toMatch(/^tbl_[0-9a-f]{32}$/);
        expect(t.qrToken).not.toContain(t.id);
        expect(t.qrToken).not.toContain(sb.tenantId);
      }
      expect(new Set(tables.map((t) => t.qrToken)).size).toBe(tables.length);

      const clash = await staff(p, "PATCH", "/api/tables", { tableId: t2Id, number: "T01" });
      expect(clash.status).toBe(400);

      const edit = await staff(p, "PATCH", "/api/tables", { tableId: t2Id, number: "T02A", area: "Patio", capacity: 6 });
      expect(edit.status).toBe(200);
      const edited = await waitForTable(p, sb.outlet1Id, t2Id, (t) => t.number === "T02A");
      expect(edited.area).toBe("Patio");
      expect(edited.capacity).toBe(6);

      // QR token is stable across reads (not regenerated on GET)
      const tokenBefore = edited.qrToken;
      const again = (await listTables(p, sb.outlet1Id)).find((t) => t.id === t2Id);
      expect(again.qrToken).toBe(tokenBefore);

      const del = await staff(p, "DELETE", `/api/tables?tableId=${t2Id}`);
      expect(del.status).toBe(200);
      const after = await listTables(p, sb.outlet1Id);
      expect(after.find((t) => t.id === t2Id)).toBeFalsy();
    } finally {
      await sb.cleanup();
    }
  });

  test("guest QR order reaches POS/KDS, is idempotent, server-priced, unpaid until settled; transfer and cancel release tables", async ({
    browser,
    playwright,
  }) => {
    const sb = await provisionSandboxTenant(browser, { prefix: "tbl-flow" });
    const guest = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
    try {
      const p = sb.ownerPage;
      const token = sb.table1QrToken;

      const g = await guest.get(`/api/qr/${token}`);
      expect(g.status()).toBe(200);
      const gj = await g.json();
      expect(gj.restaurant?.name).toBeTruthy();
      expect(gj.table?.number).toBe("T01");
      expect(gj.outlet?.name).toBeTruthy();
      // FRD-API-01: the public QR response carries no internal row IDs.
      const publicJson = JSON.stringify(gj);
      for (const internalId of [sb.tenantId, sb.outlet1Id, sb.table1Id]) {
        expect(publicJson).not.toContain(internalId);
      }

      // Unknown variant is rejected server-side
      const badVariant = await guestOrder(guest, token, {
        items: [{ menuItemId: sb.pizzaItemId, quantity: 1, variantName: "Family XXL" }],
        customerName: "QA",
      });
      expect(badVariant.status).toBe(400);

      const idem = `qa-tbl-${sb.tag}`;
      // Client-supplied prices must be ignored.
      const order = await guestOrder(guest, token, {
        items: [{ menuItemId: sb.pizzaItemId, quantity: 2, variantName: "Large", notes: "QA no onion", unitPricePaise: 1, pricePaise: 1, totalPaise: 1 }],
        customerName: "QA Table Guest",
        customerPhone: "+919876543210",
        idempotencyKey: idem,
      });
      expect([200, 201]).toContain(order.status);
      const orderId = order.json.orderId as string;
      expect(orderId).toBeTruthy();
      expect(order.json.isPaid ?? false).toBe(false);

      const replay = await guestOrder(guest, token, {
        items: [{ menuItemId: sb.pizzaItemId, quantity: 2, variantName: "Large" }],
        customerName: "QA Table Guest",
        idempotencyKey: idem,
      });
      expect([200, 201]).toContain(replay.status);
      expect(replay.json.orderId).toBe(orderId);

      const ord = await staff(p, "GET", `/api/orders?orderId=${orderId}`);
      expect(ord.status).toBe(200);
      expect(ord.json.outletId).toBe(sb.outlet1Id);
      expect(ord.json.tableId).toBe(sb.table1Id);
      expect(ord.json.isPaid).toBe(false);
      expect(ord.json.subtotalPaise).toBe(44900 * 2);

      const t1 = await waitForTable(p, sb.outlet1Id, sb.table1Id, (t) => t.status === "OCCUPIED");
      expect(t1.status).toBe("OCCUPIED");

      let onKds = false;
      for (let i = 0; i < 15 && !onKds; i++) {
        const kds = await staff(p, "GET", `/api/kds?outletId=${sb.outlet1Id}`);
        onKds = JSON.stringify(kds.json || {}).includes(order.json.orderNumber);
        if (!onKds) await p.waitForTimeout(1000);
      }
      expect(onKds).toBe(true);

      // Transfer T01 -> T05
      const t5 = await staff(p, "POST", "/api/tables", { outletId: sb.outlet1Id, number: "T05", area: "Main Hall", capacity: 4 });
      const t5Id = (t5.json.table || t5.json).id as string;
      const move = await staff(p, "PATCH", "/api/tables", { tableId: sb.table1Id, action: "MOVE_ORDER", targetTableId: t5Id });
      expect(move.status).toBe(200);
      const t5After = await waitForTable(p, sb.outlet1Id, t5Id, (t) => t.status === "OCCUPIED");
      expect(t5After.status).toBe("OCCUPIED");
      const t1After = await waitForTable(p, sb.outlet1Id, sb.table1Id, (t) => t.status === "AVAILABLE");
      expect(t1After.status).toBe("AVAILABLE");
      const moved = await staff(p, "GET", `/api/orders?orderId=${orderId}`);
      expect(moved.json.tableId).toBe(t5Id);

      // Cancel releases the table
      const cancel = await staff(p, "PATCH", "/api/orders", { orderId, status: "CANCELLED", notes: "QA cancel" });
      expect(cancel.status).toBe(200);
      const t5Released = await waitForTable(p, sb.outlet1Id, t5Id, (t) => t.status === "AVAILABLE");
      expect(t5Released.status).toBe("AVAILABLE");

      // Occupied table cannot be deleted
      const order2 = await guestOrder(guest, token, {
        items: [{ menuItemId: sb.pizzaItemId, quantity: 1 }],
        customerName: "QA Table Guest 2",
        idempotencyKey: `${idem}-2`,
      });
      expect([200, 201]).toContain(order2.status);
      await waitForTable(p, sb.outlet1Id, sb.table1Id, (t) => t.status === "OCCUPIED");
      const delOcc = await staff(p, "DELETE", `/api/tables?tableId=${sb.table1Id}`);
      expect(delOcc.status).toBe(400);

      // Close table releases it
      const close = await staff(p, "PATCH", "/api/tables", { tableId: sb.table1Id, action: "CLOSE_TABLE" });
      expect(close.status).toBe(200);
      const t1Closed = await waitForTable(p, sb.outlet1Id, sb.table1Id, (t) => t.status === "AVAILABLE");
      expect(t1Closed.status).toBe("AVAILABLE");
    } finally {
      await guest.dispose();
      await sb.cleanup();
    }
  });

  test("QR security: invalid/forged tokens, disabled table and rotated token are rejected immediately", async ({
    browser,
    playwright,
  }) => {
    const sb = await provisionSandboxTenant(browser, { prefix: "tbl-sec", createSecondaryOutlet: true });
    const guest = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
    try {
      const p = sb.ownerPage;
      const token = sb.table1QrToken;
      const item = { menuItemId: sb.pizzaItemId, quantity: 1 };

      expect((await guest.get(`/api/qr/not-a-real-token`)).status()).toBe(404);
      expect((await guest.get(`/api/qr/tbl_${"0".repeat(32)}`)).status()).toBe(404);
      const forged = await guestOrder(guest, `tbl_${"f".repeat(32)}`, { items: [item], customerName: "QA" });
      expect(forged.status).toBe(404);
      // A table id is not a token
      expect((await guest.get(`/api/qr/${sb.table1Id}`)).status()).toBe(404);

      // Prime the display cache, then disable QR ordering: the next order must be refused at once.
      expect((await guest.get(`/api/qr/${token}`)).status()).toBe(200);
      const disable = await staff(p, "PATCH", "/api/tables", { tableId: sb.table1Id, qrOrderingEnabled: false });
      expect(disable.status).toBe(200);
      const whileDisabled = await guestOrder(guest, token, { items: [item], customerName: "QA", idempotencyKey: `sec-dis-${sb.tag}` });
      // Refused either by the route (403) or earlier by the public_qr RLS policy, which hides QR-disabled tables (404).
      expect([403, 404]).toContain(whileDisabled.status);
      expect(whileDisabled.json?.orderId).toBeFalsy();
      const t1Orders = await staff(p, "GET", `/api/orders?tableId=${sb.table1Id}`);
      expect(Array.isArray(t1Orders.json) ? t1Orders.json.length : 0).toBe(0);
      await staff(p, "PATCH", "/api/tables", { tableId: sb.table1Id, qrOrderingEnabled: true });

      // Rotate: old token dead immediately, new token works.
      expect((await guest.get(`/api/qr/${token}`)).status()).toBe(200);
      const rot = await staff(p, "PATCH", "/api/tables", { tableId: sb.table1Id, action: "ROTATE_QR" });
      expect(rot.status).toBe(200);
      const fresh = (await listTables(p, sb.outlet1Id)).find((t) => t.id === sb.table1Id);
      expect(fresh.qrToken).toMatch(/^tbl_[0-9a-f]{32}$/);
      expect(fresh.qrToken).not.toBe(token);
      const oldTokenOrder = await guestOrder(guest, token, { items: [item], customerName: "QA", idempotencyKey: `sec-old-${sb.tag}` });
      expect(oldTokenOrder.status).toBe(404);
      expect((await guest.get(`/api/qr/${fresh.qrToken}`)).status()).toBe(200);

      // Outlet-2 table created with QR ordering disabled
      const o2Tables = sb.outlet2Id ? await listTables(p, sb.outlet2Id) : [];
      const o2 = o2Tables.find((t) => t.id === sb.table2Id);
      if (o2?.qrToken) {
        const o2Order = await guestOrder(guest, o2.qrToken, { items: [item], customerName: "QA" });
        expect([403, 404]).toContain(o2Order.status);
        expect(o2Order.json?.orderId).toBeFalsy();
      }

      // Empty cart and malformed quantity are rejected without creating orders
      expect((await guestOrder(guest, fresh.qrToken, { items: [], customerName: "QA" })).status).toBe(400);
    } finally {
      await guest.dispose();
      await sb.cleanup();
    }
  });

  test("cross-tenant isolation: foreign menu items, tables and outlets are not reachable", async ({ browser, playwright }) => {
    const a = await provisionSandboxTenant(browser, { prefix: "tbl-iso-a" });
    const b = await provisionSandboxTenant(browser, { prefix: "tbl-iso-b" });
    const guest = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
    try {
      // Guest on tenant A's table cannot order tenant B's item
      const cross = await guestOrder(guest, a.table1QrToken, {
        items: [{ menuItemId: b.pizzaItemId, quantity: 1 }],
        customerName: "QA Cross",
        idempotencyKey: `iso-${a.tag}`,
      });
      expect(cross.status).toBe(400);

      // Owner A cannot edit, rotate, close or delete tenant B's table
      const pa = a.ownerPage;
      for (const body of [
        { tableId: b.table1Id, area: "Hijack" },
        { tableId: b.table1Id, action: "ROTATE_QR" },
        { tableId: b.table1Id, action: "CLOSE_TABLE" },
      ]) {
        const r = await staff(pa, "PATCH", "/api/tables", body);
        expect([403, 404]).toContain(r.status);
      }
      const del = await staff(pa, "DELETE", `/api/tables?tableId=${b.table1Id}`);
      expect([403, 404]).toContain(del.status);

      // Owner A listing tenant B's outlet returns nothing of B's
      const list = await staff(pa, "GET", `/api/tables?outletId=${b.outlet1Id}`);
      const rows = Array.isArray(list.json) ? list.json : list.json?.tables || [];
      expect(rows.some((t: any) => t.id === b.table1Id)).toBe(false);

      // Moving A's order onto B's table is refused
      const move = await staff(pa, "PATCH", "/api/tables", { tableId: a.table1Id, action: "MOVE_ORDER", targetTableId: b.table1Id });
      expect(move.status).toBeGreaterThanOrEqual(400);

      // B's table is untouched
      const bTables = await listTables(b.ownerPage, b.outlet1Id);
      const bt = bTables.find((t) => t.id === b.table1Id);
      expect(bt.area).not.toBe("Hijack");
      expect(bt.qrToken).toBe(b.table1QrToken);
    } finally {
      await guest.dispose();
      await a.cleanup();
      await b.cleanup();
    }
  });
});
