import type { Prisma } from "@/generated/prisma/client";
import { calcCheckoutTotals } from "@/lib/checkout";
import { sortSubscriptionsByRelevance } from "@/lib/current-subscription";
import { isEmailAddress, isEmailConfigured, sendEmail, type EmailTransport } from "@/lib/email";
import { withOptionalRlsTransaction, withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { buildReminder } from "@/lib/subscription-emails";
import { accessEndsAt, daysUntilEnd, dueCheckpoint, retentionEndsAt } from "@/lib/subscription-rules";
import {
  agreedAmountPaise,
  fetchCapturedPayment,
  fetchGatewayOrder,
  readOrderNotes,
  settleTenantPayment,
  type GatewayOrder,
  type GatewayPayment,
} from "@/lib/subscription-settlement";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_EMAIL_ATTEMPTS = 5;
/** A send that never reported back may be repeated after this long; the provider drops the duplicate. */
const SEND_LEASE_MS = 15 * 60 * 1000;
const PARALLEL_TENANTS = 5;

export interface ReminderResult {
  subscriptionId: string;
  tenantId: string;
  tenantName: string;
  daysRemaining: number;
  checkpoint: number;
  createdInApp: boolean;
  createdEmail: boolean;
}

export interface LifecycleOptions {
  now?: Date;
  emailTransport?: EmailTransport;
  gateway?: {
    order: (orderId: string) => Promise<GatewayOrder | null>;
    capturedPayment: (orderId: string) => Promise<GatewayPayment | null>;
  };
  /** Stop starting new restaurants after this long; the next run carries on. */
  budgetMs?: number;
}

const cronCtx = (tenantId: string): RlsContextParams => ({ tenantId, accessMode: "cron_system" });
const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL || "https://restronexpos.com").replace(/\/$/, "");

/** Moves plans whose access has ended to EXPIRED and writes the reminder that is due today. */
async function stepTenant(tx: Prisma.TransactionClient, tenantId: string, now: Date, emailOn: boolean) {
  const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) return null;
  const subs = await tx.subscription.findMany({ where: { tenantId }, include: { plan: true } });
  const statusUpdates: { subscriptionId: string; newStatus: string }[] = [];

  for (const s of subs) {
    if (s.status !== "ACTIVE" && s.status !== "PAST_DUE") continue;
    const next = accessEndsAt(s, tenant.timeZone) < now ? "EXPIRED" : s.currentPeriodEnd < now ? "PAST_DUE" : s.status;
    if (next === s.status) continue;
    // The end date is part of the condition: a renewal that lands at this moment must win
    const { count } = await tx.subscription.updateMany({
      where: { id: s.id, status: s.status, currentPeriodEnd: s.currentPeriodEnd },
      data: { status: next },
    });
    if (!count) continue;
    await tx.auditLog.create({
      data: {
        tenantId,
        action: `SUBSCRIPTION_${next}`,
        entity: "Subscription",
        entityId: s.id,
        metadataJson: JSON.stringify({ from: s.status, periodEnd: s.currentPeriodEnd.toISOString() }),
      },
    });
    s.status = next;
    statusUpdates.push({ subscriptionId: s.id, newStatus: next });
  }

  const sub = sortSubscriptionsByRelevance(subs, now)[0];
  if (!sub || sub.status === "PENDING" || tenant.status !== "ACTIVE") return { tenant, sub: null, statusUpdates, reminder: null };

  const daysLeft = daysUntilEnd(sub.currentPeriodEnd, tenant.timeZone, now);
  const checkpoint = dueCheckpoint(daysLeft);
  let reminder: ReminderResult | null = null;
  if (checkpoint !== null) {
    let amountDuePaise: number | null = null;
    try {
      const outletCount = Math.max(1, await tx.outlet.count({ where: { tenantId } }));
      amountDuePaise = calcCheckoutTotals({
        planSlug: sub.plan.slug,
        billingCycle: sub.billingCycle === "ANNUAL" ? "ANNUAL" : "MONTHLY",
        outletCount,
        planPricingOverride: sub.plan,
      }).totalPaise;
    } catch {
      // A retired plan has no price; the reminder then goes out without an amount
    }
    const content = buildReminder({
      restaurantName: tenant.name,
      planName: sub.plan.name,
      periodEnd: sub.currentPeriodEnd,
      gracePeriodEndsAt: sub.gracePeriodEndsAt,
      timeZone: tenant.timeZone,
      daysLeft,
      amountDuePaise,
      renewUrl: `${appUrl()}/app/subscription`,
    });
    const base = {
      subscriptionId: sub.id,
      tenantId,
      daysBefore: checkpoint,
      periodEnd: sub.currentPeriodEnd,
      title: content.subject,
      message: content.inApp,
    };
    // The unique key (plan, period, checkpoint, channel) makes a second run do nothing
    const inApp = await tx.subscriptionNotification.createMany({
      data: [{ ...base, channel: "IN_APP", status: "SENT", sentAt: now }],
      skipDuplicates: true,
    });
    const valid = isEmailAddress(tenant.email);
    const email = await tx.subscriptionNotification.createMany({
      data: [
        {
          ...base,
          channel: "EMAIL",
          status: valid ? "PENDING" : "FAILED",
          lastError: valid ? (emailOn ? null : "Email provider is not set up") : "The restaurant has no valid email address",
          nextRetryAt: valid ? now : null,
          metadataJson: JSON.stringify({ recipientEmail: tenant.email, text: content.text, html: content.html }),
        },
      ],
      skipDuplicates: true,
    });
    if (email.count) {
      // An older reminder that never went out would now say the wrong thing
      await tx.subscriptionNotification.updateMany({
        where: {
          tenantId,
          channel: "EMAIL",
          status: { in: ["PENDING", "FAILED"] },
          nextRetryAt: { not: null },
          NOT: { subscriptionId: sub.id, periodEnd: sub.currentPeriodEnd, daysBefore: checkpoint },
        },
        data: { status: "SKIPPED", nextRetryAt: null, lastError: "Replaced by a newer reminder" },
      });
    }
    if (inApp.count || email.count) {
      reminder = {
        subscriptionId: sub.id,
        tenantId,
        tenantName: tenant.name,
        daysRemaining: daysLeft,
        checkpoint,
        createdInApp: inApp.count > 0,
        createdEmail: email.count > 0,
      };
    }
  }
  return { tenant, sub, statusUpdates, reminder };
}

/** Sends the reminders that are due. The network call happens outside any database transaction. */
async function sendDueEmails(tenantId: string, now: Date, send: EmailTransport) {
  const out = { sent: 0, failed: 0 };
  const due = await withRlsTransaction(cronCtx(tenantId), async (tx) => {
    const rows = await tx.subscriptionNotification.findMany({
      where: {
        tenantId,
        channel: "EMAIL",
        status: { in: ["PENDING", "FAILED", "SENDING"] },
        nextRetryAt: { lte: now },
        attempts: { lt: MAX_EMAIL_ATTEMPTS },
      },
      include: { subscription: { select: { currentPeriodEnd: true } } },
      take: 5,
    });
    const claimed: typeof rows = [];
    for (const row of rows) {
      if (row.periodEnd && row.periodEnd.getTime() !== row.subscription.currentPeriodEnd.getTime()) {
        await tx.subscriptionNotification.updateMany({
          where: { id: row.id },
          data: { status: "SKIPPED", nextRetryAt: null, lastError: "Renewed before it was sent" },
        });
        continue;
      }
      // Two runs at once: only the one that moves the row may send it
      const { count } = await tx.subscriptionNotification.updateMany({
        where: { id: row.id, status: row.status, attempts: row.attempts, nextRetryAt: row.nextRetryAt },
        data: { status: "SENDING", attempts: { increment: 1 }, nextRetryAt: new Date(now.getTime() + SEND_LEASE_MS) },
      });
      if (count) claimed.push(row);
    }
    return claimed;
  });

  for (const row of due) {
    const meta = JSON.parse(row.metadataJson || "{}") as { recipientEmail?: string; text?: string; html?: string };
    const message = {
      to: meta.recipientEmail || "",
      subject: row.title,
      text: meta.text || row.message,
      html: meta.html || row.message,
      idempotencyKey: row.id,
      tags: { tenant: tenantId, notification: row.id },
    };
    let result = await send(message);
    if (result.ok === false && result.reason === "TEMPORARY") {
      await new Promise((r) => setTimeout(r, 1000));
      result = await send(message);
    }
    const attempts = row.attempts + 1;
    const again = result.ok === false && result.reason !== "REJECTED" && attempts < MAX_EMAIL_ATTEMPTS;
    await withRlsTransaction(cronCtx(tenantId), (tx) =>
      tx.subscriptionNotification.updateMany({
        where: { id: row.id, status: "SENDING" },
        data: result.ok === true
          ? { status: "SENT", sentAt: new Date(), providerMessageId: result.messageId, nextRetryAt: null, lastError: null }
          : {
              status: "FAILED",
              lastError: result.error,
              nextRetryAt: again ? new Date(now.getTime() + 2 ** attempts * 30 * 60 * 1000) : null,
            },
      })
    );
    if (result.ok) out.sent++;
    else out.failed++;
  }
  return out;
}

/** Finds payments that Razorpay took but nobody told us about, and starts the plan they paid for. */
async function reconcilePayments(tenantId: string, now: Date, gateway: NonNullable<LifecycleOptions["gateway"]>) {
  const pending = await withRlsTransaction(cronCtx(tenantId), (tx) =>
    tx.subscriptionPayment.findMany({
      where: {
        subscription: { tenantId },
        status: { in: ["PENDING", "FAILED"] },
        razorpayOrderId: { startsWith: "order_" },
        createdAt: { gte: new Date(now.getTime() - 7 * DAY_MS), lte: new Date(now.getTime() - 10 * 60 * 1000) },
      },
      orderBy: { createdAt: "desc" },
      take: 5,
    })
  );
  let recovered = 0;
  for (const row of pending) {
    const orderId = row.razorpayOrderId!;
    const order = await gateway.order(orderId);
    if (!order || order.status !== "paid") continue;
    const payment = await gateway.capturedPayment(orderId);
    const notes = readOrderNotes(order.notes);
    if (!payment || notes.tenantId !== tenantId || !notes.planSlug || !notes.billingCycle) continue;
    const { planSlug, billingCycle } = notes;
    const sub = await withRlsTransaction({ tenantId, accessMode: "webhook_system" }, (tx) =>
      settleTenantPayment(tx, {
        tenantId,
        planSlug,
        billingCycle,
        outletCount: notes.outletCount,
        coupon: notes.coupon,
        amountPaise: payment.amount,
        currency: payment.currency,
        agreedPaise: agreedAmountPaise(order),
        paymentId: payment.id,
        orderId,
        source: "reconciliation",
        now,
      })
    );
    if (sub) recovered++;
  }
  return recovered;
}

/**
 * Puts a restaurant forward for deletion once its data has been kept for the full period and the owner
 * had the final warning. This only opens a review: a person decides, and nothing is removed here.
 */
async function openDeletionReview(tx: Prisma.TransactionClient, tenantId: string, now: Date) {
  const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
  const subs = await tx.subscription.findMany({ where: { tenantId } });
  const sub = sortSubscriptionsByRelevance(subs, now)[0];
  if (!tenant || !sub || sub.status === "PENDING") return false;
  if (subs.some((s) => (s.status === "ACTIVE" || s.status === "PAST_DUE") && accessEndsAt(s, tenant.timeZone) >= now)) return false;
  const keepUntil = retentionEndsAt(sub, tenant.timeZone);
  if (keepUntil > now) return false;

  // The final warning must be five days old, so a restaurant that expired long ago is warned first
  const warned = await tx.subscriptionNotification.findFirst({
    where: { subscriptionId: sub.id, periodEnd: sub.currentPeriodEnd, daysBefore: -85, createdAt: { lte: new Date(now.getTime() - 5 * DAY_MS) } },
  });
  if (!warned) return false;
  const paymentOpen = await tx.subscriptionPayment.findFirst({
    where: { subscription: { tenantId }, status: "PENDING", createdAt: { gte: new Date(now.getTime() - 7 * DAY_MS) } },
  });
  if (paymentOpen) return false;
  const open = await tx.tenantDeletionReview.findFirst({
    where: { tenantId, status: { in: ["ELIGIBLE", "ON_HOLD", "APPROVED"] } },
  });
  if (open) return false;

  await tx.tenantDeletionReview.create({
    data: {
      tenantId,
      tenantName: tenant.name,
      subscriptionId: sub.id,
      expiredAt: sub.currentPeriodEnd,
      retentionEndsAt: keepUntil,
      eligibleAt: now,
    },
  });
  await tx.auditLog.create({
    data: { tenantId, action: "TENANT_ELIGIBLE_FOR_DELETION_REVIEW", entity: "Tenant", entityId: tenantId },
  });
  return true;
}

/**
 * The daily subscription job. Each restaurant is handled in its own transactions, so one failure does
 * not stop the others, and a failed email never undoes a status change. Safe to run twice.
 */
export async function processSubscriptionRenewalReminders(opts: LifecycleOptions = {}) {
  const now = opts.now ?? new Date();
  const started = Date.now();
  const send = opts.emailTransport ?? sendEmail;
  const emailOn = Boolean(opts.emailTransport) || isEmailConfigured();
  const gateway = opts.gateway ?? { order: fetchGatewayOrder, capturedPayment: fetchCapturedPayment };

  const rows = await withRlsTransaction({ accessMode: "cron_scheduler" }, (tx) =>
    tx.subscription.findMany({ select: { tenantId: true }, distinct: ["tenantId"], orderBy: { tenantId: "asc" } })
  );
  const result = {
    processedCount: 0,
    remaining: 0,
    remindersSent: [] as ReminderResult[],
    statusUpdates: [] as { subscriptionId: string; newStatus: string }[],
    emailsSent: 0,
    emailsFailed: 0,
    emailConfigured: emailOn,
    paymentsRecovered: 0,
    deletionReviewsOpened: 0,
    errors: [] as { tenantId: string; step: string; error: string }[],
  };

  const queue = rows.map((r) => r.tenantId);
  const attempt = async <T>(tenantId: string, step: string, fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch (err) {
      const error = (err as Error).message.slice(0, 200);
      console.error(`[Subscription job] ${step} failed for ${tenantId}:`, error);
      result.errors.push({ tenantId, step, error });
      return null;
    }
  };
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      if (opts.budgetMs && Date.now() - started > opts.budgetMs) {
        queue.unshift(id);
        return;
      }
      const tenantId = id;
      // Payments first: a restaurant that has paid must not be told that it expired
      result.paymentsRecovered += (await attempt(tenantId, "payments", () => reconcilePayments(tenantId, now, gateway))) ?? 0;
      const step = await attempt(tenantId, "status", () =>
        withRlsTransaction(cronCtx(tenantId), (tx) => stepTenant(tx, tenantId, now, emailOn))
      );
      if (step) {
        result.statusUpdates.push(...step.statusUpdates);
        if (step.reminder) result.remindersSent.push(step.reminder);
      }
      if (await attempt(tenantId, "deletion review", () => withRlsTransaction(cronCtx(tenantId), (tx) => openDeletionReview(tx, tenantId, now)))) {
        result.deletionReviewsOpened++;
      }
      if (emailOn) {
        const mail = await attempt(tenantId, "email", () => sendDueEmails(tenantId, now, send));
        result.emailsSent += mail?.sent ?? 0;
        result.emailsFailed += mail?.failed ?? 0;
      }
      result.processedCount++;
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_TENANTS }, worker));
  result.remaining = queue.length;
  return result;
}

/** Keeps a line per scheduled run, so Platform Admin can see that the jobs really run. */
export async function recordJobRun(job: string, startedAt: Date, status: "OK" | "PARTIAL" | "FAILED", summary: unknown, error?: string) {
  await withRlsTransaction({ accessMode: "cron_scheduler" }, (tx) =>
    tx.backgroundJobRun.createMany({
      data: [{ job, status, startedAt, finishedAt: new Date(), summaryJson: JSON.stringify(summary ?? null), error: error?.slice(0, 500) }],
    })
  ).catch((err) => console.error(`[Job log] ${job}:`, (err as Error).message));
}

export async function getTenantActiveRenewalReminders(tenantId: string, rlsContext?: RlsContextParams) {
  const ctx: RlsContextParams = rlsContext ?? { tenantId, accessMode: "tenant_member" };
  return withOptionalRlsTransaction(ctx, (tx) =>
    tx.subscriptionNotification.findMany({
      where: { tenantId, channel: "IN_APP" },
      orderBy: { createdAt: "desc" },
      take: 5,
    })
  );
}
