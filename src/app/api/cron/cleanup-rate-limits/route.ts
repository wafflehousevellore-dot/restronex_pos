import { NextRequest, NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { cleanupExpiredRateLimitBuckets } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const CRON_CLEANUP_BATCH_SIZE = 500;

export async function GET(req: NextRequest) {
  if (!isAuthorizedCronRequest(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const cleanup = await cleanupExpiredRateLimitBuckets({
      batchSize: CRON_CLEANUP_BATCH_SIZE,
      throwOnError: true,
    });

    return NextResponse.json({
      ok: true,
      deleted: cleanup.deleted,
      batchSize: CRON_CLEANUP_BATCH_SIZE,
    });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
