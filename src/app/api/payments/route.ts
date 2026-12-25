import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { canSeePayments, canSeeTakings } from "@/lib/permissions";
import { authErrorResponse, getTenantOutletScope, requireStaffContext } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "pos.view",
    });
    if (!canSeePayments(membership.role, membership.permissions)) {
      return NextResponse.json(
        { error: "Forbidden: you do not have permission to view payments" },
        { status: 403 }
      );
    }
    const showTakings = canSeeTakings(membership.role, membership.permissions);
    const tenantId = membership.tenantId;
    const allowedOutlets = await getTenantOutletScope(membership, req.nextUrl.searchParams.get("outletId"));

    const method = req.nextUrl.searchParams.get("method");
    const status = req.nextUrl.searchParams.get("status");
    const limit = Math.min(Math.max(1, Number(req.nextUrl.searchParams.get("limit")) || 50), 100);

    const outletScope = { outletId: { in: allowedOutlets } };
    const where: any = { tenantId, ...outletScope };
    if (method) where.method = method;
    if (status) where.status = status;

    const { payments, aggregate, refundsAggregate } = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      async (tx) => {
        const paymentRows = await tx.payment.findMany({
          where,
          take: limit,
          orderBy: { createdAt: "desc" },
          include: {
            order: {
              select: {
                id: true,
                orderNumber: true,
                customerName: true,
                customerPhone: true,
                type: true,
              },
            },
            refunds: true,
          },
        });
        const agg = await tx.payment.groupBy({
          by: ["method", "isGatewayConfirmed", "status"],
          // Refunded payments were still taken; what went back is subtracted below
          where: {
            tenantId,
            status: { in: ["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED"] },
            ...outletScope,
          },
          _sum: { amountPaise: true, refundedPaise: true },
          _count: { id: true },
        });
        const refundsAgg = await tx.paymentRefund.aggregate({
          where: { tenantId, status: "PROCESSED", payment: outletScope },
          _sum: { amountPaise: true },
          _count: true,
        });
        return { payments: paymentRows, aggregate: agg, refundsAggregate: refundsAgg };
      }
    );

  let totalSalesPaise = 0;
  let netSalesPaise = 0;
  let onlineGatewayPaise = 0;
  let cashPaise = 0;
  let cardTerminalPaise = 0;
  let upiManualPaise = 0;
  let otherPaise = 0;
  let totalSuccessfulCount = 0;

  for (const group of aggregate) {
    const taken = group._sum.amountPaise || 0;
    // Each method shows what was kept, so the methods always add up to net revenue
    const sum = taken - (group._sum.refundedPaise || 0);
    totalSalesPaise += taken;
    netSalesPaise += sum;
    if (group.status !== "REFUNDED") totalSuccessfulCount += group._count.id || 0;

    if (group.method === "RAZORPAY_ONLINE" || group.isGatewayConfirmed) {
      onlineGatewayPaise += sum;
    } else if (group.method === "CASH") {
      cashPaise += sum;
    } else if (group.method === "EXTERNAL_CARD" || group.method === "CARD") {
      cardTerminalPaise += sum;
    } else if (group.method === "UPI" || group.method === "MANUAL_UPI") {
      upiManualPaise += sum;
    } else {
      // Swiggy, Zomato and other payments that have no card of their own on the page
      otherPaise += sum;
    }
  }

  const totalRefundsPaise = refundsAggregate._sum.amountPaise || 0;
  const totalRefundsCount = typeof refundsAggregate._count === "number" ? refundsAggregate._count : 0;

    return NextResponse.json({
      metrics: showTakings ? {
        totalSalesPaise,
        netSalesPaise,
        onlineGatewayPaise,
        cashPaise,
        cardTerminalPaise,
        upiManualPaise,
        otherPaise,
        totalSuccessfulCount,
        totalRefundsPaise,
        totalRefundsCount,
      } : null,
      payments,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

