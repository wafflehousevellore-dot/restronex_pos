import { NextRequest, NextResponse } from "next/server";
import { initiatePhonePePayment } from "@/lib/phonepe";
import { onlinePaymentBlocker } from "@/lib/online-payment-guard";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { authErrorResponse, requireOutletAccess, requireStaffContext } from "@/lib/server-auth";
import { validateAndNormalizeWhatsAppPhone } from "@/lib/whatsapp-invoice";

export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { orderId, token } = body;
  if (!orderId) {
    return NextResponse.json({ error: "orderId is required" }, { status: 400 });
  }

  const trimmedToken = typeof token === "string" ? token.trim() : "";
  let rlsContext: RlsContextParams;
  let order: any;

  if (trimmedToken.length > 0) {
    rlsContext = {
      qrToken: trimmedToken,
      accessMode: "public_qr",
    };
    order = await withRlsTransaction(rlsContext, (tx) =>
      tx.order.findUnique({
        where: { id: orderId },
        include: { table: true },
      })
    );
    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }
    const validQrProof =
      Boolean(order.table?.qrToken) &&
      order.table.qrToken === trimmedToken &&
      order.table.qrOrderingEnabled !== false;
    if (!validQrProof) {
      return NextResponse.json({ error: "Invalid or disabled QR token" }, { status: 401 });
    }
    rlsContext = {
      tenantId: order.tenantId,
      outletId: order.outletId,
      qrToken: trimmedToken,
      accessMode: "public_qr",
    };
  } else {
    let staffCtx: Awaited<ReturnType<typeof requireStaffContext>>;
    try {
      staffCtx = await requireStaffContext({
        requireSubscription: true,
        tenantId: typeof body.tenantId === "string" && body.tenantId.trim() ? body.tenantId.trim() : undefined,
        permission: "pos.process_payment",
      });
    } catch (err) {
      return authErrorResponse(err);
    }

    rlsContext = {
      userId: staffCtx.user.id,
      clerkUserId: staffCtx.user.clerkUserId ?? null,
      tenantId: staffCtx.membership.tenantId,
      outletId: staffCtx.membership.outletId ?? null,
      accessMode: "tenant_member",
    };
    order = await withRlsTransaction(rlsContext, (tx) =>
      tx.order.findUnique({
        where: { id: orderId },
        include: { table: true },
      })
    );
    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }
    if (order.tenantId !== staffCtx.membership.tenantId) {
      return NextResponse.json({ error: "Forbidden: Cross-tenant order access denied" }, { status: 403 });
    }
    try {
      await requireOutletAccess(staffCtx.membership, order.outletId);
    } catch (err) {
      return authErrorResponse(err);
    }
    rlsContext = {
      ...rlsContext,
      outletId: order.outletId,
    };
  }

  if (order.isPaid) {
    return NextResponse.json({ error: "Order is already paid and settled", isPaid: true }, { status: 400 });
  }

  const blocked = await onlinePaymentBlocker(order);
  if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });

  // A guest who types a number while paying is asking for this bill on WhatsApp
  const billPhone = trimmedToken && typeof body.billPhone === "string" ? body.billPhone.trim() : "";
  if (billPhone) {
    if (!validateAndNormalizeWhatsAppPhone(billPhone).valid) {
      return NextResponse.json(
        { error: "Check the WhatsApp number, or leave it empty to pay without it." },
        { status: 400 }
      );
    }
    await withRlsTransaction(rlsContext, (tx) =>
      tx.order.updateMany({
        where: { id: order.id, tenantId: order.tenantId, isPaid: false },
        data: { customerPhone: billPhone, whatsappConsent: true },
      })
    );
  }

  const origin = req.nextUrl.origin;
  const qrToken = token || order.table?.qrToken || "table";

  const redirectUrl = `${origin}/order/table/${qrToken}?phonepe_check=1&orderId=${order.id}`;
  const callbackUrl = `${origin}/api/webhooks/phonepe`;

  try {
    // External PhonePe network call outside DB transaction
    const payment = await initiatePhonePePayment({
      tenantId: order.tenantId,
      orderId: order.id,
      orderNumber: order.orderNumber,
      amountPaise: order.totalPaise,
      customerPhone: billPhone || order.customerPhone,
      customerName: order.customerName,
      redirectUrl,
      callbackUrl,
    });

    // Record PaymentAttempt inside verified RLS transaction
    await withRlsTransaction(rlsContext, (tx) =>
      tx.paymentAttempt.create({
        data: {
          tenantId: order.tenantId,
          outletId: order.outletId,
          orderId: order.id,
          gatewayType: "PHONEPE",
          razorpayOrderId: payment.merchantTransactionId,
          amountPaise: order.totalPaise,
          currency: "INR",
          status: "INITIATED",
        },
      })
    );

    return NextResponse.json({
      ok: true,
      redirectUrl: payment.redirectUrl,
      merchantTransactionId: payment.merchantTransactionId,
      amountPaise: order.totalPaise,
      orderNumber: order.orderNumber,
    });
  } catch (err: any) {
    console.error("[PhonePe Initiate Error]:", err);
    return NextResponse.json(
      { error: err.message || "Failed to initiate payment on PhonePe gateway" },
      { status: 500 }
    );
  }
}

