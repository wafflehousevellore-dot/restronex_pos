import { NextRequest, NextResponse } from "next/server";
import { getSession, resolveTenantId } from "@/lib/auth";
import { calcCheckoutTotals } from "@/lib/checkout";
import { resolveDbCouponDiscount } from "@/lib/coupon-service";
import {
  createStagingMockRazorpayOrder,
  getRazorpayKeyId,
  getRazorpayKeySecret,
  isRazorpayConfigured,
  isRazorpayTestMockEnabled,
} from "@/lib/razorpay";
import { ensureSeedPlans } from "@/lib/seed";
import { findCurrentSubscription } from "@/lib/current-subscription";
import { FREE_FOR_LIFE_MESSAGE, isFreeForLife } from "@/lib/subscription-rules";
import { withRlsTransaction } from "@/lib/rls-context";

export async function POST(req: NextRequest) {
  const { userId } = await getSession();
  if (!userId) return NextResponse.json({ error: "Sign in required — preserve plan and retry" }, { status: 401 });
  await ensureSeedPlans({ rlsContext: { userId, accessMode: "signup_flow" } });

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { planSlug, billingCycle, outletCount, coupon } = body as {
    planSlug: string;
    billingCycle: "MONTHLY" | "ANNUAL";
    outletCount?: number;
    coupon?: string;
  };
  if (!planSlug || !billingCycle) {
    return NextResponse.json({ error: "planSlug and billingCycle required" }, { status: 400 });
  }

  const normalizedCycle = String(billingCycle).toUpperCase() === "ANNUAL" ? "ANNUAL" : "MONTHLY";
  const safeOutletCount = Math.max(1, parseInt(String(outletCount || "1"), 10) || 1);

  const plan = await withRlsTransaction(
    { userId, accessMode: "signup_flow" },
    (tx) => tx.subscriptionPlan.findUnique({ where: { slug: planSlug } })
  );
  if (!plan) return NextResponse.json({ error: "Plan not found in DB" }, { status: 404 });

  if (safeOutletCount > plan.maxOutlets) {
    return NextResponse.json(
      {
        error: `Outlet count ${safeOutletCount} exceeds plan limit ${plan.maxOutlets} for ${plan.name}. Choose Growth/Business or reduce outlets.`,
      },
      { status: 400 }
    );
  }

  const tenantId = await resolveTenantId(userId);
  let totals;
  try {
    const baseTotals = calcCheckoutTotals({
      planSlug,
      billingCycle: normalizedCycle,
      outletCount: safeOutletCount,
      planPricingOverride: plan,
    });
    const cRes = coupon
      ? await withRlsTransaction(
          {
            userId,
            tenantId: tenantId || undefined,
            accessMode: tenantId ? "tenant_member" : "signup_flow",
          },
          (tx) =>
            resolveDbCouponDiscount(tx, {
              code: coupon,
              subtotalPaise: baseTotals.subtotal,
              planSlug,
              billingCycle: normalizedCycle,
              tenantId,
            })
        )
      : { valid: false, discountPaise: 0, error: undefined };
    if (coupon && !cRes.valid) {
      return NextResponse.json(
        { error: cRes.error || "Invalid or expired promo code" },
        { status: 400 }
      );
    }
    totals = calcCheckoutTotals({
      planSlug,
      billingCycle: normalizedCycle,
      outletCount: safeOutletCount,
      couponDiscountPaise: cRes.discountPaise,
      planPricingOverride: plan,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 400 });
  }

  if (tenantId) {
    const { ownerMem, freeForLife } = await withRlsTransaction(
      { userId, tenantId, accessMode: "tenant_member" },
      async (tx) => {
        const ownerMem = await tx.membership.findFirst({
          where: { userId, tenantId, status: "ACTIVE", role: "OWNER" },
        });
        return { ownerMem, freeForLife: !!ownerMem && isFreeForLife(await findCurrentSubscription(tx, tenantId)) };
      }
    );
    if (!ownerMem) {
      return NextResponse.json({ error: "Forbidden: tenant ownership required" }, { status: 403 });
    }
    if (freeForLife) {
      return NextResponse.json({ error: FREE_FOR_LIFE_MESSAGE }, { status: 409 });
    }
  }

  const receipt = `rcpt_${userId.slice(0, 8)}_${planSlug}_${Date.now().toString(36)}`;

  if (!isRazorpayConfigured()) {
    return NextResponse.json(
      { error: "Razorpay payment gateway credentials are not configured on the server. Please contact system administrator." },
      { status: 503 }
    );
  }

  let order: { id: string; amount: number; currency: string; receipt: string; status: string };
  const orderNotes = {
    tenantId: tenantId || "",
    userId,
    planSlug,
    billingCycle: normalizedCycle,
    outletCount: String(safeOutletCount),
    coupon: coupon ? String(coupon).trim().toUpperCase() : "",
    // The price the customer agreed to, honoured even if the plan changes before they pay
    amountPaise: String(totals.totalPaise),
  };
  if (isRazorpayTestMockEnabled()) {
    order = createStagingMockRazorpayOrder({
      amountPaise: totals.totalPaise,
      currency: "INR",
      receipt,
      notes: orderNotes,
    });
  } else {
    try {
      const auth = Buffer.from(`${getRazorpayKeyId()}:${getRazorpayKeySecret()}`).toString("base64");
      const r = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Basic ${auth}` },
        body: JSON.stringify({
          amount: totals.totalPaise,
          currency: "INR",
          receipt,
          notes: orderNotes,
        }),
      });
      const j = await r.json();
      if (!r.ok) {
        throw new Error(j.error?.description || `Razorpay order creation returned HTTP ${r.status}`);
      }
      order = { id: j.id, amount: j.amount, currency: j.currency, receipt: j.receipt, status: "created" };
    } catch (e: any) {
      return NextResponse.json(
        { error: `Payment gateway error: ${e.message || "Failed to create Razorpay order"}` },
        { status: 502 }
      );
    }
  }

  if (tenantId) {
    await withRlsTransaction(
      { userId, tenantId, accessMode: "tenant_member" },
      async (tx) => {
        const now = new Date();
        const existingSub = await tx.subscription.findFirst({
          where: { tenantId, planId: plan.id, status: { in: ["PENDING", "TRIALING", "ACTIVE"] } },
        });
        const subId =
          existingSub?.id ||
          (
            await tx.subscription.create({
              data: {
                tenantId,
                planId: plan.id,
                status: "PENDING",
                billingCycle: normalizedCycle,
                // Nothing is paid yet, so there is no period and no grace: see tenant-provisioning.ts
                currentPeriodStart: now,
                currentPeriodEnd: now,
                gracePeriodEndsAt: now,
              },
            })
          ).id;
        await tx.subscriptionPayment.create({
          data: {
            subscriptionId: subId,
            tenantId,
            amountPaise: totals.totalPaise,
            status: "PENDING",
            provider: "RAZORPAY",
            providerPaymentId: order.id,
            razorpayOrderId: order.id,
          },
        });
      }
    );
  }

  return NextResponse.json({
    orderId: order.id,
    amountPaise: totals.totalPaise,
    currency: "INR",
    receipt: order.receipt,
    keyId: getRazorpayKeyId(),
    planSlug,
    billingCycle: normalizedCycle,
    totals: { subtotal: totals.subtotal, gst: totals.gstPaise, total: totals.totalPaise },
  });
}
