import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  requireStaffContext,
  getTenantOutletScope,
  authErrorResponse,
} from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  try {
    const searchParams = req.nextUrl.searchParams;
    const requestedTenantId = searchParams.get("tenantId") || undefined;
    const outletId = searchParams.get("outletId");
    const channel = searchParams.get("channel");
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "30", 10)));

    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "orders.view",
    });
    const allowedOutlets = await getTenantOutletScope(membership, outletId);

    const where: any = {
      tenantId: membership.tenantId,
      outletId: { in: allowedOutlets },
    };
    if (channel) where.channel = channel.toUpperCase();

    const logs = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId: membership.tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      (tx) =>
        tx.customerMessageLog.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: limit,
          include: {
            order: {
              select: {
                orderNumber: true,
                totalPaise: true,
              },
            },
          },
        })
    );

    return NextResponse.json({ logs });
  } catch (err: any) {
    if (typeof err?.status === "number") {
      return authErrorResponse(err);
    }
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
