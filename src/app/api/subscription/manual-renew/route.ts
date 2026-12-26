import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { findCurrentSubscription } from "@/lib/current-subscription";
import { FREE_FOR_LIFE_MESSAGE, isFreeForLife } from "@/lib/subscription-rules";
import { requireStaffContext, authErrorResponse } from "@/lib/server-auth";
import { calcCheckoutTotals } from "@/lib/checkout";
import { createMockOrder, getRazorpayKeyId, getRazorpayKeySecret, isRazorpayConfigured, isRazorpayTestMockEnabled } from "@/lib/razorpay";
import { ensureSeedPlans } from "@/lib/seed";

export async function POST(req: NextRequest) {
  try {
    let body: any;
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      roles: ["OWNER"],
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    await ensureSeedPlans();

    const rlsCtx = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email,
      tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member" as const,
    };

    const prep = await withRlsTransaction(rlsCtx, async (tx) => {
      const currentSub = await findCurrentSubscription(tx, tenantId);

      if (!currentSub || !currentSub.plan) {
        return { error: "No active or existing subscription found to renew", status: 404 as const };
      }

      if (isFreeForLife(currentSub)) {
        return { error: FREE_FOR_LIFE_MESSAGE, status: 409 as const };
      }

      const outletsCount = await tx.outlet.count({ where: { tenantId } });
      return { ok: true as const, currentSub, outletsCount };
    });

    if ("error" in prep) {
      return NextResponse.json({ error: prep.error }, { status: prep.status });
    }

    const { currentSub, outletsCount } = prep;
    const billingCycle: "MONTHLY" | "ANNUAL" =
      body.billingCycle === "ANNUAL" || currentSub.billingCycle === "ANNUAL" ? "ANNUAL" : "MONTHLY";

    const totals = calcCheckoutTotals({
      planSlug: currentSub.plan!.slug,
      billingCycle,
      outletCount: Math.max(1, outletsCount),
      planPricingOverride: currentSub.plan!,
    });

    const receipt = `rnw_${tenantId.slice(0, 8)}_${Date.now().toString(36)}`;
    let razorpayOrder: any;

    if (isRazorpayConfigured()) {
      try {
        const auth = Buffer.from(
          `${getRazorpayKeyId()}:${getRazorpayKeySecret()}`
        ).toString("base64");
        const r = await fetch("https://api.razorpay.com/v1/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Basic ${auth}` },
          body: JSON.stringify({
            amount: totals.totalPaise,
            currency: "INR",
            receipt,
            notes: {
              tenantId,
              userId,
              planSlug: currentSub.plan!.slug,
              billingCycle,
              outletCount: String(Math.max(1, outletsCount)),
              type: "SUBSCRIPTION_MANUAL_RENEWAL",
              amountPaise: String(totals.totalPaise),
            },
          }),
        });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error?.description || `Razorpay order creation failed (${r.status})`);
        razorpayOrder = { id: j.id, amount: j.amount, currency: j.currency };
      } catch (e: any) {
        if (isRazorpayTestMockEnabled()) {
          console.warn("Razorpay API order error, falling back to mock in test mode:", e.message);
          razorpayOrder = createMockOrder({ amountPaise: totals.totalPaise, receipt });
        } else {
          return NextResponse.json(
            { error: e?.message || "Payment gateway temporarily unavailable" },
            { status: 503 }
          );
        }
      }
    } else if (isRazorpayTestMockEnabled()) {
      razorpayOrder = createMockOrder({ amountPaise: totals.totalPaise, receipt });
    } else {
      return NextResponse.json(
        { error: "Razorpay payment gateway is not configured" },
        { status: 503 }
      );
    }

    const paymentRecord = await withRlsTransaction(rlsCtx, (tx) =>
      tx.subscriptionPayment.create({
        data: {
          subscriptionId: currentSub.id,
          tenantId,
          amountPaise: totals.totalPaise,
          status: "PENDING",
          provider: "RAZORPAY",
          providerPaymentId: razorpayOrder.id,
          razorpayOrderId: razorpayOrder.id,
          invoiceNumber: `INV-RNW-${Date.now().toString(36).toUpperCase()}`,
        },
      })
    );

    return NextResponse.json({
      ok: true,
      renewalType: "MANUAL_ONE_TIME",
      subscriptionId: currentSub.id,
      paymentRecordId: paymentRecord.id,
      orderId: razorpayOrder.id,
      amountPaise: totals.totalPaise,
      currency: "INR",
      keyId: getRazorpayKeyId(),
      outletCount: Math.max(1, outletsCount),
      plan: {
        name: currentSub.plan!.name,
        slug: currentSub.plan!.slug,
        billingCycle,
        subtotal: totals.subtotal,
        gst: totals.gstPaise,
        total: totals.totalPaise,
      },
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
