import { NextRequest, NextResponse } from "next/server";
import { findCurrentSubscription } from "@/lib/current-subscription";
import { withRlsTransaction } from "@/lib/rls-context";
import { resolveTenantId } from "@/lib/auth";
import {
  getAuthenticatedUser,
  requireOrganizationAccess,
  requirePermission,
  authErrorResponse,
} from "@/lib/server-auth";
import { getTenantSubscriptionEntitlements } from "@/lib/subscription";

export async function GET(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
    }
    const userId = user.id;

    const tenantId = await resolveTenantId(userId, req.nextUrl.searchParams.get("tenantId"));
    if (!tenantId) {
      return NextResponse.json({
        hasActiveSubscription: false,
        tenantId: null,
        message: "No active restaurant organization context selected.",
      });
    }

    const membership = await requireOrganizationAccess(userId, tenantId);
    requirePermission(membership, "subscription.view");

    const rlsCtx = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email,
      tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member" as const,
    };

    const result = await withRlsTransaction(rlsCtx, async (tx) => {
      const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
      if (!tenant) return null;

      const entitlements = await getTenantSubscriptionEntitlements(tenantId, {
        tx,
        rlsContext: rlsCtx,
      });

      const current = await findCurrentSubscription(tx, tenantId);
      const sub = current && await tx.subscription.findUnique({
        where: { id: current.id },
        include: {
          plan: true,
          payments: {
            orderBy: { createdAt: "desc" },
            take: 20,
          },
        },
      });

      return { tenant, entitlements, sub };
    });

    if (!result) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });
    const { tenant, entitlements, sub } = result;

    return NextResponse.json({
      tenantId,
      tenantName: tenant.name,
      hasActiveSubscription: entitlements.hasAccess,
      isTrial: entitlements.isTrial,
      onboardingStep: tenant.onboardingStep,
      onboardingComplete: tenant.onboardingComplete,
      entitlements,
      subscription: sub
        ? {
            id: sub.id,
            status: sub.status,
            plan: sub.plan,
            billingCycle: sub.billingCycle,
            currentPeriodStart: sub.currentPeriodStart,
            currentPeriodEnd: sub.currentPeriodEnd,
            trialEndsAt: sub.trialEndsAt,
            gracePeriodEndsAt: sub.gracePeriodEndsAt,
            cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
            cancelledAt: sub.cancelledAt,
            payments: sub.payments,
          }
        : null,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
