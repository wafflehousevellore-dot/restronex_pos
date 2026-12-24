import type { Prisma } from "@/generated/prisma/client";
import { calcCheckoutTotals } from "@/lib/checkout";
import { recordCouponRedemption, resolveDbCouponDiscount } from "@/lib/coupon-service";
import { activatePaidSubscription } from "@/lib/current-subscription";
import { getRazorpayKeyId, getRazorpayKeySecret, isRazorpayConfigured } from "@/lib/razorpay";
import { applyTransactionRlsContext, withRlsTransaction } from "@/lib/rls-context";
import { ensureTenantDefaults, provisionTenantWithDefaults } from "@/lib/tenant-provisioning";

/**
 * Turning a payment that Razorpay itself confirmed into a running plan. Used by the webhook, by the
 * checkout page's status check and by the daily reconciliation, so all three agree.
 */

export class SettlementError extends Error {
  constructor(message: string, readonly statusCode: number) {
    super(message);
  }
}

type Notes = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");

/** Razorpay sends `[]` when there are no notes. */
export const cleanNotes = (notes: unknown): Notes =>
  notes && typeof notes === "object" && !Array.isArray(notes) ? (notes as Notes) : {};

/**
 * The price shown when the order was opened, written by our server into the order. It is honoured even
 * if the plan's price or a coupon changed before the customer paid. Read it only from the ORDER:
 * a browser can put its own notes on a payment.
 */
export function agreedAmountPaise(order: { amount?: unknown; notes?: unknown } | null | undefined): number | null {
  const agreed = Number(cleanNotes(order?.notes).amountPaise);
  return Number.isInteger(agreed) && agreed > 0 && agreed === Number(order?.amount) ? agreed : null;
}

export interface GatewayOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
  notes: Notes;
}
export interface GatewayPayment {
  id: string;
  amount: number;
  currency: string;
}

async function gatewayGet(path: string): Promise<any | null> {
  if (!isRazorpayConfigured()) return null;
  const auth = Buffer.from(`${getRazorpayKeyId()}:${getRazorpayKeySecret()}`).toString("base64");
  try {
    const r = await fetch(`https://api.razorpay.com/v1/${path}`, {
      headers: { Authorization: `Basic ${auth}` },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

/** The order as Razorpay holds it, with the notes our server wrote. */
export async function fetchGatewayOrder(orderId: string): Promise<GatewayOrder | null> {
  const o = await gatewayGet(`orders/${encodeURIComponent(orderId)}`);
  return o?.id
    ? { id: String(o.id), amount: Number(o.amount), currency: String(o.currency || ""), status: String(o.status || ""), notes: cleanNotes(o.notes) }
    : null;
}

export async function fetchCapturedPayment(orderId: string): Promise<GatewayPayment | null> {
  const list = await gatewayGet(`orders/${encodeURIComponent(orderId)}/payments`);
  const p = Array.isArray(list?.items)
    ? list.items.find((x: any) => x.status === "captured" && (!x.order_id || String(x.order_id) === orderId))
    : null;
  return p ? { id: String(p.id), amount: Number(p.amount), currency: String(p.currency || "").toUpperCase() } : null;
}

/** The payment row opened with the order, whether it is still waiting or was marked failed. */
export function findOpenPayment(tx: Prisma.TransactionClient, tenantId: string, orderId: string | null) {
  if (!orderId) return Promise.resolve(null);
  return tx.subscriptionPayment.findFirst({
    where: {
      tenantId,
      status: { in: ["PENDING", "FAILED"] },
      OR: [{ razorpayOrderId: orderId }, { providerPaymentId: orderId }],
    },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Records a verified payment for a restaurant that already exists. Runs inside a `webhook_system`
 * transaction pinned to that restaurant. Returns null when the payment was settled before.
 */
export async function settleTenantPayment(
  tx: Prisma.TransactionClient,
  p: {
    tenantId: string;
    planSlug: string;
    billingCycle: "MONTHLY" | "ANNUAL";
    outletCount: number;
    coupon?: string | null;
    amountPaise: number;
    currency: string;
    /** From `agreedAmountPaise`, never from the payment's own notes. */
    agreedPaise: number | null;
    paymentId: string;
    orderId: string | null;
    source: "webhook" | "reconciliation";
    now: Date;
    payloadJson?: string;
    auditMeta?: Record<string, unknown>;
  }
) {
  const lockId = `sub_settle:${p.paymentId}`;
  const settled =
    (await tx.webhookEvent.findUnique({ where: { eventId: lockId } })) ||
    (await tx.subscriptionPayment.findFirst({
      where: { OR: [{ providerPaymentId: p.paymentId }, { razorpayPaymentId: p.paymentId }], status: "COMPLETED" },
    }));
  if (settled) return null;

  const plan = await tx.subscriptionPlan.findUnique({ where: { slug: p.planSlug } });
  if (!plan) throw new SettlementError(`Unknown subscription plan '${p.planSlug}'`, 400);

  const priced = (couponDiscountPaise = 0) =>
    calcCheckoutTotals({
      planSlug: p.planSlug,
      billingCycle: p.billingCycle,
      outletCount: p.outletCount,
      couponDiscountPaise,
      planPricingOverride: plan,
    });
  const couponRes = await resolveDbCouponDiscount(tx, {
    code: p.coupon,
    subtotalPaise: priced().subtotal,
    planSlug: p.planSlug,
    billingCycle: p.billingCycle,
    tenantId: p.tenantId,
  });
  const priceNow = priced(couponRes.discountPaise).totalPaise;
  if (p.currency !== "INR" || (p.amountPaise !== priceNow && p.amountPaise !== p.agreedPaise)) {
    throw new SettlementError("Subscription payment amount or currency mismatch", 400);
  }

  // Unique: of two copies arriving together only one gets past this line
  await tx.webhookEvent.create({
    data: {
      provider: "RAZORPAY",
      eventId: lockId,
      eventType: "SUBSCRIPTION_SETTLEMENT_LOCK",
      tenantId: p.tenantId,
      payloadJson: p.payloadJson ?? "{}",
      processed: true,
      status: "PROCESSED",
      processedAt: p.now,
    },
  });

  const sub = await activatePaidSubscription(tx, {
    tenantId: p.tenantId,
    planId: plan.id,
    billingCycle: p.billingCycle,
    now: p.now,
  });

  const open = await findOpenPayment(tx, p.tenantId, p.orderId);
  const data = {
    subscriptionId: sub.id,
    amountPaise: p.amountPaise,
    status: "COMPLETED",
    providerPaymentId: p.paymentId,
    razorpayPaymentId: p.paymentId,
    razorpayOrderId: p.orderId,
    failureReason: null,
  };
  if (open) await tx.subscriptionPayment.update({ where: { id: open.id }, data });
  else await tx.subscriptionPayment.create({ data: { ...data, tenantId: p.tenantId, provider: "RAZORPAY" } });

  await recordCouponRedemption(tx, {
    couponCode: p.coupon,
    tenantId: p.tenantId,
    razorpayOrderId: p.orderId || p.paymentId,
    discountPaise: couponRes.discountPaise,
  });

  await tx.auditLog.create({
    data: {
      tenantId: p.tenantId,
      action: p.source === "webhook" ? "SUBSCRIPTION_ACTIVATED_VIA_WEBHOOK" : "SUBSCRIPTION_ACTIVATED_VIA_RECONCILIATION",
      entity: "Subscription",
      entityId: sub.id,
      metadataJson: JSON.stringify({ paymentId: p.paymentId, amountPaise: p.amountPaise, planSlug: p.planSlug, ...p.auditMeta }),
    },
  });
  return sub;
}

/** Everything our server wrote into an order when it was opened. */
export function readOrderNotes(notes: Notes) {
  const cycle = text(notes.billingCycle).toUpperCase();
  return {
    userId: text(notes.userId),
    tenantId: text(notes.tenantId) || null,
    planSlug: text(notes.planSlug),
    billingCycle: cycle === "MONTHLY" || cycle === "ANNUAL" ? (cycle as "MONTHLY" | "ANNUAL") : null,
    outletCount: Math.max(1, parseInt(text(notes.outletCount) || "1", 10) || 1),
    coupon: text(notes.coupon) || undefined,
  };
}

export type OwnerSettlement = {
  subscriptionId: string | null;
  tenantId: string | null;
  createdNewTenant: boolean;
  deduped: boolean;
};

/**
 * Settles a captured payment on behalf of the person who opened the order. Creates their restaurant
 * when they do not have one yet, which is why the webhook needs it too: a new customer may pay and
 * close the browser. `order` and `payment` must come from Razorpay, not from a browser.
 */
export async function settleOrderForOwner(opts: {
  userId: string;
  order: GatewayOrder;
  payment: GatewayPayment;
  resolveTenantId: () => Promise<string | null>;
}): Promise<OwnerSettlement> {
  const { userId, order, payment } = opts;
  const orderId = order.id;
  const paymentId = payment.id;
  const n = readOrderNotes(order.notes);
  if (!n.userId || n.userId !== userId) {
    throw new SettlementError("Forbidden: order does not belong to authenticated user", 403);
  }
  if (!n.planSlug || !n.billingCycle) throw new SettlementError("Order is missing verified plan metadata", 400);
  const { planSlug, billingCycle, outletCount, coupon: couponCode } = n;

  const plan = await withRlsTransaction({ userId, accessMode: "signup_flow" }, (tx) =>
    tx.subscriptionPlan.findUnique({ where: { slug: planSlug } })
  );
  if (!plan) throw new SettlementError("Plan not found", 404);

  const priced = (couponDiscountPaise = 0) =>
    calcCheckoutTotals({ planSlug, billingCycle, outletCount, couponDiscountPaise, planPricingOverride: plan });
  const agreed = agreedAmountPaise(order);
  if (!agreed && outletCount > plan.maxOutlets) {
    throw new SettlementError(`Outlet count exceeds plan limit ${plan.maxOutlets}`, 400);
  }
  const couponRes = couponCode
    ? await withRlsTransaction(
        { userId, tenantId: n.tenantId || undefined, accessMode: n.tenantId ? "tenant_member" : "signup_flow" },
        (tx) =>
          resolveDbCouponDiscount(tx, {
            code: couponCode,
            subtotalPaise: priced().subtotal,
            planSlug,
            billingCycle,
            tenantId: n.tenantId,
          })
      )
    : { valid: false, discountPaise: 0 };
  const expected = agreed ?? priced(couponRes.discountPaise).totalPaise;
  if (payment.currency !== "INR" || payment.amount !== expected || order.amount !== expected) {
    throw new SettlementError("Captured payment amount or currency does not match subscription plan price", 400);
  }

  const settledPayment = { OR: [{ providerPaymentId: paymentId }, { razorpayPaymentId: paymentId }], status: "COMPLETED" };
  const activeTenantId = n.tenantId || (await opts.resolveTenantId());
  if (activeTenantId) {
    const { owner, dup } = await withRlsTransaction(
      { userId, tenantId: activeTenantId, accessMode: "tenant_member" },
      async (tx) => ({
        owner: await tx.membership.findFirst({
          where: { userId, tenantId: activeTenantId, status: "ACTIVE", role: "OWNER" },
        }),
        dup: await tx.subscriptionPayment.findFirst({ where: settledPayment }),
      })
    );
    if (!owner) throw new SettlementError("Forbidden: tenant ownership required", 403);
    if (dup) {
      if (dup.tenantId !== activeTenantId) throw new SettlementError("Forbidden", 403);
      return { subscriptionId: dup.subscriptionId, tenantId: activeTenantId, createdNewTenant: false, deduped: true };
    }
  }

  const user = await withRlsTransaction({ userId, accessMode: "tenant_discovery" }, (tx) =>
    tx.user.findUnique({ where: { id: userId } })
  );
  if (!user) throw new SettlementError("Account not found", 404);
  const pendingReg = await withRlsTransaction({ userId, userEmail: user.email, accessMode: "signup_flow" }, (tx) =>
    tx.pendingRegistration.findFirst({
      where: { email: user.email, status: "PENDING" },
      orderBy: { createdAt: "desc" },
    })
  );
  const now = new Date();

  try {
    return await withRlsTransaction(
      { userId, userEmail: user.email, registrationId: pendingReg?.id ?? null, tenantId: activeTenantId, accessMode: "signup_flow" },
      async (tx) => {
        await tx.webhookEvent.create({
          data: {
            provider: "RAZORPAY_VERIFY",
            eventId: `sub_settle:${paymentId}`,
            tenantId: activeTenantId,
            payloadJson: JSON.stringify({ orderId, paymentId, planSlug, billingCycle, userId }),
            processed: true,
            status: "PROCESSED",
            processedAt: now,
          },
        });

        let tenantId = activeTenantId;
        let createdNewTenant = false;
        if (!tenantId) {
          const newTenantId = `ten_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
          await applyTransactionRlsContext(tx, {
            userId,
            userEmail: user.email,
            registrationId: pendingReg?.id ?? null,
            tenantId: newTenantId,
            accessMode: "signup_flow",
          });
          const slug = `t-${userId.slice(0, 6)}-${Date.now().toString(36)}`;
          const name = pendingReg?.businessName || (user.name ? `${user.name}'s Restaurant` : `Restaurant ${slug}`);
          const phone = pendingReg?.phone || "+91 90000 00000";
          const provisioned = await provisionTenantWithDefaults(tx, {
            tenantId: newTenantId,
            name,
            slug,
            businessType: pendingReg?.restaurantType || "Restaurant",
            email: user.email,
            phone,
            country: "IN",
            timeZone: "Asia/Kolkata",
            currency: "INR",
            onboardingStep: 1,
            ownerUserId: userId,
            outlet: {
              name: `${name} — Main Outlet`,
              slug: `main-outlet-${newTenantId.slice(-6).toLowerCase()}`,
              address: "Primary Outlet",
              city: "Primary City",
              phone,
            },
          });
          tenantId = provisioned.tenant.id;
          createdNewTenant = true;
        }

        if (pendingReg) {
          await tx.pendingRegistration.update({
            where: { id: pendingReg.id },
            data: { status: "ACTIVATED", paymentId, clerkUserId: userId, tenantId },
          });
        }

        await applyTransactionRlsContext(tx, { userId, tenantId, accessMode: "tenant_member" });
        if (await tx.subscriptionPayment.findFirst({ where: settledPayment })) throw new Error("ALREADY_SETTLED");
        // Older restaurants can be missing a default outlet, settings or tax rates
        if (!createdNewTenant) await ensureTenantDefaults(tx, tenantId);

        const sub = await activatePaidSubscription(tx, { tenantId, planId: plan.id, billingCycle, now });
        const open = await findOpenPayment(tx, tenantId, orderId);
        const data = {
          subscriptionId: sub.id,
          amountPaise: payment.amount,
          status: "COMPLETED",
          providerPaymentId: paymentId,
          razorpayOrderId: orderId,
          razorpayPaymentId: paymentId,
          failureReason: null,
        };
        if (open) await tx.subscriptionPayment.update({ where: { id: open.id }, data });
        else await tx.subscriptionPayment.create({ data: { ...data, tenantId, provider: "RAZORPAY" } });

        await recordCouponRedemption(tx, {
          couponCode,
          tenantId,
          razorpayOrderId: orderId,
          discountPaise: couponRes.discountPaise,
        });
        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "SUBSCRIPTION_ACTIVATED",
            entity: "Subscription",
            entityId: sub.id,
            metadataJson: JSON.stringify({ planSlug, billingCycle, amountPaise: payment.amount, paymentId, orderId }),
          },
        });
        return { subscriptionId: sub.id, tenantId, createdNewTenant, deduped: false };
      }
    );
  } catch (err: any) {
    if (err?.code !== "P2002" && err?.message !== "ALREADY_SETTLED") throw err;
    const tenantId = activeTenantId || (await opts.resolveTenantId());
    const done = tenantId
      ? await withRlsTransaction({ userId, tenantId, accessMode: "tenant_member" }, (tx) =>
          tx.subscriptionPayment.findFirst({ where: settledPayment })
        )
      : null;
    return { subscriptionId: done?.subscriptionId ?? null, tenantId, createdNewTenant: false, deduped: true };
  }
}
