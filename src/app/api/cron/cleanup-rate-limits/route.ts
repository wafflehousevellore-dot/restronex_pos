import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { cleanupExpiredRateLimitBuckets } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const CRON_CLEANUP_BATCH_SIZE = 500;

function isAuthorizedCronRequest(
  authHeader: string | null,
  cronSecret: string | undefined
): boolean {
  if (!cronSecret || !cronSecret.trim() || !authHeader) {
    return false;
  }

  const prefix = "Bearer ";
  if (!authHeader.startsWith(prefix)) {
    return false;
  }

  const providedToken = authHeader.slice(prefix.length);
  const expectedBuf = Buffer.from(cronSecret, "utf8");
  const providedBuf = Buffer.from(providedToken, "utf8");

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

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
