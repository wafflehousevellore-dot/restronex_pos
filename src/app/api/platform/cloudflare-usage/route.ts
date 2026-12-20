import { NextResponse } from "next/server";
import { getPlatformAdminSession } from "@/lib/platform-auth";
import {
  getUsageSummary,
  shouldThrottleOptionalWorkloads,
  shouldPauseNonessentialWork,
} from "@/lib/cloudflare/usage-guard";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await getPlatformAdminSession();
  if (!auth.authorized) {
    return NextResponse.json({ error: "Unauthorized platform access" }, { status: 403 });
  }

  const summary = getUsageSummary();
  return NextResponse.json({
    success: true,
    data: summary,
    flags: {
      optionalWorkloadsThrottled: shouldThrottleOptionalWorkloads(),
      nonessentialWorkPaused: shouldPauseNonessentialWork(),
    },
  });
}

/**
 * FRD-PLAT-01: changing Cloudflare service policies is not implemented. This previously
 * answered "Service policy updated" without changing anything; it now says so honestly.
 */
export async function POST() {
  const auth = await getPlatformAdminSession();
  if (!auth.authorized) {
    return NextResponse.json({ error: "Unauthorized platform access" }, { status: 403 });
  }
  return NextResponse.json(
    {
      success: false,
      code: "NOT_IMPLEMENTED",
      error: "Updating Cloudflare service policies is not available. No change was made.",
      data: getUsageSummary(),
    },
    { status: 501 }
  );
}
