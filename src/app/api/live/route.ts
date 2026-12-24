import { NextResponse } from "next/server";
import { liveSubscription } from "@/lib/live-signal";
import { authErrorResponse, requireStaffContext } from "@/lib/server-auth";

/** Where this member's screens listen for changes of their own restaurant. */
export async function GET() {
  try {
    const { membership } = await requireStaffContext();
    const live = liveSubscription(membership.tenantId);
    return NextResponse.json(live ? { enabled: true, ...live } : { enabled: false }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
