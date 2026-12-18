import { NextRequest, NextResponse } from "next/server";
import { checkPhonePeStatus } from "@/lib/phonepe";
import { appCache } from "@/lib/cache";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { generateAndPersistInvoicePdf } from "@/lib/invoice-storage";
import { queueAndSendWhatsAppInvoice } from "@/lib/whatsapp-invoice";
import { queueAndDispatchBillPrintJob } from "@/lib/thermal-printer";
import { authErrorResponse, requireOutletAccess, requireStaffContext } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const orderId = searchParams.get("orderId");
  const txnId = searchParams.get("txnId");
  const token = searchParams.get("token");

  if (!orderId) {
    return NextResponse.json({ error: "orderId is required" }, { status: 400 });
  }

  const trimmedToken = typeof token === "string" ? token.trim() : "";
  let rlsContext: RlsContextParams;
  let order: any;
  let matchedAttempt: any = null;
  let latestAttempt: any = null;

  if (trimmedToken.length > 0) {
    rlsContext = {
      qrToken: trimmedToken,
      accessMode: "public_qr",
    };
    const lookup = await withRlsTransaction(rlsContext, async (tx) => {
      const ord = await tx.order.findUnique({
        where: { id: orderId },
        include: { table: true, payments: true },
      });
      if (!ord) return { ord: null, matched: null, latest: null };
      const matched = txnId
        ? await tx.paymentAttempt.findFirst({
            where: {
              orderId: ord.id,
              tenantId: ord.tenantId,
              razorpayOrderId: txnId.trim(),
              gatewayType: "PHONEPE",
            },
          })
        : null;
      const latest = !txnId
        ? await tx.paymentAttempt.findFirst({
            where: { orderId: ord.id, tenantId: ord.tenantId, gatewayType: "PHONEPE" },
            orderBy: { createdAt: "desc" },
          })
        : null;
      return { ord, matched, latest };
    });
    order = lookup.ord;
    matchedAttempt = lookup.matched;
    latestAttempt = lookup.latest;

    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }
    const validQrProof =
      Boolean(order.table?.qrToken) && order.table.qrToken === trimmedToken;
    if (!validQrProof) {
      return NextResponse.json({ error: "Invalid QR token" }, { status: 401 });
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
        tenantId: searchParams.get("tenantId") || undefined,
        permission: "pos.view",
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
    const lookup = await withRlsTransaction(rlsContext, async (tx) => {
      const ord = await tx.order.findUnique({
        where: { id: orderId },
        include: { table: true, payments: true },
      });
      if (!ord) return { ord: null, matched: null, latest: null };
      const matched = txnId
        ? await tx.paymentAttempt.findFirst({
            where: {
              orderId: ord.id,
              tenantId: ord.tenantId,
              razorpayOrderId: txnId.trim(),
              gatewayType: "PHONEPE",
            },
          })
        : null;
      const latest = !txnId
        ? await tx.paymentAttempt.findFirst({
            where: { orderId: ord.id, tenantId: ord.tenantId, gatewayType: "PHONEPE" },
            orderBy: { createdAt: "desc" },
          })
        : null;
      return { ord, matched, latest };
    });
    order = lookup.ord;
    matchedAttempt = lookup.matched;
    latestAttempt = lookup.latest;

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

  // If already paid
  if (order.isPaid) {
    return NextResponse.json({
      ok: true,
      isPaid: true,
      status: "BILLED",
      orderNumber: order.orderNumber,
      totalPaise: order.totalPaise,
      message: "Order is already paid and confirmed.",
    });
  }

  // Resolve merchant transaction ID strictly via this order's PaymentAttempt record
  let merchantTxnId: string | null = null;
  if (txnId) {
    if (!matchedAttempt) {
      return NextResponse.json(
        { error: "Transaction ID does not belong to this order" },
        { status: 403 }
      );
    }
    merchantTxnId = matchedAttempt.razorpayOrderId;
  } else {
    merchantTxnId = latestAttempt?.razorpayOrderId || null;
  }

  if (!merchantTxnId) {
    return NextResponse.json({
      ok: false,
      isPaid: false,
      message: "No active PhonePe transaction found for this order.",
    });
  }

  // Query PhonePe Gateway Status (outside DB transaction)
  try {
    const statusResult = await checkPhonePeStatus({
      tenantId: order.tenantId,
      merchantTransactionId: merchantTxnId,
    });

    if (statusResult.isPaid) {
      if (!Number.isInteger(Number(statusResult.amountPaise)) || Number(statusResult.amountPaise) !== order.totalPaise) {
        return NextResponse.json(
          { ok: false, isPaid: false, error: "PhonePe payment amount mismatch" },
          { status: 400 }
        );
      }

      const now = new Date();
      const refId = statusResult.transactionId || merchantTxnId;

      // Atomically settle order, rejecting transaction-ID replay across any order
      const settled = await withRlsTransaction(rlsContext, async (tx) => {
        const claimed = await tx.order.updateMany({
          where: { id: order.id, isPaid: false },
          data: {
            isPaid: true,
            status: "BILLED",
            paidAt: now,
            billClosedAt: now,
          },
        });
        if (claimed.count === 0) return null;

        const dupPay = await tx.payment.findFirst({
          where: { reference: refId, status: "COMPLETED" },
        });
        if (dupPay) return null;

        await tx.payment.create({
          data: {
            orderId: order.id,
            tenantId: order.tenantId,
            outletId: order.outletId,
            method: "PHONEPE_UPI",
            amountPaise: statusResult.amountPaise,
            status: "COMPLETED",
            isGatewayConfirmed: true,
            reference: refId,
            upiVpa: statusResult.utr || null,
          },
        });

        if (order.tableId) {
          await tx.table.updateMany({
            where: { id: order.tableId, tenantId: order.tenantId },
            data: { orderTotalPaise: 0 },
          });
        }

        await tx.paymentAttempt.updateMany({
          where: { orderId: order.id, razorpayOrderId: merchantTxnId, gatewayType: "PHONEPE" },
          data: { status: "CAPTURED", verifiedAt: now },
        });

        return tx.order.findUniqueOrThrow({ where: { id: order.id } });
      });

      if (!settled) {
        return NextResponse.json({
          ok: true,
          isPaid: true,
          status: "BILLED",
          orderNumber: order.orderNumber,
          totalPaise: order.totalPaise,
          message: "Order is already paid and confirmed.",
        });
      }

      // Bust cache
      if (order.table?.qrToken) {
        appCache.del(`qr_table_${order.table.qrToken}`);
      }
      appCache.delPrefix(`report_${order.tenantId}`);

      // Dispatch non-blocking workflows
      const origin = req.nextUrl.origin;
      generateAndPersistInvoicePdf(settled.id, origin, {
        rlsContext: { tenantId: settled.tenantId, outletId: settled.outletId, accessMode: "cron_system" },
      }).catch((e) =>
        console.error("[PhonePe Status] PDF error:", e)
      );
      if (settled.customerPhone) {
        queueAndSendWhatsAppInvoice(settled.id, { baseUrl: origin }).catch((e) =>
          console.error("[PhonePe Status] WhatsApp invoice dispatch error:", e)
        );
      }
      queueAndDispatchBillPrintJob(settled.id, { baseUrl: origin }).catch((e) =>
        console.error("[PhonePe Status] Thermal print dispatch error:", e)
      );

      return NextResponse.json({
        ok: true,
        isPaid: true,
        status: "BILLED",
        orderNumber: settled.orderNumber,
        totalPaise: settled.totalPaise,
        transactionId: statusResult.transactionId,
        utr: statusResult.utr,
        message: "Payment successfully verified and order confirmed!",
      });
    }

    return NextResponse.json({
      ok: true,
      isPaid: false,
      isPending: statusResult.isPending,
      code: statusResult.code,
      message: statusResult.message || "Payment is pending or not completed.",
    });
  } catch (err: any) {
    console.error("[PhonePe Status Check Error]:", err);
    return NextResponse.json(
      { error: err.message || "Failed to verify PhonePe status" },
      { status: 500 }
    );
  }
}

