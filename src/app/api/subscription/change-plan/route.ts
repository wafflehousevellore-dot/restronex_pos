import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { requireStaffContext, authErrorResponse } from "@/lib/server-auth";
import { findCurrentSubscription } from "@/lib/current-subscription";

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

    const { newPlanSlug, billingCycle } = body;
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
      const currentSub = await findCurrentSubscription(tx, tenantId);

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

      // Switching keeps the current end date, so it is free only when the new plan costs no more for the
      // same cycle. Anything else is a purchase and goes through checkout, which verifies the payment.
      const price = (plan: { priceMonthlyPaise: number; priceAnnualPaise: number }) =>
        currentSub.billingCycle === "ANNUAL" ? plan.priceAnnualPaise : plan.priceMonthlyPaise;
      const sameCycle = billingCycle === undefined || billingCycle === currentSub.billingCycle;
      if (!sameCycle || price(newPlan) > price(currentSub.plan)) {
        return {
          error: `Moving to ${newPlan.name} needs a payment. Choose the plan on the pricing page to continue.`,
          status: 409 as const,
        };
      }

      return { ok: true as const, currentSub, newPlan };
    });

    if ("error" in prep) {
      return NextResponse.json({ error: prep.error }, { status: prep.status });
    }

    const { currentSub, newPlan } = prep;

    await withRlsTransaction(rlsCtx, async (tx) => {
      await tx.subscription.update({
        where: { id: currentSub.id },
        data: {
          planId: newPlan.id,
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

