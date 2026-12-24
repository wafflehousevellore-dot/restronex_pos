import { NextRequest, NextResponse } from "next/server";
import { resolveTenantGateway } from "@/lib/tenant-gateway";
import { appCache } from "@/lib/cache";
import { reverseCustomerSale } from "@/lib/sale-reversal";
import { withRlsTransaction } from "@/lib/rls-context";
import { authErrorResponse, requireOutletAccess, requireStaffContext } from "@/lib/server-auth";

export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { paymentId, amountPaise, reason = "Customer requested refund" } = body;
  if (!paymentId) return NextResponse.json({ error: "paymentId is required" }, { status: 400 });

  let userId: string;
  let clerkUserId: string | null = null;
  let membership: Awaited<ReturnType<typeof requireStaffContext>>["membership"];
  try {
    const staffCtx = await requireStaffContext({
      tenantId: typeof body.tenantId === "string" && body.tenantId.trim() ? body.tenantId.trim() : undefined,
      permission: "pos.refund",
    });
    userId = staffCtx.user.id;
    clerkUserId = staffCtx.user.clerkUserId ?? null;
    membership = staffCtx.membership;
  } catch (err) {
    return authErrorResponse(err);
  }

  const tenantId = membership.tenantId;
  const rlsCtx = {
    userId,
    clerkUserId,
    tenantId,
    outletId: membership.outletId ?? null,
    accessMode: "tenant_member" as const,
  };

  const payment = await withRlsTransaction(rlsCtx, (tx) =>
    tx.payment.findUnique({
      where: { id: paymentId },
      include: { order: true },
    })
  );

  if (!payment) return NextResponse.json({ error: "Payment record not found" }, { status: 404 });
  if (payment.order.tenantId !== tenantId) {
    return NextResponse.json({ error: "Forbidden: Cross-tenant payment access denied" }, { status: 403 });
  }

  try {
    await requireOutletAccess(membership, payment.order.outletId);
  } catch (err) {
    return authErrorResponse(err);
  }

  const availableRefundable = payment.amountPaise - payment.refundedPaise;
  const refundAmount = amountPaise == null ? availableRefundable : Number(amountPaise);

  if (!["COMPLETED", "PARTIALLY_REFUNDED"].includes(payment.status)) {
    return NextResponse.json({ error: "This payment cannot be refunded" }, { status: 409 });
  }

  if (!Number.isSafeInteger(refundAmount) || refundAmount <= 0) {
    return NextResponse.json({ error: "Invalid refund amount" }, { status: 400 });
  }

  if (refundAmount > availableRefundable) {
    return NextResponse.json(
      {
        error: `Refund amount (₹${(refundAmount / 100).toFixed(2)}) exceeds maximum refundable amount (₹${(availableRefundable / 100).toFixed(2)})`,
      },
      { status: 400 }
    );
  }

  const outletRlsCtx = { ...rlsCtx, outletId: payment.order.outletId };
  let razorpayRefundId: string | null = null;
  let pendingRefundId: string | null = null;

  // Persist a durable PENDING PaymentRefund before initiating external gateway refund
  const reservation = await withRlsTransaction(outletRlsCtx, async (tx) => {
    // One refund at a time per payment, so two requests cannot both spend the same balance
    await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`;
    const freshPayment = await tx.payment.findUnique({ where: { id: payment.id } });
    if (!freshPayment) return { error: "Payment record not found", status: 404 as const };

    const activePending = await tx.paymentRefund.findMany({
      where: { paymentId: payment.id, status: "PENDING" },
      select: { amountPaise: true },
    });
    const pendingSum = activePending.reduce((s, r) => s + r.amountPaise, 0);
    const remaining = freshPayment.amountPaise - freshPayment.refundedPaise - pendingSum;
    if (refundAmount > remaining) {
      return {
        error: `Refund amount (₹${(refundAmount / 100).toFixed(2)}) exceeds available refundable balance (₹${(Math.max(0, remaining) / 100).toFixed(2)})`,
        status: 400 as const,
      };
    }

    const pendingRef = await tx.paymentRefund.create({
      data: {
        tenantId,
        paymentId: payment.id,
        orderId: payment.orderId,
        amountPaise: refundAmount,
        reason,
        status: "PENDING",
        createdById: userId,
      },
    });
    return { error: null, status: 200 as const, pendingRef };
  });

  if (reservation.error || !reservation.pendingRef) {
    return NextResponse.json({ error: reservation.error }, { status: reservation.status });
  }
  pendingRefundId = reservation.pendingRef.id;

  // If online gateway payment, initiate refund through tenant's Razorpay account (outside DB tx)
  if (payment.isGatewayConfirmed && payment.razorpayPaymentId) {
    const gateway = await resolveTenantGateway(tenantId, { rlsContext: outletRlsCtx });
    if (!gateway.client) {
      await withRlsTransaction(outletRlsCtx, (tx) =>
        tx.paymentRefund.update({
          where: { id: pendingRefundId! },
          data: { status: "FAILED" },
        })
      ).catch(() => {});
      return NextResponse.json(
        { error: "Tenant Razorpay gateway is not configured to process automated online refunds" },
        { status: 500 }
      );
    }

    try {
      const rzRefund = await gateway.client.payments.refund(payment.razorpayPaymentId, {
        amount: refundAmount,
        notes: {
          reason,
          orderId: payment.orderId,
          orderNumber: payment.order.orderNumber,
          tenantId,
          pendingRefundId,
        },
      });
      razorpayRefundId = rzRefund.id;
    } catch (err: any) {
      console.error("Razorpay refund API call failed:", err);
      await withRlsTransaction(outletRlsCtx, (tx) =>
        tx.paymentRefund.update({
          where: { id: pendingRefundId! },
          data: { status: "FAILED" },
        })
      ).catch(() => {});
      return NextResponse.json(
        { error: `Razorpay online refund failed: ${err.message || "Gateway error"}` },
        { status: 500 }
      );
    }
  }

  const now = new Date();

  const refundRecord = await withRlsTransaction(
    outletRlsCtx,
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${payment.id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${payment.orderId} FOR UPDATE`;

      // 1. Finalize durable PaymentRefund record as PROCESSED
      const ref = await tx.paymentRefund.update({
        where: { id: pendingRefundId! },
        data: {
          status: "PROCESSED",
          razorpayRefundId,
        },
      });

      const processedRefunds = await tx.paymentRefund.findMany({
        where: { paymentId: payment.id, status: "PROCESSED" },
        select: { amountPaise: true },
      });
      const updatedTotalRefunded = processedRefunds.reduce((s, r) => s + r.amountPaise, 0);
      const isFullRefund = updatedTotalRefunded >= payment.amountPaise;

      // 2. Update Payment status & refunded total
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          refundedPaise: updatedTotalRefunded,
          status: isFullRefund ? "REFUNDED" : "PARTIALLY_REFUNDED",
        },
      });

      // 3. Cancel the order only when nothing paid on it is left (a bill can be split across payments)
      const stillPaid = await tx.payment.count({
        where: { orderId: payment.orderId, status: { in: ["COMPLETED", "PARTIALLY_REFUNDED"] } },
      });
      if (isFullRefund && stillPaid === 0) {
        await tx.order.update({
          where: { id: payment.orderId },
          data: {
            status: "CANCELLED",
          },
        });
        // Otherwise the kitchen could finish this ticket and turn the refunded order back into a sale
        await tx.kitchenTicket.updateMany({
          where: { orderId: payment.orderId, tenantId, status: { not: "COMPLETED" } },
          data: { status: "CANCELLED" },
        });
        // Stock is deliberately NOT restored on refund: a refund returns money, not goods. If the
        // food/ingredients are physically returned or restockable, record it explicitly
        // (inventory CUSTOMER_RETURN). Cancelling an order before preparation restores stock instead.
      }

      await reverseCustomerSale(tx, payment.order, refundAmount, isFullRefund && stillPaid === 0);

      // 4. Audit Log
      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "PAYMENT_REFUND_PROCESSED",
          entity: "PaymentRefund",
          entityId: ref.id,
          metadataJson: JSON.stringify({
            paymentId: payment.id,
            orderId: payment.orderId,
            refundAmountPaise: refundAmount,
            isFullRefund,
            razorpayRefundId,
          }),
        },
      });

      return ref;
    }
  );

  appCache.delPrefix(`report_${tenantId}`);

  return NextResponse.json({
    ok: true,
    refundId: refundRecord.id,
    amountRefundedPaise: refundAmount,
    razorpayRefundId,
    status: "PROCESSED",
    processedAt: now.toISOString(),
  });
}

