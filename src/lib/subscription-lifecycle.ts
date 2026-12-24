/** What a subscription row allows right now. The dates come from subscription-rules.ts. */

import { accessEndsAt } from "./subscription-rules";

export type SubscriptionLifecycleStatus =
  | "PENDING"
  | "ACTIVE"
  | "PAST_DUE"
  | "GRACE_PERIOD"
  | "EXPIRED"
  | "CANCELLED"
  | "SUSPENDED";

export interface LifecycleEvaluationResult {
  rawStatus: string;
  effectiveStatus: SubscriptionLifecycleStatus;
  isActive: boolean;
  isInGracePeriod: boolean;
  isExpired: boolean;
  isCancelled: boolean;
  isSuspended: boolean;
  canOperatePOS: boolean;
  canCreateOutlets: boolean;
  daysRemaining: number;
  graceDaysRemaining: number;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  gracePeriodEndsAt: Date;
}

/**
 * Evaluates the real-time lifecycle status of a subscription record.
 * Never grants access if outside grace period.
 */
export function evaluateSubscriptionLifecycle(subscription: {
  status: string;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  gracePeriodEndsAt?: Date | null;
  cancelledAt?: Date | null;
  cancelAtPeriodEnd?: boolean;
}): LifecycleEvaluationResult {
  const now = new Date();
  const periodStart = new Date(subscription.currentPeriodStart);
  const periodEnd = new Date(subscription.currentPeriodEnd);

  const gracePeriodEndsAt = accessEndsAt(subscription);

  const msRemaining = periodEnd.getTime() - now.getTime();
  const daysRemaining = Math.max(0, Math.ceil(msRemaining / (1000 * 60 * 60 * 24)));

  const graceMsRemaining = gracePeriodEndsAt.getTime() - now.getTime();
  const graceDaysRemaining = Math.max(0, Math.ceil(graceMsRemaining / (1000 * 60 * 60 * 24)));

  const isPastPeriod = now > periodEnd;
  const isInGrace = isPastPeriod && now <= gracePeriodEndsAt;
  const isPastGrace = now > gracePeriodEndsAt;

  let effectiveStatus: SubscriptionLifecycleStatus = (subscription.status as SubscriptionLifecycleStatus) || "PENDING";

  if (subscription.status === "SUSPENDED") {
    effectiveStatus = "SUSPENDED";
  } else if (subscription.status === "CANCELLED") {
    if (isPastGrace) {
      effectiveStatus = "EXPIRED";
    } else {
      effectiveStatus = "CANCELLED";
    }
  } else if (isPastGrace) {
    effectiveStatus = "EXPIRED";
  } else if (isInGrace) {
    effectiveStatus = "GRACE_PERIOD";
  } else if (subscription.status === "ACTIVE" && !isPastPeriod) {
    effectiveStatus = "ACTIVE";
  } else if (subscription.status === "PAST_DUE" && isInGrace) {
    effectiveStatus = "GRACE_PERIOD";
  }

  const isActive = effectiveStatus === "ACTIVE";
  const isInGracePeriod = effectiveStatus === "GRACE_PERIOD";
  const isExpired = effectiveStatus === "EXPIRED";
  const isCancelled = effectiveStatus === "CANCELLED";
  const isSuspended = effectiveStatus === "SUSPENDED";

  // Operational access is permitted only when ACTIVE or in GRACE_PERIOD (or CANCELLED before grace ends)
  const canOperatePOS = isActive || isInGracePeriod || (isCancelled && !isPastGrace);
  const canCreateOutlets = isActive; // New outlets require an ACTIVE unexpired contract

  return {
    rawStatus: subscription.status,
    effectiveStatus,
    isActive,
    isInGracePeriod,
    isExpired,
    isCancelled,
    isSuspended,
    canOperatePOS,
    canCreateOutlets,
    daysRemaining,
    graceDaysRemaining,
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
    gracePeriodEndsAt,
  };
}
