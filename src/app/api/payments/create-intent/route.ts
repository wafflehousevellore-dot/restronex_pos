import { NextRequest, NextResponse } from "next/server";
import { resolveTenantGateway } from "@/lib/tenant-gateway";
import { onlinePaymentBlocker } from "@/lib/online-payment-guard";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { authErrorResponse, requireOutletAccess, requireStaffContext } from "@/lib/server-auth";

export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { orderId, qrToken } = body;
  if (!orderId) return NextResponse.json({ error: "orderId is required" }, { status: 400 });

  const trimmedQrToken = typeof qrToken === "string" ? qrToken.trim() : "";
  let rlsContext: RlsContextParams;
  let order: any;

  if (trimmedQrToken.length > 0) {
    rlsContext = {
      qrToken: trimmedQrToken,
      accessMode: "public_qr",
    };
    order = await withRlsTransaction(rlsContext, (tx) =>
      tx.order.findUnique({
        where: { id: orderId },
        include: {
          table: true,
          outlet: true,
          tenant: { select: { id: true, name: true, currency: true, status: true } },
        },
      })
    );
    if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });

    const validQrProof =
      Boolean(order.table?.qrToken) &&
      order.table.qrToken === trimmedQrToken &&
      order.table.qrOrderingEnabled !== false &&
      order.outlet?.status !== "SUSPENDED" &&
      order.tenant?.status !== "SUSPENDED";
    if (!validQrProof) {
      return NextResponse.json({ error: "Invalid or disabled QR token" }, { status: 401 });
    }
    rlsContext = {
      tenantId: order.tenantId,
      outletId: order.outletId,
      qrToken: trimmedQrToken,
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
        include: {
          table: true,
          outlet: true,
          tenant: { select: { id: true, name: true, currency: true } },
        },
      })
    );
    if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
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

  if (order.isPaid) return NextResponse.json({ error: "Order is already settled and paid", isPaid: true }, { status: 400 });

  const blocked = await onlinePaymentBlocker(order);
  if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });

  // Resolve tenant-specific payment gateway (reads encrypted config via scoped webhook_system mode)
  const gateway = await resolveTenantGateway(order.tenantId);

  // If the restaurant hasn't configured Razorpay merchant credentials
  if (gateway.mode === "OFFLINE_ONLY" || !gateway.client || !gateway.keyId) {
    return NextResponse.json({
      onlinePaymentAvailable: false,
      message: `${order.tenant.name} accepts Cash, External Card Terminal, or Direct Staff Payments. Online gateway is not enabled.`,
      acceptedMethods: {
        cash: gateway.cashEnabled,
        cardTerminal: gateway.cardTerminalEnabled,
        upiManual: gateway.upiManualEnabled,
      },
      order: {
        id: order.id,
        orderNumber: order.orderNumber,
        totalPaise: order.totalPaise,
        currency: order.tenant.currency || "INR",
      },
    });
  }

  // Create Razorpay Order specifically under the restaurant's own merchant account (outside DB transaction)
  const receipt = `ord_${order.orderNumber.replace(/[^a-zA-Z0-9]/g, "")}_${Date.now().toString(36)}`;
  try {
    const razorpayOrder = await gateway.client.orders.create({
      amount: order.totalPaise,
      currency: order.tenant.currency || "INR",
      receipt,
      notes: {
        tenantId: order.tenantId,
        outletId: order.outletId,
        orderId: order.id,
        orderNumber: order.orderNumber,
      },
    });

    // Create payment attempt audit record inside verified RLS transaction
    const attempt = await withRlsTransaction(rlsContext, (tx) =>
      tx.paymentAttempt.create({
        data: {
          tenantId: order.tenantId,
          outletId: order.outletId,
          orderId: order.id,
          gatewayType: gateway.mode === "ROUTE" ? "PLATFORM_ROUTE" : "DIRECT_RAZORPAY",
          razorpayOrderId: razorpayOrder.id,
          amountPaise: order.totalPaise,
          currency: order.tenant.currency || "INR",
          status: "INITIATED",
        },
      })
    );

    return NextResponse.json({
      onlinePaymentAvailable: true,
      attemptId: attempt.id,
      razorpayOrderId: razorpayOrder.id,
      amountPaise: order.totalPaise,
      currency: order.tenant.currency || "INR",
      keyId: gateway.keyId,
      merchantName: gateway.merchantName,
      order: {
        id: order.id,
        orderNumber: order.orderNumber,
        totalPaise: order.totalPaise,
      },
    });
  } catch (err: any) {
    console.error("Failed to create tenant Razorpay order:", err);
    return NextResponse.json(
      {
        error: `Could not initiate online payment: ${err.message || "Gateway communication error"}`,
        onlinePaymentAvailable: false,
      },
      { status: 500 }
    );
  }
}

