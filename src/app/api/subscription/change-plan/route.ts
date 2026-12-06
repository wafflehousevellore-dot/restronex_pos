import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { requireStaffContext, authErrorResponse } from "@/lib/server-auth";
import { calculatePlanChange } from "@/lib/subscription";
import { createMockOrder, getRazorpayKeyId, isRazorpayConfigured, isRazorpayTestMockEnabled } from "@/lib/razorpay";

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

    const { newPlanSlug, billingCycle = "MONTHLY" } = body;
    if (!newPlanSlug) return NextResponse.json({ error: "Target planSlug is required" }, { status: 400 });

    const rlsCtx = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email,
      tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member" as const,
    };

    const prep = await withRlsTransaction(rlsCtx, async (tx) => {
      const currentSub = await tx.subscription.findFirst({
        where: { tenantId },
        include: { plan: true },
        orderBy: { createdAt: "desc" },
      });

      if (!currentSub || !currentSub.plan) {
        return { error: "No active subscription found to modify", status: 404 as const };
      }

      const newPlan = await tx.subscriptionPlan.findUnique({ where: { slug: newPlanSlug } });
      if (!newPlan) return { error: `Target plan '${newPlanSlug}' not found`, status: 404 as const };

      const outletsCount = await tx.outlet.count({ where: { tenantId } });
      const staffCount = await tx.membership.count({ where: { tenantId } });

      if (outletsCount > newPlan.maxOutlets) {
        return {
          error: `Cannot change to ${newPlan.name}. You currently have ${outletsCount} outlets, but ${newPlan.name} allows a maximum of ${newPlan.maxOutlets}.`,
          status: 400 as const,
        };
      }

      if (staffCount > newPlan.maxUsers) {
        return {
          error: `Cannot change to ${newPlan.name}. You currently have ${staffCount} staff members, but ${newPlan.name} allows a maximum of ${newPlan.maxUsers}.`,
          status: 400 as const,
        };
      }

      const now = new Date();
      const periodEnd = new Date(currentSub.currentPeriodEnd);
      const totalDays = currentSub.billingCycle === "ANNUAL" ? 365 : 30;
      const daysRemaining = Math.max(0, Math.ceil((periodEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));

      const changeCalc = calculatePlanChange({
        currentPlanPriceMonthlyPaise: currentSub.plan.priceMonthlyPaise,
        newPlanPriceMonthlyPaise: newPlan.priceMonthlyPaise,
        currentPlanPriceAnnualPaise: currentSub.plan.priceAnnualPaise,
        newPlanPriceAnnualPaise: newPlan.priceAnnualPaise,
        currentBillingCycle: currentSub.billingCycle === "ANNUAL" ? "ANNUAL" : "MONTHLY",
        billingCycle: (billingCycle as "MONTHLY" | "ANNUAL") || "MONTHLY",
        daysRemainingInPeriod: daysRemaining,
        totalDaysInPeriod: totalDays,
      });

      return { ok: true as const, currentSub, newPlan, changeCalc };
    });

    if ("error" in prep) {
      return NextResponse.json({ error: prep.error }, { status: prep.status });
    }

    const { currentSub, newPlan, changeCalc } = prep;

    // If upgrade requires immediate proration payment (external Razorpay call outside DB tx)
    if (changeCalc.isUpgrade && changeCalc.payablePaise > 0) {
      const receipt = `upg_${tenantId.slice(0, 8)}_${Date.now().toString(36)}`;
      let razorpayOrder: any;

      if (isRazorpayConfigured()) {
        try {
          const auth = Buffer.from(
            `${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`
          ).toString("base64");
          const r = await fetch("https://api.razorpay.com/v1/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Basic ${auth}` },
            body: JSON.stringify({
              amount: changeCalc.payablePaise,
              currency: "INR",
              receipt,
              notes: {
                tenantId,
                userId,
                planSlug: newPlan.slug,
                billingCycle,
                type: "SUBSCRIPTION_PLAN_UPGRADE",
              },
            }),
          });
          const j = await r.json();
          if (!r.ok) throw new Error(j.error?.description || "Razorpay upgrade order failed");
          razorpayOrder = { id: j.id, amount: j.amount, currency: j.currency };
        } catch (err: any) {
          if (isRazorpayTestMockEnabled()) {
            razorpayOrder = createMockOrder({ amountPaise: changeCalc.payablePaise, receipt });
          } else {
            return NextResponse.json(
              { error: err?.message || "Payment gateway temporarily unavailable" },
              { status: 503 }
            );
          }
        }
      } else if (isRazorpayTestMockEnabled()) {
        razorpayOrder = createMockOrder({ amountPaise: changeCalc.payablePaise, receipt });
      } else {
        return NextResponse.json(
          { error: "Razorpay payment gateway is not configured" },
          { status: 503 }
        );
      }

      await withRlsTransaction(rlsCtx, (tx) =>
        tx.subscriptionPayment.create({
          data: {
            subscriptionId: currentSub.id,
            tenantId,
            amountPaise: changeCalc.payablePaise,
            status: "PENDING",
            provider: "RAZORPAY",
            providerPaymentId: razorpayOrder.id,
            razorpayOrderId: razorpayOrder.id,
            invoiceNumber: `INV-UPG-${Date.now().toString(36).toUpperCase()}`,
          },
        })
      );

      return NextResponse.json({
        actionRequired: "PAYMENT_REQUIRED",
        isUpgrade: true,
        orderId: razorpayOrder.id,
        amountPaise: changeCalc.payablePaise,
        currency: "INR",
        keyId: getRazorpayKeyId(),
        proratedCreditPaise: changeCalc.proratedCreditPaise,
        targetPlan: newPlan.name,
      });
    }

    // If downgrade or no extra payment required: switch plan atomically
    await withRlsTransaction(rlsCtx, async (tx) => {
      await tx.subscription.update({
        where: { id: currentSub.id },
        data: {
          planId: newPlan.id,
          billingCycle,
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "SUBSCRIPTION_PLAN_CHANGED",
          entity: "Subscription",
          entityId: currentSub.id,
          metadataJson: JSON.stringify({
            fromPlan: currentSub.plan!.slug,
            toPlan: newPlan.slug,
            isUpgrade: changeCalc.isUpgrade,
          }),
        },
      });
    });

  return NextResponse.json({
    ok: true,
    actionRequired: "NONE",
    message: `Plan changed successfully to ${newPlan.name}.`,
    newPlan: newPlan.name,
  });
  } catch (err) {
    return authErrorResponse(err);
  }
}

