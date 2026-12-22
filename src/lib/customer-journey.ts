import { sortSubscriptionsByRelevance } from "@/lib/current-subscription";
import type { Prisma } from "@/generated/prisma/client";
import {
  applyTransactionRlsContext,
  withOptionalRlsTransaction,
  type RlsContextParams,
} from "@/lib/rls-context";
import { GRACE_PERIOD_DAYS } from "@/lib/subscription";

export type CustomerJourneyStatus =
  | "NEEDS_PAYMENT"
  | "NEEDS_ONBOARDING"
  | "ACTIVE_PAID_ONBOARDED"
  | "GRACE_PERIOD"
  | "EXPIRED"
  | "CANCELLED";

export interface CustomerJourneyResolution {
  status: CustomerJourneyStatus;
  redirectTo: string;
  tenantId: string | null;
  tenantName: string | null;
  subscriptionId: string | null;
  planSlug: string | null;
  planName: string | null;
  isPaid: boolean;
  onboardingStep: number;
  onboardingComplete: boolean;
  message?: string;
}

/**
 * Authoritative server-side customer journey resolver.
 * Determines the exact state and next destination for an authenticated user.
 * 
 * Rules:
 * 1. An existing customer who has paid & finished onboarding -> DIRECTLY to /app/pos (NEVER pay again).
 * 2. A customer who has paid but onboarding incomplete -> DIRECTLY to /app/onboarding at saved step.
 * 3. A customer who has not paid -> DIRECTLY to /checkout.
 * 4. A customer whose subscription expired & grace period passed -> /app/subscription.
 */
export async function resolveUserCustomerJourney(
  userId: string,
  preferredPlan?: { planSlug?: string | null; billingCycle?: string | null },
  options?: { tx?: Prisma.TransactionClient; rlsContext?: RlsContextParams }
): Promise<CustomerJourneyResolution> {
  const fallbackPlan = preferredPlan?.planSlug || "starter";
  const fallbackCycle = preferredPlan?.billingCycle || "MONTHLY";

  const { memberships, user, pendingReg, pendingTenant } = await withOptionalRlsTransaction(
    options?.rlsContext ?? { userId, accessMode: "tenant_discovery" },
    async (tx) => {
      const memberships = await tx.membership.findMany({
        where: { userId },
        include: {
          tenant: {
            include: {
              subscriptions: {
                include: { plan: true },
                orderBy: { createdAt: "desc" },
              },
              outlets: true,
            },
          },
        },
        orderBy: { createdAt: "asc" },
      });

      if (memberships.length > 0) {
        if (
          !options?.tx &&
          (!options?.rlsContext || options.rlsContext.accessMode === "tenant_discovery")
        ) {
          for (const mem of memberships) {
            if (mem.tenant.subscriptions.length === 0) {
              await applyTransactionRlsContext(tx, {
                userId,
                tenantId: mem.tenantId,
                accessMode: "tenant_member",
              });
              mem.tenant.subscriptions = await tx.subscription.findMany({
                where: { tenantId: mem.tenantId },
                include: { plan: true },
                orderBy: { createdAt: "desc" },
              });
            }
          }
        }
        return { memberships, user: null, pendingReg: null, pendingTenant: null };
      }

      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user?.email) {
        return { memberships, user, pendingReg: null, pendingTenant: null };
      }

      await applyTransactionRlsContext(tx, {
        userId,
        userEmail: user.email.toLowerCase(),
        accessMode: "signup_flow",
      });

      const pendingReg = await tx.pendingRegistration.findFirst({
        where: { email: user.email, status: "ACTIVATED" },
        orderBy: { createdAt: "desc" },
      });

      let pendingTenant = null;
      if (pendingReg?.tenantId) {
        pendingTenant = await tx.tenant.findUnique({
          where: { id: pendingReg.tenantId },
          include: {
            subscriptions: { include: { plan: true } },
          },
        });

        if (pendingTenant) {
          await tx.membership.upsert({
            where: { userId_tenantId: { userId, tenantId: pendingTenant.id } },
            create: { userId, tenantId: pendingTenant.id, role: "OWNER" },
            update: {},
          });
          if (pendingTenant.subscriptions.length === 0 && !options?.tx) {
            await applyTransactionRlsContext(tx, {
              userId,
              tenantId: pendingTenant.id,
              accessMode: "tenant_member",
            });
            pendingTenant.subscriptions = await tx.subscription.findMany({
              where: { tenantId: pendingTenant.id },
              include: { plan: true },
              orderBy: { createdAt: "desc" },
            });
          }
        }
      }

      return { memberships, user, pendingReg, pendingTenant };
    },
    { tx: options?.tx }
  );

  const now = new Date();

  // If user has at least one tenant
  if (memberships.length > 0) {
    // Check if user is a staff member (non-owner)
    const staffMembership = memberships.find((m) => m.role !== "OWNER");
    const isOnlyStaff = memberships.every((m) => m.role !== "OWNER");

    // If user only has staff roles, route to staff portal
    if (isOnlyStaff && staffMembership) {
      if (staffMembership.status === "SUSPENDED" || (staffMembership as any).status === "DEACTIVATED") {
        return {
          status: "CANCELLED",
          redirectTo: "/staff/login?error=suspended",
          tenantId: staffMembership.tenantId,
          tenantName: staffMembership.tenant.name,
          subscriptionId: null,
          planSlug: null,
          planName: null,
          isPaid: true,
          onboardingStep: 7,
          onboardingComplete: true,
          message: "Your staff access has been suspended by the restaurant administrator.",
        };
      }

      const role = staffMembership.role.toUpperCase();
      let staffDestination = "/staff/dashboard";
      if (role === "CASHIER") staffDestination = "/staff/pos";
      else if (role === "KITCHEN_STAFF") staffDestination = "/staff/kitchen";
      else if (role === "WAITER") staffDestination = "/staff/tables";
      else if (role === "INVENTORY_MANAGER") staffDestination = "/staff/inventory";

      return {
        status: "ACTIVE_PAID_ONBOARDED",
        redirectTo: staffDestination,
        tenantId: staffMembership.tenantId,
        tenantName: staffMembership.tenant.name,
        subscriptionId: staffMembership.tenant.subscriptions[0]?.id || null,
        planSlug: staffMembership.tenant.subscriptions[0]?.plan?.slug || null,
        planName: staffMembership.tenant.subscriptions[0]?.plan?.name || null,
        isPaid: true,
        onboardingStep: 7,
        onboardingComplete: true,
        message: `Welcome to ${staffMembership.tenant.name} staff portal.`,
      };
    }

    // Prioritize active paid tenant for returning customers so they are never prompted for payment
    const paidMembership = memberships.find((m) =>
      m.tenant.subscriptions?.some((s) => (s.status === "ACTIVE" || s.status === "PAST_DUE") && s.plan)
    );
    const mem = paidMembership || memberships[0];
    const tenant = mem.tenant;
    const subscriptions = sortSubscriptionsByRelevance(tenant.subscriptions || [], now);

    // Find latest active or past_due subscription
    const best = subscriptions[0];
    const activeSub = best && (best.status === "ACTIVE" || best.status === "PAST_DUE") ? best : undefined;
    const expiredSub = !activeSub
      ? subscriptions.find((s) => s.status === "EXPIRED" || s.status === "CANCELLED")
      : null;

    if (activeSub && activeSub.plan) {
      const periodEnd = new Date(activeSub.currentPeriodEnd);
      const graceEnd =
        activeSub.gracePeriodEndsAt ||
        new Date(periodEnd.getTime() + GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000);

      const isCurrentActive = activeSub.status === "ACTIVE" && now <= periodEnd;
      const isWithinGrace = now > periodEnd && now <= graceEnd;

      if (isCurrentActive || isWithinGrace) {
        // Customer has a valid paid subscription!
        if (tenant.onboardingComplete) {
          return {
            status: isWithinGrace ? "GRACE_PERIOD" : "ACTIVE_PAID_ONBOARDED",
            redirectTo: "/app/pos",
            tenantId: tenant.id,
            tenantName: tenant.name,
            subscriptionId: activeSub.id,
            planSlug: activeSub.plan.slug,
            planName: activeSub.plan.name,
            isPaid: true,
            onboardingStep: tenant.onboardingStep,
            onboardingComplete: true,
            message: isWithinGrace
              ? "Subscription in grace period. Please renew soon."
              : "Active subscription verified. POS ready.",
          };
        } else {
          // Paid, but onboarding is incomplete -> resume exact onboarding step!
          return {
            status: "NEEDS_ONBOARDING",
            redirectTo: `/app/onboarding`,
            tenantId: tenant.id,
            tenantName: tenant.name,
            subscriptionId: activeSub.id,
            planSlug: activeSub.plan.slug,
            planName: activeSub.plan.name,
            isPaid: true,
            onboardingStep: Math.min(Math.max(0, tenant.onboardingStep), 9),
            onboardingComplete: false,
            message: `Continuing onboarding for ${tenant.name} at Step ${tenant.onboardingStep + 1}.`,
          };
        }
      }

      // Past period and past grace period -> Expired
      return {
        status: "EXPIRED",
        redirectTo: "/app/subscription?due=true",
        tenantId: tenant.id,
        tenantName: tenant.name,
        subscriptionId: activeSub.id,
        planSlug: activeSub.plan.slug,
        planName: activeSub.plan.name,
        isPaid: false,
        onboardingStep: tenant.onboardingStep,
        onboardingComplete: tenant.onboardingComplete,
        message: "Your subscription has expired. Please renew to access POS.",
      };
    }

    if (expiredSub && expiredSub.plan) {
      return {
        status: "EXPIRED",
        redirectTo: "/app/subscription?due=true",
        tenantId: tenant.id,
        tenantName: tenant.name,
        subscriptionId: expiredSub.id,
        planSlug: expiredSub.plan.slug,
        planName: expiredSub.plan.name,
        isPaid: false,
        onboardingStep: tenant.onboardingStep,
        onboardingComplete: tenant.onboardingComplete,
        message: "Your subscription has expired. Please renew to access POS.",
      };
    }

    // Tenant exists but NO active subscription (e.g., PENDING or none)
    return {
      status: "NEEDS_PAYMENT",
      redirectTo: `/checkout?plan=${fallbackPlan}&cycle=${fallbackCycle}`,
      tenantId: tenant.id,
      tenantName: tenant.name,
      subscriptionId: null,
      planSlug: fallbackPlan,
      planName: null,
      isPaid: false,
      onboardingStep: 0,
      onboardingComplete: false,
      message: "Please complete subscription payment to access your restaurant.",
    };
  }

  // 2. User has no tenant yet (pending registration resolved inside transaction above)
  if (pendingReg && pendingReg.tenantId && pendingTenant) {
    const tenant = pendingTenant;
    return {
      status: tenant.onboardingComplete ? "ACTIVE_PAID_ONBOARDED" : "NEEDS_ONBOARDING",
      redirectTo: tenant.onboardingComplete ? "/app/pos" : "/app/onboarding",
      tenantId: tenant.id,
      tenantName: tenant.name,
      subscriptionId: tenant.subscriptions[0]?.id || null,
      planSlug: tenant.subscriptions[0]?.plan?.slug || fallbackPlan,
      planName: tenant.subscriptions[0]?.plan?.name || null,
      isPaid: true,
      onboardingStep: tenant.onboardingStep,
      onboardingComplete: tenant.onboardingComplete,
    };
  }
  void user;

  // Brand new user with no tenant and no payment -> Must checkout first
  return {
    status: "NEEDS_PAYMENT",
    redirectTo: `/checkout?plan=${fallbackPlan}&cycle=${fallbackCycle}`,
    tenantId: null,
    tenantName: null,
    subscriptionId: null,
    planSlug: fallbackPlan,
    planName: null,
    isPaid: false,
    onboardingStep: 0,
    onboardingComplete: false,
    message: "Welcome to RestroNex. Please select and activate a subscription plan.",
  };
}

