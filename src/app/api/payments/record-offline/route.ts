import { NextRequest, NextResponse } from "next/server";
import { appCache } from "@/lib/cache";
import { withRlsTransaction } from "@/lib/rls-context";
import { authErrorResponse, requireOutletAccess, requireStaffContext } from "@/lib/server-auth";

export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { orderId, method = "CASH", amountPaise, reference, notes } = body;
  if (!orderId) return NextResponse.json({ error: "orderId is required" }, { status: 400 });

  let userId: string;
  let clerkUserId: string | null = null;
  let membership: Awaited<ReturnType<typeof requireStaffContext>>["membership"];
  try {
    const staffCtx = await requireStaffContext({
      tenantId: typeof body.tenantId === "string" && body.tenantId.trim() ? body.tenantId.trim() : undefined,
      permission: "pos.process_payment",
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

  const order = await withRlsTransaction(rlsCtx, (tx) =>
    tx.order.findUnique({
      where: { id: orderId },
      include: { payments: true },
    })
  );

  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
  if (order.tenantId !== tenantId) {
    return NextResponse.json({ error: "Forbidden: Cross-tenant order access denied" }, { status: 403 });
  }

  try {
    await requireOutletAccess(membership, order.outletId);
  } catch (err) {
    return authErrorResponse(err);
  }

  const validMethods = ["CASH", "EXTERNAL_CARD", "MANUAL_UPI"];
  const selectedMethod = validMethods.includes(method) ? method : "CASH";

  const paymentAmount = Number(amountPaise) || order.totalPaise;
  if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
    return NextResponse.json({ error: "Invalid payment amount" }, { status: 400 });
  }
  const now = new Date();

  const alreadyPaid = order.payments
    .filter((p) => p.status === "COMPLETED")
    .reduce((sum, p) => sum + p.amountPaise, 0);

  const newTotalPaid = alreadyPaid + paymentAmount;
  const isFullyPaid = newTotalPaid >= order.totalPaise;

  const result = await withRlsTransaction(
    { ...rlsCtx, outletId: order.outletId },
    async (tx) => {
      // 1. Create Payment record with explicit flag isGatewayConfirmed: false
      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          tenantId,
          outletId: order.outletId,
          method: selectedMethod,
          amountPaise: paymentAmount,
          status: "COMPLETED",
          isGatewayConfirmed: false, // Clearly distinguished from online gateway verified
          reference: reference || (selectedMethod === "CASH" ? "Cash at Counter" : notes || "POS Terminal"),
        },
      });

      // 2. Update Order
      const updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          isPaid: isFullyPaid,
          status: isFullyPaid ? "BILLED" : order.status,
          paidAt: isFullyPaid ? now : order.paidAt,
          billClosedAt: isFullyPaid ? now : order.billClosedAt,
        },
      });

      // 3. Audit log
      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: `OFFLINE_PAYMENT_RECORDED_${selectedMethod}`,
          entity: "Payment",
          entityId: payment.id,
          metadataJson: JSON.stringify({
            orderId: order.id,
            orderNumber: order.orderNumber,
            amountPaise: paymentAmount,
            method: selectedMethod,
            isFullyPaid,
            reference,
          }),
        },
      });

      return { payment, order: updatedOrder };
    }
  );

  appCache.delPrefix(`report_${result.order.tenantId}`);

  return NextResponse.json({
    ok: true,
    isPaid: result.order.isPaid,
    paymentId: result.payment.id,
    orderId: result.order.id,
    amountRecorded: result.payment.amountPaise,
    method: result.payment.method,
    isGatewayConfirmed: false,
  });
}

