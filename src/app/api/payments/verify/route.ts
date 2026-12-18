import { NextRequest, NextResponse } from "next/server";
import { resolveTenantGateway } from "@/lib/tenant-gateway";
import { verifyOrderPaymentViaRazorpayApi, verifyPaymentSignature } from "@/lib/razorpay";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  authErrorResponse,
  getAuthenticatedUser,
  requireOutletAccess,
  requireStaffContext,
} from "@/lib/server-auth";
import { appCache } from "@/lib/cache";
import { generateAndPersistInvoicePdf } from "@/lib/invoice-storage";
import { queueAndSendWhatsAppInvoice } from "@/lib/whatsapp-invoice";
import { queueAndDispatchBillPrintJob } from "@/lib/thermal-printer";

export async function POST(req: NextRequest) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const {
    orderId,
    attemptId,
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
  } = body || {};

  if (
    typeof orderId !== "string" ||
    typeof razorpay_order_id !== "string" ||
    typeof razorpay_payment_id !== "string" ||
    typeof razorpay_signature !== "string" ||
    !orderId.trim() ||
    !razorpay_order_id.trim() ||
    !razorpay_payment_id.trim() ||
    !razorpay_signature.trim()
  ) {
    return NextResponse.json(
      { error: "Missing required payment parameters (orderId, razorpay_order_id, razorpay_payment_id, razorpay_signature)" },
      { status: 400 }
    );
  }

  if (!/^[a-f0-9]{64}$/i.test(razorpay_signature.trim())) {
    return NextResponse.json(
      { error: "Malformed Razorpay signature format", isPaid: false },
      { status: 400 }
    );
  }

  let membership: Awaited<ReturnType<typeof requireStaffContext>>["membership"];
  try {
    const staffCtx = await requireStaffContext({
      tenantId: typeof body.tenantId === "string" && body.tenantId.trim() ? body.tenantId.trim() : undefined,
      permission: "pos.process_payment",
    });
    membership = staffCtx.membership;
  } catch (authErr) {
    return authErrorResponse(authErr);
  }

  const rlsCtx = {
    userId: user.id,
    clerkUserId: user.clerkUserId ?? null,
    tenantId: membership.tenantId,
    outletId: membership.outletId ?? null,
    accessMode: "tenant_member" as const,
  };

  const preflight = await withRlsTransaction(rlsCtx, async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        table: true,
        tenant: { select: { id: true, currency: true, status: true } },
      },
    });
    if (!order) return { order: null, attempt: null, existingPayment: null };

    const attempt = await tx.paymentAttempt.findFirst({
      where: {
        ...(attemptId ? { id: String(attemptId) } : {}),
        orderId: order.id,
        tenantId: order.tenantId,
        outletId: order.outletId,
        razorpayOrderId: razorpay_order_id,
        gatewayType: { in: ["DIRECT_RAZORPAY", "PLATFORM_ROUTE"] },
      },
    });

    const existingPayment = await tx.payment.findFirst({
      where: { razorpayPaymentId: razorpay_payment_id },
    });

    return { order, attempt, existingPayment };
  });

  const { order, attempt, existingPayment } = preflight;
  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
  if (order.tenantId !== membership.tenantId) {
    return NextResponse.json({ error: "Forbidden: Cross-tenant order access denied" }, { status: 403 });
  }

  try {
    await requireOutletAccess(membership, order.outletId);
  } catch (authErr) {
    return authErrorResponse(authErr);
  }

  const orderRlsCtx = {
    ...rlsCtx,
    outletId: order.outletId,
  };

  if (!attempt || attempt.amountPaise !== order.totalPaise) {
    return NextResponse.json(
      { error: "No matching payment attempt found for this order and Razorpay order ID" },
      { status: 400 }
    );
  }

  // Reject duplicate or replayed payment verification requests
  if (existingPayment && existingPayment.status === "COMPLETED") {
    return NextResponse.json(
      {
        ok: false,
        deduped: true,
        error: "Duplicate or replayed payment verification rejected",
        orderId: order.id,
      },
      { status: 409 }
    );
  }
  if (order.isPaid) {
    return NextResponse.json(
      {
        ok: false,
        deduped: true,
        error: "Order is already paid and settled",
        orderId: order.id,
      },
      { status: 409 }
    );
  }

  // Resolve restaurant merchant credentials (outside DB settlement tx)
  const gateway = await resolveTenantGateway(order.tenantId, { rlsContext: orderRlsCtx });
  if (!gateway.keyId || !gateway.keySecret) {
    return NextResponse.json(
      { error: "Tenant payment gateway credentials are not configured or cannot be decrypted" },
      { status: 500 }
    );
  }

  // Verify HMAC-SHA256 signature (no mock_verified bypass permitted)
  const signaturesMatch = verifyPaymentSignature({
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
    keySecret: gateway.keySecret,
  });

  if (!signaturesMatch) {
    await withRlsTransaction(orderRlsCtx, (tx) =>
      tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "FAILED",
          errorCode: "SIGNATURE_MISMATCH",
          errorMessage: "Cryptographic signature mismatch on backend verification",
        },
      })
    );

    return NextResponse.json(
      {
        error: "Payment verification failed: Invalid Razorpay cryptographic signature. Order remains unpaid.",
        isPaid: false,
      },
      { status: 400 }
    );
  }

  // Verify live captured amount & currency directly with Razorpay API (outside DB tx)
  const expectedCurrency = (order.tenant?.currency || "INR").toUpperCase();
  const gatewayVerify = await verifyOrderPaymentViaRazorpayApi({
    keyId: gateway.keyId,
    keySecret: gateway.keySecret,
    razorpayOrderId: razorpay_order_id,
    razorpayPaymentId: razorpay_payment_id,
    expectedAmountPaise: order.totalPaise,
    expectedCurrency,
  });

  if (!gatewayVerify.ok) {
    await withRlsTransaction(orderRlsCtx, (tx) =>
      tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "FAILED",
          errorCode: "GATEWAY_VERIFICATION_FAILED",
          errorMessage: gatewayVerify.error,
        },
      })
    );
    return NextResponse.json(
      { error: gatewayVerify.error, isPaid: false },
      { status: gatewayVerify.status }
    );
  }

  const now = new Date();

  // Atomic settlement transaction under tenant_member RLS context
  const result = await withRlsTransaction(orderRlsCtx, async (tx) => {
    const claimed = await tx.order.updateMany({
      where: { id: order.id, tenantId: order.tenantId, isPaid: false },
      data: {
        isPaid: true,
        status: "BILLED",
        paidAt: now,
        billClosedAt: now,
      },
    });
    if (claimed.count === 0) {
      return null;
    }

    const replayInTx = await tx.payment.findFirst({
      where: { razorpayPaymentId: razorpay_payment_id },
    });
    if (replayInTx) {
      return null;
    }

    await tx.paymentAttempt.update({
      where: { id: attempt.id },
      data: {
        status: "CAPTURED",
        razorpayPaymentId: razorpay_payment_id,
        verifiedAt: now,
      },
    });

    const payment = await tx.payment.create({
      data: {
        orderId: order.id,
        tenantId: order.tenantId,
        outletId: order.outletId,
        method: "RAZORPAY_ONLINE",
        amountPaise: gatewayVerify.payment.amountPaise,
        status: "COMPLETED",
        isGatewayConfirmed: true,
        razorpayPaymentId: razorpay_payment_id,
        reference: razorpay_payment_id,
      },
    });

    const updatedOrder = await tx.order.findUniqueOrThrow({ where: { id: order.id } });

    if (order.tableId) {
      await tx.table.updateMany({
        where: { id: order.tableId, tenantId: order.tenantId },
        data: { orderTotalPaise: 0 },
      });
    }

    return { payment, order: updatedOrder };
  });

  if (!result) {
    return NextResponse.json(
      { ok: false, deduped: true, error: "Order already settled or duplicate payment replay", orderId: order.id },
      { status: 409 }
    );
  }

  if (order.table?.qrToken) {
    appCache.del(`qr_table_${order.table.qrToken}`);
  }
  appCache.delPrefix(`report_${result.order.tenantId}`);

  // Automated post-payment workflows (Invoice PDF, WhatsApp, Thermal Receipt Print)
  const origin = req.nextUrl.origin;
  const postRlsCtx = { ...rlsCtx, outletId: result.order.outletId };
  generateAndPersistInvoicePdf(result.order.id, origin, { rlsContext: postRlsCtx }).catch((e) =>
    console.error("[Razorpay Verify] PDF error:", e)
  );
  if (result.order.customerPhone) {
    queueAndSendWhatsAppInvoice(result.order.id, { baseUrl: origin, rlsContext: postRlsCtx }).catch((e) =>
      console.error("[Razorpay Verify] WhatsApp error:", e)
    );
  }
  queueAndDispatchBillPrintJob(result.order.id, { baseUrl: origin, rlsContext: postRlsCtx }).catch((e) =>
    console.error("[Razorpay Verify] Thermal print error:", e)
  );

  return NextResponse.json({
    ok: true,
    isPaid: true,
    orderId: result.order.id,
    orderNumber: result.order.orderNumber,
    paymentId: result.payment.id,
    amountPaise: result.payment.amountPaise,
    settledAt: now.toISOString(),
  });
}
