import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { platformGstBps } from "@/lib/platform-tax";
import { isRazorpayConfigured, isRazorpayLiveMode, isWebhookConfigured } from "@/lib/razorpay";
import { ensureSeedPlans } from "@/lib/seed";
import {
  getPlatformAdminRlsContext,
  logPlatformAdminAction,
  PRIMARY_PLATFORM_OWNER_EMAIL,
  requirePlatformOwnerApi,
} from "@/lib/platform-auth";

export async function GET() {
  const guard = await requirePlatformOwnerApi();
  if (!guard.ok) return guard.response;

  const { tenantCount, outletCount, userCount, activeSubCount } = await withRlsTransaction(
    getPlatformAdminRlsContext(guard.auth.user),
    async (tx) => {
      const tenantCount = await tx.tenant.count();
      const outletCount = await tx.outlet.count();
      const userCount = await tx.user.count();
      const activeSubCount = await tx.subscription.count({ where: { status: "ACTIVE" } });
      return { tenantCount, outletCount, userCount, activeSubCount };
    }
  );

  return NextResponse.json({
    primaryOwnerEmail: PRIMARY_PLATFORM_OWNER_EMAIL,
    mfaEnrolled: guard.auth.mfaEnrolled,
    mfaVerifiedInSession: guard.auth.mfaVerifiedInSession,
    totpEnabled: guard.auth.totpEnabled,
    clerkMfaEnrolled: guard.auth.clerkMfaEnrolled,
    remainingBackupCodes: guard.auth.remainingBackupCodes,
    gstBps: platformGstBps(),
    razorpayConfigured: isRazorpayConfigured(),
    razorpayLiveMode: isRazorpayLiveMode(),
    webhookConfigured: isWebhookConfigured(),
    clerkConfigured: Boolean(process.env.CLERK_SECRET_KEY && process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY),
    stats: {
      tenantCount,
      outletCount,
      userCount,
      activeSubCount,
    },
  });
}

export async function POST(req: NextRequest) {
  const guard = await requirePlatformOwnerApi();
  if (!guard.ok) return guard.response;

  try {
    const body = await req.json();
    const { action, demoRequestId, demoStatus } = body as {
      action?: "SYNC_PLANS" | "UPDATE_DEMO_STATUS";
      demoRequestId?: string;
      demoStatus?: string;
    };

    const rlsContext = getPlatformAdminRlsContext(guard.auth.user);

    if (action === "SYNC_PLANS") {
      await withRlsTransaction(rlsContext, async (tx) => {
        await ensureSeedPlans({ tx, rlsContext });
        await logPlatformAdminAction({
          userId: guard.auth.user.id,
          action: "PLATFORM_PLANS_SYNCED",
          entity: "SubscriptionPlan",
          tx,
        });
      });
      return NextResponse.json({ ok: true, message: "Plans synchronized with central pricing config." });
    }

    if (action === "UPDATE_DEMO_STATUS") {
      if (!demoRequestId || !demoStatus) {
        return NextResponse.json({ error: "demoRequestId and demoStatus required" }, { status: 400 });
      }
      const allowed = ["NEW", "CONTACTED", "CONVERTED", "CLOSED"];
      if (!allowed.includes(demoStatus)) {
        return NextResponse.json({ error: "Invalid demo status" }, { status: 400 });
      }
      const updated = await withRlsTransaction(rlsContext, async (tx) => {
        const res = await tx.demoRequest.update({
          where: { id: demoRequestId },
          data: { status: demoStatus },
        });
        await logPlatformAdminAction({
          userId: guard.auth.user.id,
          action: "PLATFORM_DEMO_REQUEST_UPDATED",
          entity: "DemoRequest",
          entityId: demoRequestId,
          metadata: { status: demoStatus },
          tx,
        });
        return res;
      });
      return NextResponse.json({ ok: true, demoRequest: updated });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Action failed" }, { status: 500 });
  }
}

