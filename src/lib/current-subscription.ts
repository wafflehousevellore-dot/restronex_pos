import type { Prisma } from "@/generated/prisma/client";

const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_DAYS = 7;

type SubscriptionPeriod = {
  status: string;
  currentPeriodStart: Date | string;
  currentPeriodEnd: Date | string;
  gracePeriodEndsAt?: Date | string | null;
  createdAt: Date | string;
};

const ms = (d: Date | string) => new Date(d).getTime();

/** 0 = paid period running, 1 = in grace, 2 = was paid once, 3 = checkout never paid. */
function rank(sub: SubscriptionPeriod, now: number): number {
  const end = ms(sub.currentPeriodEnd);
  if (sub.status === "ACTIVE" && end >= now) return 0;
  const graceEnd = sub.gracePeriodEndsAt ? ms(sub.gracePeriodEndsAt) : end + GRACE_DAYS * DAY_MS;
  if ((sub.status === "ACTIVE" || sub.status === "PAST_DUE") && end < now && graceEnd >= now) return 1;
  // Activating a plan marks the restaurant's other unpaid checkouts CANCELLED
  return sub.status === "PENDING" || sub.status === "CANCELLED" ? 3 : 2;
}

/**
 * Best subscription first. A restaurant can hold several rows: opening the checkout for another plan
 * adds an unpaid one, and moving between plans leaves the earlier one behind. The plan paid for most
 * recently wins; an unpaid checkout must never hide a paid plan.
 */
export function sortSubscriptionsByRelevance<T extends SubscriptionPeriod>(subs: T[], now = new Date()): T[] {
  const at = now.getTime();
  return [...subs].sort((a, b) => {
    const ra = rank(a, at);
    const rb = rank(b, at);
    if (ra !== rb) return ra - rb;
    const byPeriod =
      ra < 2 ? ms(b.currentPeriodStart) - ms(a.currentPeriodStart) : ra === 2 ? ms(b.currentPeriodEnd) - ms(a.currentPeriodEnd) : 0;
    return byPeriod || ms(b.createdAt) - ms(a.createdAt);
  });
}

export async function findCurrentSubscription(tx: Prisma.TransactionClient, tenantId: string) {
  const subs = await tx.subscription.findMany({ where: { tenantId }, include: { plan: true } });
  return sortSubscriptionsByRelevance(subs)[0] ?? null;
}

/**
 * Starts the plan a verified payment was made for. Paying before the current period ends adds to it,
 * so days already paid for are kept. Callers have already rejected repeated payments.
 */
export async function activatePaidSubscription(
  tx: Prisma.TransactionClient,
  opts: { tenantId: string; planId: string; billingCycle: "MONTHLY" | "ANNUAL"; now: Date }
) {
  const { tenantId, planId, billingCycle, now } = opts;
  const samePlan = await tx.subscription.findMany({ where: { tenantId, planId } });
  const existing = sortSubscriptionsByRelevance(samePlan, now)[0];
  const stillRunning = existing?.status === "ACTIVE" && existing.currentPeriodEnd > now;
  const from = stillRunning ? existing.currentPeriodEnd : now;
  const currentPeriodEnd = new Date(from.getTime() + (billingCycle === "ANNUAL" ? 365 : 30) * DAY_MS);
  const data = {
    status: "ACTIVE",
    billingCycle,
    currentPeriodStart: now,
    currentPeriodEnd,
    gracePeriodEndsAt: new Date(currentPeriodEnd.getTime() + GRACE_DAYS * DAY_MS),
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    trialEndsAt: null,
  };
  await tx.subscription.updateMany({
    where: { tenantId, status: "PENDING", ...(existing ? { id: { not: existing.id } } : {}) },
    data: { status: "CANCELLED" },
  });
  return existing
    ? tx.subscription.update({ where: { id: existing.id }, data })
    : tx.subscription.create({ data: { tenantId, planId, ...data } });
}
