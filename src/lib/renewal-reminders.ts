import { normalizeTimeZone } from "@/lib/timezone";
import { GRACE_PERIOD_DAYS } from "./subscription";
import { withOptionalRlsTransaction, withRlsTransaction, type RlsContextParams } from "./rls-context";

export interface ReminderResult {
  subscriptionId: string;
  tenantId: string;
  tenantName: string;
  daysRemaining: number;
  checkpoint: number; // 7, 3, 1, 0
  createdInApp: boolean;
  createdEmail: boolean;
}

export async function processSubscriptionRenewalReminders(): Promise<{
  processedCount: number;
  remindersSent: ReminderResult[];
  statusUpdates: { subscriptionId: string; newStatus: string }[];
}> {
  const now = new Date();

  // Stage A: cron_scheduler reads only minimal subscription IDs & tenant IDs
  const subTargets = await withRlsTransaction(
    { accessMode: "cron_scheduler" },
    (tx) =>
      tx.subscription.findMany({
        where: {
          status: { in: ["ACTIVE", "PAST_DUE"] },
        },
        select: {
          id: true,
          tenantId: true,
        },
      })
  );

  const remindersSent: ReminderResult[] = [];
  const statusUpdates: { subscriptionId: string; newStatus: string }[] = [];

  // Stage B: Process each subscription in its own tenant-pinned cron_system transaction
  for (const target of subTargets) {
    const stepOutcome = await withRlsTransaction(
      { tenantId: target.tenantId, accessMode: "cron_system" },
      async (tx) => {
        const sub = await tx.subscription.findUnique({
          where: { id: target.id },
          include: {
            tenant: true,
            plan: true,
          },
        });
        if (!sub || (sub.status !== "ACTIVE" && sub.status !== "PAST_DUE")) {
          return null;
        }

        const periodEnd = new Date(sub.currentPeriodEnd);
        const graceEnd =
          sub.gracePeriodEndsAt ||
          new Date(periodEnd.getTime() + GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000);

        const msUntilExpiry = periodEnd.getTime() - now.getTime();
        const daysUntilExpiry = msUntilExpiry / (1000 * 60 * 60 * 24);

        let localStatusUpdate: { subscriptionId: string; newStatus: string } | null = null;

        // 1. Expiry & Grace Period State Machine
        if (now > graceEnd) {
          await tx.subscription.update({
            where: { id: sub.id },
            data: { status: "EXPIRED" },
          });
          localStatusUpdate = { subscriptionId: sub.id, newStatus: "EXPIRED" };
          return { statusUpdate: localStatusUpdate, reminder: null };
        } else if (now > periodEnd && now <= graceEnd && sub.status !== "PAST_DUE") {
          await tx.subscription.update({
            where: { id: sub.id },
            data: { status: "PAST_DUE" },
          });
          localStatusUpdate = { subscriptionId: sub.id, newStatus: "PAST_DUE" };
        }

        // 2. Identify Applicable Reminder Checkpoint (7, 3, 1, 0 days)
        let applicableCheckpoint: number | null = null;

        if (daysUntilExpiry <= 7.5 && daysUntilExpiry >= 6.0) {
          applicableCheckpoint = 7;
        } else if (daysUntilExpiry <= 3.5 && daysUntilExpiry >= 2.0) {
          applicableCheckpoint = 3;
        } else if (daysUntilExpiry <= 1.5 && daysUntilExpiry >= 0.5) {
          applicableCheckpoint = 1;
        } else if (daysUntilExpiry <= 0.5 && daysUntilExpiry >= -0.5) {
          applicableCheckpoint = 0;
        }

        if (applicableCheckpoint === null) {
          return { statusUpdate: localStatusUpdate, reminder: null };
        }

        const checkpointDays = applicableCheckpoint;
        const planName = sub.plan?.name || "RestroNex";
        const title =
          checkpointDays === 0
            ? `Subscription Renews Today: ${planName} Plan`
            : `Subscription Renewal Reminder: ${checkpointDays} Day${checkpointDays > 1 ? "s" : ""} Remaining`;

        const message =
          checkpointDays === 0
            ? `Your ${planName} subscription for ${sub.tenant.name} is due for renewal today. Please renew to ensure uninterrupted POS billing access.`
            : `Your ${planName} subscription for ${sub.tenant.name} will renew in ${checkpointDays} days on ${periodEnd.toLocaleDateString("en-IN", { timeZone: normalizeTimeZone(sub.tenant.timeZone) })}.`;

        // Pre-check idempotency cleanly inside PostgreSQL transaction before insert
        const existingInApp = await tx.subscriptionNotification.findFirst({
          where: { subscriptionId: sub.id, daysBefore: checkpointDays, channel: "IN_APP" },
          select: { id: true },
        });
        let createdInApp = false;
        if (!existingInApp) {
          await tx.subscriptionNotification.create({
            data: {
              subscriptionId: sub.id,
              tenantId: sub.tenantId,
              daysBefore: checkpointDays,
              channel: "IN_APP",
              title,
              message,
              status: "SENT",
            },
          });
          createdInApp = true;
        }

        const existingEmail = await tx.subscriptionNotification.findFirst({
          where: { subscriptionId: sub.id, daysBefore: checkpointDays, channel: "EMAIL" },
          select: { id: true },
        });
        let createdEmail = false;
        if (!existingEmail) {
          await tx.subscriptionNotification.create({
            data: {
              subscriptionId: sub.id,
              tenantId: sub.tenantId,
              daysBefore: checkpointDays,
              channel: "EMAIL",
              title,
              message,
              status: "SENT",
              metadataJson: JSON.stringify({ recipientEmail: sub.tenant.email }),
            },
          });
          createdEmail = true;
        }

        const reminder =
          createdInApp || createdEmail
            ? {
                subscriptionId: sub.id,
                tenantId: sub.tenantId,
                tenantName: sub.tenant.name,
                daysRemaining: Math.round(daysUntilExpiry),
                checkpoint: checkpointDays,
                createdInApp,
                createdEmail,
              }
            : null;

        return { statusUpdate: localStatusUpdate, reminder };
      }
    );

    if (stepOutcome?.statusUpdate) {
      statusUpdates.push(stepOutcome.statusUpdate);
    }
    if (stepOutcome?.reminder) {
      remindersSent.push(stepOutcome.reminder);
    }
  }

  return {
    processedCount: subTargets.length,
    remindersSent,
    statusUpdates,
  };
}

export async function getTenantActiveRenewalReminders(
  tenantId: string,
  rlsContext?: RlsContextParams
) {
  const ctx: RlsContextParams = rlsContext ?? {
    tenantId,
    accessMode: "tenant_member",
  };
  return withOptionalRlsTransaction(ctx, (tx) =>
    tx.subscriptionNotification.findMany({
      where: {
        tenantId,
        channel: "IN_APP",
      },
      orderBy: { createdAt: "desc" },
      take: 5,
    })
  );
}

