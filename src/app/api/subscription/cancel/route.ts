import { NextRequest, NextResponse } from "next/server";
import { findCurrentSubscription } from "@/lib/current-subscription";
import { withRlsTransaction } from "@/lib/rls-context";
import { requireStaffContext, authErrorResponse } from "@/lib/server-auth";
import { endOfFinalDay, FREE_FOR_LIFE_MESSAGE, isFreeForLife } from "@/lib/subscription-rules";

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

    const outcome = await withRlsTransaction(
      {
        userId,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      async (tx) => {
        const subscription = await findCurrentSubscription(tx, tenantId);

        if (!subscription) {
          return { error: "No subscription found", status: 404 as const };
        }

        if (isFreeForLife(subscription)) {
          return { error: FREE_FOR_LIFE_MESSAGE, status: 409 as const };
        }

        const periodEnd = new Date(subscription.currentPeriodEnd);
        const graceEnd = endOfFinalDay(periodEnd, membership.tenant.timeZone);

        const updated = await tx.subscription.update({
          where: { id: subscription.id },
          data: {
            cancelAtPeriodEnd: true,
            cancelledAt: new Date(),
            gracePeriodEndsAt: graceEnd,
          },
        });

        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "SUBSCRIPTION_CANCEL_SCHEDULED",
            entity: "Subscription",
            entityId: subscription.id,
            metadataJson: JSON.stringify({
              effectiveEndDate: periodEnd.toISOString(),
              gracePeriodEndDate: graceEnd.toISOString(),
            }),
          },
        });

        return { ok: true as const, periodEnd, graceEnd, updated };
      }
    );

    if ("error" in outcome) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    }

    return NextResponse.json({
      ok: true,
      message: "Subscription cancelled. Your restaurant retains full access until your billing period ends.",
      effectivePeriodEnd: outcome.periodEnd.toISOString(),
      gracePeriodEnd: outcome.graceEnd.toISOString(),
      subscription: outcome.updated,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

