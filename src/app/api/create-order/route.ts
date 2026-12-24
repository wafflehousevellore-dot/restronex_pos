import { NextRequest, NextResponse } from "next/server";
import { getSession, resolveTenantId } from "@/lib/auth";
import { calcCheckoutTotals } from "@/lib/checkout";
import { resolveDbCouponDiscount } from "@/lib/coupon-service";
import { ensureSeedPlans } from "@/lib/seed";
import { getRazorpayClient, getRazorpayKeyId, getRazorpayKeySecret } from "@/lib/razorpay";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  authErrorResponse,
  requireOutletAccess,
  requireStaffContext,
} from "@/lib/server-auth";

export async function POST(req: NextRequest) {
  try {
    const { userId } = await getSession();
    if (!userId) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const keyId = getRazorpayKeyId();
    const keySecret = getRazorpayKeySecret();
    if (!keyId || !keySecret) {
      return NextResponse.json(
        { error: "Razorpay credentials not configured or unauthorized" },
        { status: 503 }
      );
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }

    const { planSlug, billingCycle, outletCount, coupon, orderId, receipt } = body || {};

    let authoritativeAmountPaise = 0;
    let authoritativeCurrency = "INR";
    let safeNotes: Record<string, string> = { userId };

    if (orderId) {
      let staffCtx: Awaited<ReturnType<typeof requireStaffContext>>;
      try {
        staffCtx = await requireStaffContext({
          requireSubscription: true,
          tenantId: typeof body.tenantId === "string" && body.tenantId.trim() ? body.tenantId.trim() : undefined,
          permission: "pos.process_payment",
        });
      } catch (authErr) {
        return authErrorResponse(authErr);
      }

      const dbOrder = await withRlsTransaction(
        {
          userId: staffCtx.user.id,
          clerkUserId: staffCtx.user.clerkUserId ?? null,
          tenantId: staffCtx.membership.tenantId,
          outletId: staffCtx.membership.outletId ?? null,
          accessMode: "tenant_member",
        },
        (tx) =>
          tx.order.findUnique({
            where: { id: String(orderId) },
            include: { tenant: { select: { currency: true } } },
          })
      );
      if (!dbOrder) {
        return NextResponse.json({ error: "Order not found" }, { status: 404 });
      }
      if (dbOrder.tenantId !== staffCtx.membership.tenantId) {
        return NextResponse.json({ error: "Forbidden: Cross-tenant order access denied" }, { status: 403 });
      }
      try {
        await requireOutletAccess(staffCtx.membership, dbOrder.outletId);
      } catch (authErr) {
        return authErrorResponse(authErr);
      }
      authoritativeAmountPaise = dbOrder.totalPaise;
      authoritativeCurrency = (dbOrder.tenant?.currency || "INR").toUpperCase();
      safeNotes = {
        userId,
        tenantId: dbOrder.tenantId,
        outletId: dbOrder.outletId,
        orderId: dbOrder.id,
      };
    } else if (planSlug && billingCycle) {
      // Server-side subscription plan price lookup from DB (never trust client amount)
      await ensureSeedPlans({ rlsContext: { userId, accessMode: "signup_flow" } });
      const normalizedCycle = String(billingCycle).toUpperCase() === "ANNUAL" ? "ANNUAL" : "MONTHLY";
      const safeOutlets = Math.max(1, parseInt(String(outletCount || "1"), 10) || 1);

      const plan = await withRlsTransaction(
        { userId, accessMode: "signup_flow" },
        (tx) => tx.subscriptionPlan.findUnique({ where: { slug: String(planSlug) } })
      );
      if (!plan) {
        return NextResponse.json({ error: "Subscription plan not found" }, { status: 404 });
      }
      if (safeOutlets > plan.maxOutlets) {
        return NextResponse.json(
          { error: `Outlet count exceeds plan limit ${plan.maxOutlets}` },
          { status: 400 }
        );
      }

      const tenantId = await resolveTenantId(userId);
      const baseTotals = calcCheckoutTotals({
        planSlug: String(planSlug),
        billingCycle: normalizedCycle,
        outletCount: safeOutlets,
        planPricingOverride: plan,
      });
      const couponRes = coupon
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
                planSlug: String(planSlug),
                billingCycle: normalizedCycle,
                tenantId,
              })
          )
        : { valid: false, discountPaise: 0, error: undefined };
      if (coupon && !couponRes.valid) {
        return NextResponse.json(
          { error: couponRes.error || "Invalid or expired promo code" },
          { status: 400 }
        );
      }
      const totals = calcCheckoutTotals({
        planSlug: String(planSlug),
        billingCycle: normalizedCycle,
        outletCount: safeOutlets,
        couponDiscountPaise: couponRes.discountPaise,
        planPricingOverride: plan,
      });
      if (tenantId) {
        const ownerMem = await withRlsTransaction(
          { userId, tenantId, accessMode: "tenant_member" },
          (tx) =>
            tx.membership.findFirst({
              where: { userId, tenantId, status: "ACTIVE", role: "OWNER" },
            })
        );
        if (!ownerMem) {
          return NextResponse.json({ error: "Forbidden: tenant ownership required" }, { status: 403 });
        }
      }

      authoritativeAmountPaise = totals.totalPaise;
      authoritativeCurrency = "INR";
      safeNotes = {
        userId,
        tenantId: tenantId || "",
        planSlug: String(planSlug),
        billingCycle: normalizedCycle,
        outletCount: String(safeOutlets),
        coupon: coupon ? String(coupon).trim().toUpperCase() : "",
        amountPaise: String(totals.totalPaise),
      };
    } else {
      return NextResponse.json(
        { error: "Client-supplied arbitrary amounts are disallowed; specify planSlug/billingCycle or orderId" },
        { status: 400 }
      );
    }

    if (!Number.isInteger(authoritativeAmountPaise) || authoritativeAmountPaise < 100) {
      return NextResponse.json(
        { error: "Resolved payment amount is invalid (minimum 100 paise)" },
        { status: 400 }
      );
    }

    const client = getRazorpayClient();
    const orderReceipt = receipt ? String(receipt).slice(0, 40) : `rcpt_${Date.now()}`;

    const order = await client.orders.create({
      amount: authoritativeAmountPaise,
      currency: authoritativeCurrency,
      receipt: orderReceipt,
      notes: safeNotes,
    });

    return NextResponse.json({
      order_id: order.id,
      amount: order.amount,
      currency: order.currency,
      key_id: keyId,
    });
  } catch (error: any) {
    console.error("Razorpay order creation error:", error?.message || error);

    if (
      error?.statusCode === 401 ||
      error?.status === 401 ||
      (error?.error?.code === "BAD_REQUEST_ERROR" &&
        typeof error?.error?.description === "string" &&
        error.error.description.toLowerCase().includes("unauthorized"))
    ) {
      return NextResponse.json(
        { error: "Razorpay authentication failed. Verify API credentials." },
        { status: 401 }
      );
    }

    return NextResponse.json(
      {
        error: "Internal server error creating Razorpay order",
      },
      { status: 500 }
    );
  }
}

