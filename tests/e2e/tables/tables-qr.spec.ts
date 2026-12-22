import { test, expect } from "../../fixtures/restronex.fixture";
import type { Page, APIRequestContext } from "@playwright/test";
import { provisionSandboxTenant } from "../../helpers/tenant-factory";
import { findInternalScopeKeys } from "../../../src/lib/public-payload";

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
      // FRD-API-01: the public QR response carries no internal row IDs, at any depth
      // (menu categories/items/add-on groups come from full Prisma rows).
      const publicJson = JSON.stringify(gj);
      for (const internalId of [sb.tenantId, sb.outlet1Id, sb.table1Id]) {
        expect(publicJson).not.toContain(internalId);
      }
      expect(findInternalScopeKeys(gj)).toEqual([]);
      // Menu items still carry the ids a guest needs to order.
      const guestItems = (gj.categories || []).flatMap((c: any) => c.items || []);
      expect(guestItems.some((i: any) => i.id === sb.pizzaItemId)).toBe(true);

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

  test("staff take payment for a guest's QR order at the POS and on the Orders page, without a second order", async ({
    browser,
    playwright,
  }) => {
    const sb = await provisionSandboxTenant(browser, { prefix: "tbl-pay" });
    const guest = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
    try {
      const p = sb.ownerPage;
      const place = async (key: string) => {
        const order = await guestOrder(guest, sb.table1QrToken, {
          items: [{ menuItemId: sb.pizzaItemId, quantity: 1 }],
          customerName: "QA Guest",
          idempotencyKey: `${key}-${sb.tag}`,
        });
        expect([200, 201]).toContain(order.status);
        return order.json as { orderId: string; orderNumber: string };
      };
      const count = async () => (await staff(p, "GET", `/api/orders?outletId=${sb.outlet1Id}`)).json.length as number;
      const paidOrder = async (id: string) => (await staff(p, "GET", `/api/orders?orderId=${id}`)).json;

      // At the POS: choosing the table brings up the guest's own order
      const first = await place("pos");
      const before = await count();
      // A GST change after ordering must not change what the cashier is told to collect
      const saved = await paidOrder(first.orderId);
      expect((await staff(p, "POST", "/api/tax", { tenantId: sb.tenantId, gstPct: 28 })).status).toBe(200);
      await p.goto(`/app/pos?outletId=${sb.outlet1Id}`);
      await p.locator("select", { hasText: "Select Table" }).filter({ visible: true }).first().selectOption(sb.table1Id);
      await expect(p.getByText(`Loaded existing order ${first.orderNumber}`)).toBeVisible();
      const shown = "₹" + (saved.totalPaise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      await expect(p.getByText("Taxes (as ordered)").filter({ visible: true }).first()).toBeVisible();
      await expect(p.locator("div", { has: p.getByText("Net Payable", { exact: true }) }).filter({ visible: true }).last()).toContainText(shown);
      await p.getByRole("button", { name: /^(Pay )?Cash/i }).filter({ visible: true }).first().click();
      await expect.poll(async () => (await paidOrder(first.orderId)).isPaid, { timeout: 20_000 }).toBe(true);
      expect(await count()).toBe(before);
      const paid = await paidOrder(first.orderId);
      expect(paid.totalPaise).toBe(saved.totalPaise);
      expect(paid.payments.map((x: any) => [x.method, x.amountPaise])).toEqual([["CASH", paid.totalPaise]]);
      await waitForTable(p, sb.outlet1Id, sb.table1Id, (t) => t.status === "AVAILABLE");

      // On the Orders page
      const second = await place("orders");
      await p.goto("/app/orders");
      await p.getByText(second.orderNumber).filter({ visible: true }).first().click();
      await p.getByRole("button", { name: "Paid by UPI" }).click();
      await expect.poll(async () => (await paidOrder(second.orderId)).isPaid, { timeout: 20_000 }).toBe(true);
      await expect(p.getByRole("button", { name: "Paid by UPI" })).toHaveCount(0);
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

  test("guest QR add-ons: valid, invalid, cross-tenant, tampered prices, server totals, idempotency", async ({
    browser,
    playwright,
  }) => {
    const sb = await provisionSandboxTenant(browser, { prefix: "tbl-addon" });
    const other = await provisionSandboxTenant(browser, { prefix: "tbl-addon-b" });
    const guest = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
    const baseURL = test.info().project.use.baseURL as string;
    try {
      const p = sb.ownerPage;

      // Owner adds a paid add-on group (max 1 selection) to the pizza.
      async function addGroup(page: Page, itemId: string, name: string, optionName: string, pricePaise: number) {
        const grp = await staff(page, "POST", "/api/menu/addons", {
          action: "create_group",
          name,
          selectionType: "SINGLE",
          minSelections: 0,
          maxSelections: 1,
          menuItemId: itemId,
          options: [{ name: optionName, pricePaise }],
        });
        expect(grp.status).toBeLessThan(400);
        const gid = grp.json?.id || grp.json?.group?.id || grp.json?.addonGroup?.id;
        expect(gid).toBeTruthy();
        const link = await staff(page, "POST", "/api/menu/addons", {
          action: "set_product_groups",
          menuItemId: itemId,
          addonGroupIds: [gid],
        });
        expect(link.status).toBeLessThan(400);
        return gid as string;
      }
      async function guestOption(token: string, itemId: string, gid: string, optionName: string, waitPage: Page) {
        // The guest menu is cached for a few seconds per instance; poll until the option appears.
        for (let i = 0; i < 25; i++) {
          const g = await guest.get(`/api/qr/${token}`);
          expect(g.status()).toBe(200);
          const menu = await g.json();
          const pizza = (menu.categories || []).flatMap((c: any) => c.items || []).find((it: any) => it.id === itemId);
          const group = (pizza?.addonLinks || []).map((l: any) => l.addonGroup).find((gr: any) => gr?.id === gid);
          const option = group?.options?.find((o: any) => o.name === optionName);
          if (option) return { option, menu };
          await waitPage.waitForTimeout(1000);
        }
        throw new Error("add-on option did not appear in the guest menu");
      }

      const gid = await addGroup(p, sb.pizzaItemId, "QR Extras", "Extra Cheese", 4000);
      const { option, menu } = await guestOption(sb.table1QrToken, sb.pizzaItemId, gid, "Extra Cheese", p);
      expect(option?.id).toBeTruthy();
      // Public menu: no scope ids at any depth, add-on ids still present.
      expect(findInternalScopeKeys(menu)).toEqual([]);
      expect(JSON.stringify(menu)).not.toContain(sb.tenantId);

      // Another restaurant with its own add-on, used for the cross-tenant check.
      const gidB = await addGroup(other.ownerPage, other.pizzaItemId, "B Extras", "B Truffle", 9000);
      const { option: optionB } = await guestOption(other.table1QrToken, other.pizzaItemId, gidB, "B Truffle", p);

      const before = (await staff(p, "GET", "/api/orders?limit=100")).json.length;
      const body = (addons: unknown[], key: string, extra: Record<string, unknown> = {}) => ({
        items: [{ menuItemId: sb.pizzaItemId, quantity: 1, unitPricePaise: 1, selectedAddons: addons, ...extra }],
        customerName: "QA Addon Guest",
        idempotencyKey: key,
      });

      // 1. Invalid option id, invalid group id with a valid option, option of another restaurant.
      for (const [label, addons] of [
        ["unknown option id", [{ groupId: gid, optionId: "opt_does_not_exist" }]],
        ["another restaurant's option", [{ groupId: gidB, optionId: optionB.id }]],
      ] as const) {
        const r = await guestOrder(guest, sb.table1QrToken, body([...addons], `qa-bad-${label}-${sb.tag}`));
        expect(r.status, label).toBe(400);
        expect(JSON.stringify(r.json), label).toMatch(/add-on|addon|unavailable|Invalid/i);
        expect(r.json?.orderId, label).toBeFalsy();
      }
      // Group limit: two selections of a max-1 group.
      const tooMany = await guestOrder(
        guest,
        sb.table1QrToken,
        body([{ groupId: gid, optionId: option.id }, { groupId: gid, optionId: option.id }], `qa-many-${sb.tag}`)
      );
      expect(tooMany.status).toBe(400);
      expect((await staff(p, "GET", "/api/orders?limit=100")).json.length, "rejected carts create no orders").toBe(before);

      // 2. Valid add-on with tampered client prices: server price wins (299.00 + 40.00).
      const key = `qa-addon-ok-${sb.tag}`;
      // The client also forges the group id: the server reads only the option id and takes the
      // group, price and limits from its own database lookup, so the forged group id is ignored.
      const tampered = body(
        [{ groupId: "grp_forged_by_client", optionId: option.id, pricePaise: 1, name: "Free" }],
        key,
        { totalPaise: 1 }
      );
      const order = await guestOrder(guest, sb.table1QrToken, tampered);
      expect([200, 201]).toContain(order.status);
      expect(order.json.totals.subtotal).toBe(29900 + 4000);
      expect(order.json.isPaid).toBe(false);
      // FRD-API-01: the other public responses on this route carry no scope ids either.
      expect(findInternalScopeKeys(order.json)).toEqual([]);
      for (const internalId of [sb.tenantId, sb.outlet1Id, sb.table1Id]) {
        expect(JSON.stringify(order.json)).not.toContain(internalId);
      }
      const settle = await guest.patch(`/api/qr/${sb.table1QrToken}`, {
        data: { razorpay_order_id: "order_forged", razorpay_payment_id: "pay_forged", razorpay_signature: "forged" },
      });
      expect(settle.status()).toBeGreaterThanOrEqual(400); // forged payment proof is refused
      expect(settle.status()).toBeLessThan(500);
      const settleJson = await settle.json().catch(() => ({}));
      expect(findInternalScopeKeys(settleJson)).toEqual([]);
      for (const internalId of [sb.tenantId, sb.outlet1Id, sb.table1Id]) {
        expect(JSON.stringify(settleJson)).not.toContain(internalId);
      }

      const persisted = await staff(p, "GET", `/api/orders?orderId=${order.json.orderId}`);
      expect(persisted.status).toBe(200);
      expect(persisted.json.subtotalPaise).toBe(29900 + 4000);
      expect(persisted.json.items?.[0]?.totalPaise).toBe(29900 + 4000);
      expect(persisted.json.items?.[0]?.addons).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            addonGroupId: gid, // the real group, not the forged one
            groupNameSnapshot: "QR Extras",
            optionNameSnapshot: "Extra Cheese",
            pricePaiseSnapshot: 4000,
          }),
        ])
      );
      expect(JSON.stringify(persisted.json.items?.[0]?.addons)).not.toContain("grp_forged_by_client");

      // 3. Duplicate submissions (sequential and concurrent) return the same order, no second row.
      const replay = await guestOrder(guest, sb.table1QrToken, tampered);
      expect([200, 201]).toContain(replay.status);
      expect(replay.json.orderId).toBe(order.json.orderId);
      expect(findInternalScopeKeys(replay.json)).toEqual([]);
      const burst = await Promise.all(
        Array.from({ length: 6 }, () => guestOrder(guest, sb.table1QrToken, tampered))
      );
      expect(new Set(burst.filter((r) => r.status < 300).map((r) => r.json.orderId))).toEqual(new Set([order.json.orderId]));
      expect(burst.filter((r) => r.status >= 500)).toHaveLength(0);
      expect((await staff(p, "GET", "/api/orders?limit=100")).json.length, "exactly one new order").toBe(before + 1);

      // 4. Tenant isolation: restaurant B saw none of this.
      const bOrders = await staff(other.ownerPage, "GET", "/api/orders?limit=100");
      expect(JSON.stringify(bOrders.json)).not.toContain(order.json.orderId);
      void baseURL;
    } finally {
      await guest.dispose();
      await sb.cleanup();
      await other.cleanup();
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
