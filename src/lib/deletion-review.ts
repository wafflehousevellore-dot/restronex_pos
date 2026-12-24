import type { Prisma } from "@/generated/prisma/client";
import { sortSubscriptionsByRelevance } from "@/lib/current-subscription";
import { accessEndsAt, retentionEndsAt } from "@/lib/subscription-rules";

/** After approval nothing may be removed for this long, so a late renewal still finds everything. */
export const COOLING_OFF_DAYS = 14;
export const OPEN_REVIEW = ["ELIGIBLE", "ON_HOLD", "APPROVED"];

/**
 * Reasons why this restaurant's data must not be removed now; empty means none was found. Checked when
 * a review is approved and once more by the removal script. Backups and the legal retention of accounts
 * cannot be read from the database: the person approving confirms those.
 */
export async function deletionBlockers(tx: Prisma.TransactionClient, tenantId: string, now = new Date()): Promise<string[]> {
  const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) return ["The restaurant was not found"];
  const subs = await tx.subscription.findMany({ where: { tenantId } });
  const sub = sortSubscriptionsByRelevance(subs, now)[0];
  if (!sub) return ["The restaurant has no plan to judge by"];

  const blockers: string[] = [];
  if (subs.some((s) => (s.status === "ACTIVE" || s.status === "PAST_DUE") && accessEndsAt(s, tenant.timeZone) >= now)) {
    blockers.push("A plan is still running");
  }
  if (retentionEndsAt(sub, tenant.timeZone) > now) blockers.push("The 90 days are not over");
  const [pending, paidLater, finalNotice] = await Promise.all([
    tx.subscriptionPayment.count({
      where: { subscription: { tenantId }, status: "PENDING", createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } },
    }),
    tx.subscriptionPayment.count({
      where: { subscription: { tenantId }, status: "COMPLETED", createdAt: { gt: sub.currentPeriodEnd } },
    }),
    tx.subscriptionNotification.findFirst({
      where: { subscriptionId: sub.id, periodEnd: sub.currentPeriodEnd, daysBefore: -85, channel: "EMAIL", status: { in: ["SENT", "DELIVERED"] } },
    }),
  ]);
  if (pending) blockers.push("A payment is still open");
  if (paidLater) blockers.push("A payment arrived after the plan ended");
  if (!finalNotice) blockers.push("The final email notice has not been sent");
  return blockers;
}
