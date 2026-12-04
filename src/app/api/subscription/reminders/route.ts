import { NextRequest, NextResponse } from "next/server";
import { requireStaffContext, authErrorResponse } from "@/lib/server-auth";
import { withRlsTransaction } from "@/lib/rls-context";
import { processSubscriptionRenewalReminders } from "@/lib/renewal-reminders";
import { logPlatformAdminAction, requirePlatformOwnerApi } from "@/lib/platform-auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "subscription.view",
    });
    const tenantId = membership.tenantId;

    const notifications = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      (tx) =>
        tx.subscriptionNotification.findMany({
          where: { tenantId },
          orderBy: { createdAt: "desc" },
          take: 10,
        })
    );

    return NextResponse.json({ notifications });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  // Allow verified Platform Owner via Clerk or authorized Cron secret
  const authHeader = req.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;
  const isCron = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

  let adminUserId: string | null = null;
  if (!isCron) {
    const guard = await requirePlatformOwnerApi();
    if (!guard.ok) return guard.response;
    adminUserId = guard.auth.user.id;
  }

  const result = await processSubscriptionRenewalReminders();
  if (adminUserId) {
    await logPlatformAdminAction({
      userId: adminUserId,
      action: "PLATFORM_RENEWAL_REMINDERS_TRIGGERED",
      entity: "Subscription",
      metadata: {
        processedCount: result.processedCount,
        remindersSentCount: result.remindersSent.length,
        statusUpdatesCount: result.statusUpdates.length,
      },
    });
  }
  return NextResponse.json({ ok: true, result });
}

