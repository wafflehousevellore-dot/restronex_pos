import { NextRequest, NextResponse } from "next/server";
import { getSession, resolveTenantId } from "@/lib/auth";
import { withRlsTransaction } from "@/lib/rls-context";
import { calcCheckoutTotals, type BillingCycle } from "@/lib/checkout";
import { resolveDbCouponDiscount } from "@/lib/coupon-service";
import { buildRateLimitErrorResponse, checkRateLimit, getClientIp } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const ipLimit = await checkRateLimit(`coupon:ip:${ip}`, { limit: 20, windowSeconds: 60 });
    if (!ipLimit.allowed) {
      const err = buildRateLimitErrorResponse(ipLimit, "Too many coupon checks. Please wait a moment.");
      return NextResponse.json(err.body, { status: err.status, headers: err.headers });
    }

    const body = await req.json();
    const code = typeof body.code === "string" ? body.code : "";
    const planSlug = typeof body.planSlug === "string" ? body.planSlug : "growth";
    const billingCycle: BillingCycle =
      body.billingCycle === "annual" || body.billingCycle === "ANNUAL" ? "ANNUAL" : "MONTHLY";
    const outletCount = Math.max(1, Math.min(500, Math.round(Number(body.outletCount) || 1)));

    const session = await getSession().catch(() => ({
      userId: null,
      clerkUserId: null,
      user: null,
    }));
    const tenantId = session.userId ? await resolveTenantId(session.userId) : null;
    const rlsCtx = tenantId && session.userId
      ? {
          userId: session.userId,
          clerkUserId: session.clerkUserId ?? null,
          tenantId,
          accessMode: "tenant_member" as const,
        }
      : { accessMode: "signup_flow" as const };

    const result = await withRlsTransaction(rlsCtx, async (tx) => {
      const plan = await tx.subscriptionPlan.findUnique({
        where: { slug: planSlug },
      });

      const baseTotals = calcCheckoutTotals({
        planSlug,
        billingCycle,
        outletCount,
        planPricingOverride: plan || undefined,
      });

      const couponRes = await resolveDbCouponDiscount(tx, {
        code,
        subtotalPaise: baseTotals.subtotal,
        planSlug,
        billingCycle,
        tenantId,
      });

      const discountedTotals = calcCheckoutTotals({
        planSlug,
        billingCycle,
        outletCount,
        couponDiscountPaise: couponRes.valid ? couponRes.discountPaise : 0,
        planPricingOverride: plan || undefined,
      });

      return { couponRes, totals: discountedTotals };
    });

    if (!result.couponRes.valid) {
      return NextResponse.json(
        {
          valid: false,
          error: result.couponRes.error || "Invalid or expired promo code",
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      valid: true,
      code: result.couponRes.code,
      discountPaise: result.couponRes.discountPaise,
      label: result.couponRes.label,
      totals: result.totals,
    });
  } catch (error: any) {
    return NextResponse.json(
      { valid: false, error: error?.message || "Failed to validate promo code" },
      { status: 400 }
    );
  }
}
