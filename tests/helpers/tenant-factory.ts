import crypto from "node:crypto";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { buildSyntheticRestaurantData, uniqueTag } from "../data/synthetic-restaurants";
import {
  createSyntheticClerkUser,
  deleteClerkUser,
  signInWithClerkTicket,
  type CreatedClerkUser,
} from "./clerk";
import { resolvePlaywrightEnv } from "./env";

export interface ProvisionedSandbox {
  tag: string;
  data: ReturnType<typeof buildSyntheticRestaurantData>;
  ownerClerk: CreatedClerkUser;
  ownerCtx: BrowserContext;
  ownerPage: Page;
  tenantId: string;
  outlet1Id: string;
  outlet2Id?: string;
  taxRateBps: number;
  pizzaCategoryId: string;
  pizzaItemId: string;
  beverageCategoryId: string;
  beverageItemId: string;
  table1Id: string;
  table1QrToken: string;
  table2Id?: string;
  createdClerkIds: string[];
  cleanup: () => Promise<void>;
}

export async function provisionSandboxTenant(
  browser: Browser,
  options: {
    prefix?: string;
    createSecondaryOutlet?: boolean;
    configureUpi?: boolean;
    taxRateBpsPerComponent?: number;
  } = {}
): Promise<ProvisionedSandbox> {
  const tag = uniqueTag(options.prefix || "pw");
  const data = buildSyntheticRestaurantData(tag);
  const { razorpayKeySecret } = resolvePlaywrightEnv();
  const createdClerkIds: string[] = [];

  const ownerClerk = await createSyntheticClerkUser(data.ownerEmail, "PW", "Owner");
  createdClerkIds.push(ownerClerk.id);

  const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ownerPage = await ownerCtx.newPage();

  try {
    await signInWithClerkTicket(ownerPage, ownerClerk.id, "/get-started?plan=growth");

    const pendingRes = await ownerPage.evaluate(
      async ({ businessName, ownerName, email, phone }) => {
        const r = await fetch("/api/pending-registrations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            businessName,
            ownerName,
            email,
            phone,
            planSlug: "growth",
            billingCycle: "MONTHLY",
            outletCount: 1,
          }),
        });
        return { status: r.status, body: await r.json() };
      },
      {
        businessName: data.restaurantName,
        ownerName: "PW Owner",
        email: data.ownerEmail,
        phone: "+919000001101",
      }
    );
    if (pendingRes.status !== 200) {
      throw new Error(`Pending registration failed: ${JSON.stringify(pendingRes)}`);
    }

    const orderCreate = await ownerPage.evaluate(async () => {
      const r = await fetch("/api/checkout/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planSlug: "growth", billingCycle: "MONTHLY", outletCount: 1 }),
      });
      return { status: r.status, body: await r.json() };
    });
    if (orderCreate.status !== 200) {
      throw new Error(`Checkout create-order failed: ${JSON.stringify(orderCreate)}`);
    }

    const rzpOrderId = orderCreate.body.orderId || orderCreate.body.id;
    const payId = `pay_pw_${tag}`;
    const sig = crypto
      .createHmac("sha256", razorpayKeySecret)
      .update(`${rzpOrderId}|${payId}`)
      .digest("hex");

    const verifyRes = await ownerPage.evaluate(
      async ({ oid, pid, sig }) => {
        const r = await fetch("/api/checkout/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            razorpay_order_id: oid,
            razorpay_payment_id: pid,
            razorpay_signature: sig,
            planSlug: "growth",
            billingCycle: "MONTHLY",
            outletCount: 1,
          }),
        });
        return { status: r.status, body: await r.json() };
      },
      { oid: rzpOrderId, pid: payId, sig }
    );
    if (verifyRes.status !== 200 || verifyRes.body.subscriptionStatus !== "ACTIVE") {
      throw new Error(`Checkout verify failed: ${JSON.stringify(verifyRes)}`);
    }

    const tenantsJson = await ownerPage.evaluate(async () => {
      const r = await fetch("/api/tenants");
      return await r.json();
    });
    const tenantId: string = Array.isArray(tenantsJson)
      ? tenantsJson[0]?.tenantId || tenantsJson[0]?.tenant?.id
      : tenantsJson?.activeTenantId || tenantsJson?.tenants?.[0]?.id;

    // Onboarding steps 1..3
    for (const payload of [
      {
        step: 1,
        name: data.restaurantName,
        businessType: "Casual Dining",
        phone: "+919000001101",
        email: data.ownerEmail,
      },
      {
        step: 2,
        address: data.primaryOutlet.address,
        city: data.primaryOutlet.city,
        state: "Karnataka",
        pincode: "560001",
        country: "IN",
      },
      {
        step: 3,
        outletName: data.primaryOutlet.name,
        outletAddress: data.primaryOutlet.address,
        outletCity: data.primaryOutlet.city,
        outletPhone: data.primaryOutlet.phone,
        serviceModes: ["DINE_IN", "TAKEAWAY"],
      },
    ]) {
      const st = await ownerPage.evaluate(async (p) => {
        const r = await fetch("/api/onboarding/step", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(p),
        });
        return r.status;
      }, payload);
      if (st !== 200) throw new Error(`Onboarding step failed (${st}): ${JSON.stringify(payload)}`);
    }

    const outletsRes = await ownerPage.evaluate(async () => (await fetch("/api/outlets")).json());
    const outlet1Id: string = outletsRes.outlets[0].id;

    let outlet2Id: string | undefined;
    if (options.createSecondaryOutlet) {
      const o2 = await ownerPage.evaluate(async (o) => {
        const r = await fetch("/api/outlets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: o.name,
            address: o.address,
            city: o.city,
            phone: o.phone,
            serviceModes: ["TAKEAWAY", "DELIVERY"],
          }),
        });
        return await r.json();
      }, data.secondaryOutlet);
      outlet2Id = o2?.outlet?.id;
    }

    // Configure GST rates (defaults to 2.5% + 2.5% = 5% for consistency)
    const rateBps = options.taxRateBpsPerComponent ?? 250;
    const taxData = await ownerPage.evaluate(async () => (await fetch("/api/tax")).json());
    for (const tc of taxData.taxConfigs || []) {
      await ownerPage.evaluate(
        async ({ id, name, rateBps }) => {
          await fetch("/api/tax", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, name, rateBps, isActive: true }),
          });
        },
        { id: tc.id, name: tc.name, rateBps }
      );
    }

    // Tables
    const tbl1 = await ownerPage.evaluate(async (outletId) => {
      const r = await fetch("/api/tables", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outletId,
          number: "T01",
          area: "Main Hall",
          capacity: 4,
          qrOrderingEnabled: true,
        }),
      });
      return await r.json();
    }, outlet1Id);
    const t1Obj = tbl1.table || tbl1;

    let table2Id: string | undefined;
    if (outlet2Id) {
      const tbl2 = await ownerPage.evaluate(async (outletId) => {
        const r = await fetch("/api/tables", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            outletId,
            number: "T99_O2",
            area: "Kiosk",
            capacity: 2,
            qrOrderingEnabled: false,
          }),
        });
        return await r.json();
      }, outlet2Id);
      table2Id = (tbl2.table || tbl2)?.id;
    }

    // Menu categories & items
    const cat1 = await ownerPage.evaluate(async (name) => {
      const r = await fetch("/api/menu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "category", name, sortOrder: 1 }),
      });
      return await r.json();
    }, data.menu.pizzaCategory);

    const cat2 = await ownerPage.evaluate(async (name) => {
      const r = await fetch("/api/menu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "category", name, sortOrder: 2 }),
      });
      return await r.json();
    }, data.menu.beverageCategory);

    const item1 = await ownerPage.evaluate(
      async ({ categoryId, name }) => {
        const r = await fetch("/api/menu", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "item",
            name,
            categoryId,
            pricePaise: 29900,
            isVeg: true,
            variants: [
              { name: "Regular", pricePaise: 29900 },
              { name: "Large", pricePaise: 44900 },
            ],
          }),
        });
        return await r.json();
      },
      { categoryId: cat1.id, name: data.menu.margheritaName }
    );

    const item2 = await ownerPage.evaluate(
      async ({ categoryId, name }) => {
        const r = await fetch("/api/menu", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "item",
            name,
            categoryId,
            pricePaise: 15000,
            isVeg: true,
          }),
        });
        return await r.json();
      },
      { categoryId: cat2.id, name: data.menu.coffeeName }
    );

    // Finish onboarding 4..10
    for (const payload of [
      {
        step: 4,
        cgstRate: rateBps,
        sgstRate: rateBps,
        receiptHeader: data.restaurantName,
        receiptFooter: "Thank you for visiting!",
      },
      { step: 5 },
      { step: 6, staff: [] },
      { step: 7, autoSendInvoice: false },
      { step: 8, printerType: "thermal", printerWidth: "80mm" },
      { step: 9, tableCount: 1, enableKOT: true },
      { step: 10 },
    ]) {
      await ownerPage.evaluate(async (p) => {
        await fetch("/api/onboarding/step", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(p),
        });
      }, payload);
    }

    if (options.configureUpi !== false) {
      await ownerPage.evaluate(
        async ({ upiId, merchantName }) => {
          await fetch("/api/settings/payments", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              provider: "DIRECT_UPI",
              upiId,
              merchantName,
              isEnabled: true,
              cashEnabled: true,
            }),
          });
        },
        { upiId: data.upiVpa, merchantName: data.restaurantName }
      );
    }

    const cleanup = async () => {
      await ownerCtx.close().catch(() => {});
      for (const id of createdClerkIds) {
        await deleteClerkUser(id);
      }
    };

    return {
      tag,
      data,
      ownerClerk,
      ownerCtx,
      ownerPage,
      tenantId,
      outlet1Id,
      outlet2Id,
      taxRateBps: rateBps * 2,
      pizzaCategoryId: cat1.id,
      pizzaItemId: item1.id,
      beverageCategoryId: cat2.id,
      beverageItemId: item2.id,
      table1Id: t1Obj.id,
      table1QrToken: t1Obj.qrToken,
      table2Id,
      createdClerkIds,
      cleanup,
    };
  } catch (err) {
    await ownerCtx.close().catch(() => {});
    for (const id of createdClerkIds) {
      await deleteClerkUser(id);
    }
    throw err;
  }
}
