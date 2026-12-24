import type { Prisma } from "@/generated/prisma/client";
import { accessEndsAt, endOfFinalDay } from "@/lib/subscription-rules";

const DAY_MS = 24 * 60 * 60 * 1000;

type SubscriptionPeriod = {
  status: string;
  currentPeriodStart: Date | string;
  currentPeriodEnd: Date | string;
  gracePeriodEndsAt?: Date | string | null;
  cancelledAt?: Date | string | null;
  createdAt: Date | string;
};

const ms = (d: Date | string) => new Date(d).getTime();

/**
 * Cancelling a restaurant's longest-running plan ends its access, even if an older plan still has days
 * left. Only a payment made after the cancellation opens it again.
 */
function endedByCancellation(sub: SubscriptionPeriod, all: SubscriptionPeriod[]): boolean {
  return all.some(
    (c) =>
      c.status === "CANCELLED" &&
      ms(c.currentPeriodEnd) > ms(sub.currentPeriodEnd) &&
      (!c.cancelledAt || ms(c.cancelledAt) >= ms(sub.currentPeriodStart))
  );
}

/** 0 = paid period running, 1 = rest of the final day, 2 = ended, 3 = checkout never paid. */
function rank(sub: SubscriptionPeriod, now: number, all: SubscriptionPeriod[]): number {
  if (sub.status === "PENDING") return 3;
  if (endedByCancellation(sub, all)) return 2;
  const end = ms(sub.currentPeriodEnd);
  if (sub.status === "ACTIVE" && end >= now) return 0;
  const graceEnd = accessEndsAt(sub).getTime();
  if ((sub.status === "ACTIVE" || sub.status === "PAST_DUE") && end < now && graceEnd >= now) return 1;
  return 2;
}

/**
 * Best subscription first. A restaurant can hold several rows: opening the checkout for another plan
 * adds an unpaid one, and moving between plans leaves the earlier one behind. The plan paid for most
 * recently wins; an unpaid checkout must never hide a paid plan.
 */
export function sortSubscriptionsByRelevance<T extends SubscriptionPeriod>(subs: T[], now = new Date()): T[] {
  const at = now.getTime();
  return [...subs].sort((a, b) => {
    const ra = rank(a, at, subs);
    const rb = rank(b, at, subs);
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
  const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { timeZone: true } });
  const data = {
    status: "ACTIVE",
    billingCycle,
    currentPeriodStart: now,
    currentPeriodEnd,
    gracePeriodEndsAt: endOfFinalDay(currentPeriodEnd, tenant?.timeZone),
    cancelAtPeriodEnd: false,
    cancelledAt: null,
    trialEndsAt: null,
  };
  // Paying again takes the restaurant out of the deletion queue
  await tx.tenantDeletionReview.updateMany({
    where: { tenantId, status: { in: ["ELIGIBLE", "ON_HOLD", "APPROVED"] } },
    data: { status: "CANCELLED", note: "Renewed", purgeAfter: null },
  });
  // The restaurant's other unpaid checkouts are over. Not CANCELLED: that means access was ended
  await tx.subscription.updateMany({
    where: { tenantId, status: "PENDING", ...(existing ? { id: { not: existing.id } } : {}) },
    data: { status: "EXPIRED", currentPeriodEnd: now },
  });
  return existing
    ? tx.subscription.update({ where: { id: existing.id }, data })
    : tx.subscription.create({ data: { tenantId, planId, ...data } });
}

/**
 * For orders that reach the kitchen without staff (table QR, delivery apps): may this restaurant take
 * new orders now? Needs a context that can read subscriptions, such as cron_system or webhook_system.
 */
export async function canTakeOrders(tx: Prisma.TransactionClient, tenantId: string): Promise<boolean> {
  const subs = await tx.subscription.findMany({ where: { tenantId } });
  const now = Date.now();
  return subs.some((s) => rank(s, now, subs) < 2);
}
