import { cache } from "react";
import { accessEndsAt } from "@/lib/subscription-rules";
import { withOptionalRlsTransaction } from "./rls-context";
import { findCurrentSubscription } from "@/lib/current-subscription";
import type { Prisma } from "@/generated/prisma/client";

export type Entitlements = {
  hasActiveSubscription: boolean;
  planSlug: string | null;
  planName: string | null;
  maxOutlets: number;
  maxUsers: number;
  features: string[];
  subscriptionStatus: string | null;
  trialEndsAt: Date | null;
  isTrialing: boolean;
  canUsePOS: boolean;
  canUseInventory: boolean;
  canUseKDS: boolean;
  canUseIntegrations: boolean;
  canUseTables: boolean;
  canUseQROrdering: boolean;
  canUsePrinters: boolean;
  canUseMultiPrinters: boolean;
  canUseWhatsAppInvoices: boolean;
  canUseMultiOutlet: boolean;
};

async function getEntitlementsUncached(
  tenantId: string,
  options?: {
    tx?: Prisma.TransactionClient;
    userId?: string | null;
    clerkUserId?: string | null;
  }
): Promise<Entitlements> {
  const sub = await withOptionalRlsTransaction(
    {
      userId: options?.userId ?? null,
      clerkUserId: options?.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    },
    (db) =>
      findCurrentSubscription(db, tenantId),
    { tx: options?.tx }
  );
  if (!sub || !sub.plan) {
    return {
      hasActiveSubscription: false,
      planSlug: null,
      planName: null,
      maxOutlets: 0,
      maxUsers: 0,
      features: [],
      subscriptionStatus: null,
      trialEndsAt: null,
      isTrialing: false,
      canUsePOS: false,
      canUseInventory: false,
      canUseKDS: false,
      canUseIntegrations: false,
      canUseTables: false,
      canUseQROrdering: false,
      canUsePrinters: false,
      canUseMultiPrinters: false,
      canUseWhatsAppInvoices: false,
      canUseMultiOutlet: false,
    };
  }
  const now = new Date();
  const periodEnd = new Date(sub.currentPeriodEnd);
  const graceEnd = accessEndsAt(sub);
  
  // Free trials completely removed — subscription must be verified paid ACTIVE or still on the final day of the plan
  const isPaidActive = sub.status === "ACTIVE" && now <= periodEnd;
  const isGraceActive = (sub.status === "ACTIVE" || sub.status === "PAST_DUE") && now > periodEnd && now <= graceEnd;
  const hasActive = isPaidActive || isGraceActive;

  let features: string[] = [];
  try {
    features = JSON.parse(sub.plan.featuresJson || "[]");
  } catch {
    features = [];
  }
  const planSlug = sub.plan.slug;
  const isGrowthOrBusiness = planSlug === "growth" || planSlug === "business";

  return {
    hasActiveSubscription: hasActive,
    planSlug,
    planName: sub.plan.name,
    maxOutlets: sub.plan.maxOutlets,
    maxUsers: sub.plan.maxUsers,
    features,
    subscriptionStatus: sub.status,
    trialEndsAt: null,
    isTrialing: false,
    canUsePOS: hasActive,
    canUseInventory: hasActive && isGrowthOrBusiness,
    canUseKDS: hasActive,
    canUseIntegrations: hasActive && isGrowthOrBusiness,
    canUseTables: hasActive,
    canUseQROrdering: hasActive && isGrowthOrBusiness,
    canUsePrinters: hasActive,
    canUseMultiPrinters: hasActive && isGrowthOrBusiness,
    canUseWhatsAppInvoices: hasActive && isGrowthOrBusiness,
    canUseMultiOutlet: hasActive && sub.plan.maxOutlets > 1,
  };
}

/**
 * Request-scoped memoization for the common no-transaction read path.
 * Calls that pass an explicit transaction ALWAYS bypass the cache so
 * in-transaction reads observe uncommitted state correctly.
 */
const getEntitlementsCached = cache(
  async (tenantId: string, userId: string, clerkUserId: string): Promise<Entitlements> =>
    getEntitlementsUncached(tenantId, {
      userId: userId || null,
      clerkUserId: clerkUserId || null,
    })
);

export async function getEntitlements(
  tenantId: string,
  options?: {
    tx?: Prisma.TransactionClient;
    userId?: string | null;
    clerkUserId?: string | null;
  }
): Promise<Entitlements> {
  if (options?.tx) return getEntitlementsUncached(tenantId, options);
  return getEntitlementsCached(tenantId, options?.userId ?? "", options?.clerkUserId ?? "");
}

export async function requireEntitlement(tenantId: string, feature: keyof Entitlements) {
  const e = await getEntitlements(tenantId);
  if (!e.hasActiveSubscription) throw new Error("SUBSCRIPTION_REQUIRED");
  if (feature && !e[feature]) throw new Error(`FEATURE_GATED:${String(feature)}`);
  return e;
}
