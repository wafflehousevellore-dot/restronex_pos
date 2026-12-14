import { NextRequest, NextResponse } from "next/server";
import { requireStaffContext, authErrorResponse } from "@/lib/server-auth";
import { processDueBackgroundJobs } from "@/lib/background-jobs";
import { cleanupExpiredRateLimitBuckets } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    const cronSecret = process.env.CRON_SECRET;

    if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
      const result = await processDueBackgroundJobs({ limit: 50 });
      const rateLimitCleanup = await cleanupExpiredRateLimitBuckets({ batchSize: 500 });
      return NextResponse.json({ ok: true, ...result, rateLimitCleanup });
    }

    const body = await req.json().catch(() => ({}));
    const { user, membership } = await requireStaffContext({
      tenantId: body?.tenantId || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;

    const result = await processDueBackgroundJobs({
      tenantId,
      limit: 25,
      rlsContext: {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return authErrorResponse(err);
  }
}

