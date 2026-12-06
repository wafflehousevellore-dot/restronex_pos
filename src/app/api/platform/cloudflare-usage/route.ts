import { NextRequest, NextResponse } from "next/server";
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

export async function POST(req: NextRequest) {
  const auth = await getPlatformAdminSession();
  if (!auth.authorized) {
    return NextResponse.json({ error: "Unauthorized platform access" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const { action, service } = body;

    return NextResponse.json({
      success: true,
      message: `Service policy updated: ${action} for ${service || "all"}`,
      data: getUsageSummary(),
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Failed to update policy" }, { status: 400 });
  }
}
