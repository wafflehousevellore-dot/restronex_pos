import { getTimeZoneDateString, getTimeZoneDayBoundsUtc } from "@/lib/timezone";

/**
 * When a paid plan stops, and what follows. The only place these rules live.
 *
 * A plan that ends on 31 January works until midnight that night at the restaurant and is locked on
 * 1 February. Nothing is deleted: the data is kept for RETENTION_DAYS and can be brought back by
 * renewing. After that a person must review it before anything is removed.
 */
export const RETENTION_DAYS = 90;

/** Days before (positive) and after (negative) the plan ends on which the owner is told. */
export const REMINDER_CHECKPOINTS = [7, 5, 3, 1, 0, -1, -3, -7, -15, -30, -60, -85] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

export type LifecycleState =
  | "PENDING_PAYMENT"
  | "ACTIVE"
  | "EXPIRING_SOON"
  | "PAST_DUE"
  | "EXPIRED"
  | "SUSPENDED"
  | "CANCELLED"
  | "DELETION_PENDING";

type Period = {
  status: string;
  currentPeriodEnd: Date | string;
  gracePeriodEndsAt?: Date | string | null;
};

/** The last moment of the plan's final day at the restaurant. */
export function endOfFinalDay(periodEnd: Date, timeZone?: string | null): Date {
  return getTimeZoneDayBoundsUtc(getTimeZoneDateString(periodEnd, timeZone), timeZone).endOfDay;
}

/**
 * When access stops. The moment is stored with each period, so a period sold under an older, longer
 * rule keeps what it was sold with.
 */
export function accessEndsAt(sub: Pick<Period, "currentPeriodEnd" | "gracePeriodEndsAt">, timeZone?: string | null): Date {
  return sub.gracePeriodEndsAt
    ? new Date(sub.gracePeriodEndsAt)
    : endOfFinalDay(new Date(sub.currentPeriodEnd), timeZone);
}

/** A plan given free for life is stored with an end date in 2099; no sold period can reach 2090. */
const FREE_FOR_LIFE_FROM = Date.UTC(2090, 0, 1);

export const FREE_FOR_LIFE_MESSAGE = "This restaurant's plan is free for life. There is nothing to pay, renew or cancel.";

export function isFreeForLife(sub: Pick<Period, "status" | "currentPeriodEnd"> | null | undefined): boolean {
  return sub?.status === "ACTIVE" && new Date(sub.currentPeriodEnd).getTime() >= FREE_FOR_LIFE_FROM;
}

/** Calendar days from today until the plan's final day at the restaurant; negative once it has passed. */
export function daysUntilEnd(periodEnd: Date | string, timeZone?: string | null, now = new Date()): number {
  const day = (d: Date) => Date.parse(`${getTimeZoneDateString(d, timeZone)}T00:00:00Z`);
  return Math.round((day(new Date(periodEnd)) - day(now)) / DAY_MS);
}

/** When the data may first be put forward for deletion. */
export function retentionEndsAt(sub: Pick<Period, "currentPeriodEnd" | "gracePeriodEndsAt">, timeZone?: string | null): Date {
  const from = Math.max(new Date(sub.currentPeriodEnd).getTime(), accessEndsAt(sub, timeZone).getTime());
  return new Date(from + RETENTION_DAYS * DAY_MS);
}

/**
 * The reminder that is due. If the job missed a day the latest one passed is due, never several at once.
 * Null means nothing is due yet.
 */
export function dueCheckpoint(daysLeft: number): number | null {
  const passed = REMINDER_CHECKPOINTS.filter((c) => c >= daysLeft && (daysLeft < 0 ? c < 0 : c >= 0));
  return passed.length ? Math.min(...passed) : null;
}

export function lifecycleState(
  sub: Period | null,
  opts: { timeZone?: string | null; now?: Date; tenantStatus?: string; deletionReviewOpen?: boolean } = {}
): LifecycleState {
  const now = opts.now ?? new Date();
  if (opts.tenantStatus === "SUSPENDED" || sub?.status === "SUSPENDED" || sub?.status === "HALTED") return "SUSPENDED";
  if (!sub || sub.status === "PENDING") return "PENDING_PAYMENT";
  if (opts.deletionReviewOpen) return "DELETION_PENDING";
  if (sub.status === "CANCELLED") return "CANCELLED";
  if (sub.status === "EXPIRED" || accessEndsAt(sub, opts.timeZone) < now) return "EXPIRED";
  if (new Date(sub.currentPeriodEnd) < now) return "PAST_DUE";
  return daysUntilEnd(sub.currentPeriodEnd, opts.timeZone, now) <= 7 ? "EXPIRING_SOON" : "ACTIVE";
}
