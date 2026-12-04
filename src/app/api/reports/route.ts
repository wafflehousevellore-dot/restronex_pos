import { NextRequest, NextResponse } from "next/server";
import {
  requireStaffContext,
  getTenantOutletScope,
  authErrorResponse,
} from "@/lib/server-auth";
import { getOrSetCache } from "@/lib/cache";
import { computeEnterpriseReport, DateRangePreset } from "@/lib/enterprise-reporting";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const requestedOutletId = req.nextUrl.searchParams.get("outletId")?.trim() || null;

    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "reports.view",
    });
    const tenantId = membership.tenantId;
    const allowedOutlets = await getTenantOutletScope(membership, requestedOutletId);
    const effectiveOutletId =
      requestedOutletId ||
      (membership.outletId ? allowedOutlets[0] : allowedOutlets.length === 1 ? allowedOutlets[0] : null);

    const rangePreset = (req.nextUrl.searchParams.get("rangePreset") || "LAST_30_DAYS") as DateRangePreset;
    const startDate = req.nextUrl.searchParams.get("startDate") || undefined;
    const endDate = req.nextUrl.searchParams.get("endDate") || undefined;
    const orderType = req.nextUrl.searchParams.get("orderType") || "ALL";
    const paymentMethod = req.nextUrl.searchParams.get("paymentMethod") || "ALL";
    const categoryId = req.nextUrl.searchParams.get("categoryId") || null;
    const staffId = req.nextUrl.searchParams.get("staffId") || null;

    const rlsContext = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email,
      tenantId,
      outletId: membership.outletId ?? effectiveOutletId ?? null,
      accessMode: "tenant_member" as const,
    };

    const cacheKey = `report_${tenantId}_${effectiveOutletId || allowedOutlets.join(",") || "all"}_${rangePreset}_${startDate || ""}_${endDate || ""}_${orderType}_${paymentMethod}_${categoryId || ""}_${staffId || ""}`;
    const report = await getOrSetCache(
      cacheKey,
      () =>
        computeEnterpriseReport(
          {
            tenantId,
            outletId: effectiveOutletId,
            allowedOutletIds: allowedOutlets,
            rangePreset,
            startDate,
            endDate,
            orderType,
            paymentMethod,
            categoryId,
            staffId,
          },
          { rlsContext }
        ),
      15 // 15-second TTL prevents repeated heavy DB aggregations on tab switching
    );

    return NextResponse.json(report);
  } catch (error: any) {
    if (typeof error?.status === "number") {
      return authErrorResponse(error);
    }
    console.error("Enterprise report generation error:", error);
    return NextResponse.json({ error: error.message || "Failed to generate report" }, { status: 500 });
  }
}
