import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  getPlatformAdminRlsContext,
  logPlatformAdminAction,
  requirePlatformPermissionApi,
} from "@/lib/platform-auth";

export async function GET(req: NextRequest) {
  const guard = await requirePlatformPermissionApi("platform.payments.view");
  if (!guard.ok) return guard.response;

  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const tenantId = url.searchParams.get("tenantId");

  const { payments, totals, completedTotals, failedCount } = await withRlsTransaction(
    getPlatformAdminRlsContext(guard.auth.user),
    async (tx) => {
      const payments = await tx.subscriptionPayment.findMany({
        where: {
          ...(status && status !== "ALL" ? { status } : {}),
          ...(tenantId ? { tenantId } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: 100,
        include: {
          subscription: {
            include: {
              tenant: { select: { id: true, name: true, email: true, slug: true } },
              plan: { select: { id: true, name: true, slug: true } },
            },
          },
        },
      });

      const totals = await tx.subscriptionPayment.aggregate({
        _sum: { amountPaise: true },
        _count: true,
      });

      const completedTotals = await tx.subscriptionPayment.aggregate({
        where: { status: "COMPLETED" },
        _sum: { amountPaise: true },
        _count: true,
      });

      const failedCount = await tx.subscriptionPayment.count({
        where: { status: "FAILED" },
      });

      return { payments, totals, completedTotals, failedCount };
    }
  );

  return NextResponse.json({
    payments,
    summary: {
      totalCount: totals._count || 0,
      totalPaise: totals._sum.amountPaise || 0,
      completedCount: completedTotals._count || 0,
      completedPaise: completedTotals._sum.amountPaise || 0,
      failedCount,
    },
  });
}

export async function POST(req: NextRequest) {
  const guard = await requirePlatformPermissionApi("platform.refunds.manage");
  if (!guard.ok) return guard.response;

  try {
    const body = await req.json();
    const { action, paymentId, refundAmountPaise, reason } = body as {
      action: "PROCESS_REFUND";
      paymentId: string;
      refundAmountPaise?: number;
      reason: string;
    };

    if (action !== "PROCESS_REFUND" || !paymentId) {
      return NextResponse.json({ error: "Invalid refund action or paymentId" }, { status: 400 });
    }

    const result = await withRlsTransaction(
      getPlatformAdminRlsContext(guard.auth.user),
      async (tx) => {
        const payment = await tx.subscriptionPayment.findUnique({
          where: { id: paymentId },
          include: { subscription: { include: { tenant: true } } },
        });

        if (!payment) {
          return { error: "Subscription payment record not found", status: 404 as const };
        }

        if (payment.status !== "COMPLETED") {
          return {
            error: `Cannot refund payment with status '${payment.status}'`,
            status: 400 as const,
          };
        }

        const refundAmount = refundAmountPaise || payment.amountPaise;

        const conditionalUpdate = await tx.subscriptionPayment.updateMany({
          where: { id: paymentId, status: "COMPLETED" },
          data: {
            status: "REFUNDED",
            failureReason: `Refunded by platform admin: ${reason || "Support concession"}`,
          },
        });
        if (conditionalUpdate.count === 0) {
          return {
            error: "Payment was already refunded or modified concurrently.",
            status: 409 as const,
          };
        }

        const updated = await tx.subscriptionPayment.findUnique({ where: { id: paymentId } });

        await logPlatformAdminAction({
          userId: guard.auth.user.id,
          tenantId: payment.tenantId,
          action: "PLATFORM_SUBSCRIPTION_REFUNDED",
          entity: "SubscriptionPayment",
          entityId: payment.id,
          metadata: {
            paymentId: payment.id,
            amountPaise: refundAmount,
            originalAmountPaise: payment.amountPaise,
            tenantName: payment.subscription?.tenant?.name,
            reason: reason || "Platform admin refund",
          },
          tx,
        });

        return { ok: true as const, payment: updated };
      }
    );

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ ok: true, payment: result.payment });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Failed to process refund" }, { status: 500 });
  }
}
