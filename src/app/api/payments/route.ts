import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { authErrorResponse, getTenantOutletScope, requireStaffContext } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "pos.view",
    });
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
          by: ["method", "isGatewayConfirmed"],
          where: { tenantId, status: "COMPLETED", ...outletScope },
          _sum: { amountPaise: true },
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
  let onlineGatewayPaise = 0;
  let cashPaise = 0;
  let cardTerminalPaise = 0;
  let upiManualPaise = 0;
  let totalSuccessfulCount = 0;

  for (const group of aggregate) {
    const sum = group._sum.amountPaise || 0;
    const count = group._count.id || 0;
    totalSalesPaise += sum;
    totalSuccessfulCount += count;

    if (group.method === "RAZORPAY_ONLINE" || group.isGatewayConfirmed) {
      onlineGatewayPaise += sum;
    } else if (group.method === "CASH") {
      cashPaise += sum;
    } else if (group.method === "EXTERNAL_CARD" || group.method === "CARD") {
      cardTerminalPaise += sum;
    } else if (group.method === "UPI" || group.method === "MANUAL_UPI") {
      upiManualPaise += sum;
    }
  }

  const totalRefundsPaise = refundsAggregate._sum.amountPaise || 0;
  const totalRefundsCount = typeof refundsAggregate._count === "number" ? refundsAggregate._count : 0;

    return NextResponse.json({
      metrics: {
        totalSalesPaise,
        netSalesPaise: Math.max(0, totalSalesPaise - totalRefundsPaise),
        onlineGatewayPaise,
        cashPaise,
        cardTerminalPaise,
        upiManualPaise,
        totalSuccessfulCount,
        totalRefundsPaise,
        totalRefundsCount,
      },
      payments,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

