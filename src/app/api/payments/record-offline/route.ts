import { resolveInvoiceTaxBreakdown } from "@/lib/money";
import { NextRequest, NextResponse } from "next/server";
import { runAfterResponse } from "@/lib/after-response";
import { appCache } from "@/lib/cache";
import { withRlsTransaction } from "@/lib/rls-context";
import { deductQrOrderStockOnce, ensureInvoiceRecord, releaseTableAfterPayment } from "@/lib/order-settlement";
import { generateAndPersistInvoicePdf } from "@/lib/invoice-storage";
import { queueAndSendWhatsAppInvoice } from "@/lib/whatsapp-invoice";
import { queueAndDispatchBillPrintJob } from "@/lib/thermal-printer";
import { authErrorResponse, requireOutletAccess, requireStaffContext } from "@/lib/server-auth";

const OFFLINE_METHODS = ["CASH", "CARD", "UPI", "EXTERNAL_CARD", "MANUAL_UPI"];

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
      requireSubscription: true,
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

  // Either one payment (amount defaults to the balance) or a split that covers the whole balance
  const isSplit = Array.isArray(body.payments);
  const requested: Array<{ method: string; amountPaise: number | null }> = (
    isSplit ? body.payments : [{ method, amountPaise }]
  ).map((p: any) => ({ method: String(p?.method), amountPaise: p?.amountPaise == null ? null : Number(p.amountPaise) }));
  if (requested.length === 0 || requested.some((p) => !OFFLINE_METHODS.includes(p.method))) {
    return NextResponse.json({ error: "Unsupported payment method" }, { status: 400 });
  }
  const badAmount = (a: number | null) => (a === null ? isSplit : !Number.isSafeInteger(a) || a <= 0);
  if (requested.some((p) => badAmount(p.amountPaise))) {
    return NextResponse.json({ error: "Invalid payment amount" }, { status: 400 });
  }
  const now = new Date();

  const txResult = await withRlsTransaction(
    { ...rlsCtx, outletId: order.outletId },
    async (tx) => {
      // Serialize concurrent offline payment attempts on the same order
      await tx.$queryRawUnsafe(`SELECT id FROM "Order" WHERE id = $1 FOR UPDATE`, order.id);

      const freshOrder = await tx.order.findUnique({
        where: { id: order.id },
        include: { payments: true },
      });
      if (!freshOrder) {
        return { error: "Order not found", status: 404 as const };
      }

      const alreadyPaid = freshOrder.payments
        .filter((p) => p.status === "COMPLETED" || p.status === "PARTIALLY_REFUNDED")
        .reduce((sum, p) => sum + p.amountPaise - (p.refundedPaise ?? 0), 0);

      if (freshOrder.isPaid || alreadyPaid >= freshOrder.totalPaise) {
        return {
          error: "Order is already fully paid",
          code: "ORDER_ALREADY_PAID",
          status: 409 as const,
        };
      }

      if (freshOrder.status === "CANCELLED") {
        return { error: "Order is cancelled", code: "ORDER_CANCELLED", status: 409 as const };
      }

      const balance = freshOrder.totalPaise - alreadyPaid;
      const parts = requested.map((p) => ({ method: p.method, amountPaise: p.amountPaise ?? balance }));
      const paymentAmount = parts.reduce((sum, p) => sum + p.amountPaise, 0);
      if (paymentAmount > balance) {
        return {
          error: `Payment is more than the balance due (₹${(balance / 100).toFixed(2)})`,
          code: "PAYMENT_EXCEEDS_BALANCE",
          status: 400 as const,
        };
      }

      const newTotalPaid = alreadyPaid + paymentAmount;
      const isFullyPaid = newTotalPaid >= freshOrder.totalPaise;

      // 1. Create Payment record with explicit flag isGatewayConfirmed: false
      const payments = await tx.payment.createManyAndReturn({
        data: parts.map((p) => ({
          orderId: freshOrder.id,
          tenantId,
          outletId: freshOrder.outletId,
          method: p.method,
          amountPaise: p.amountPaise,
          status: "COMPLETED",
          isGatewayConfirmed: false, // Clearly distinguished from online gateway verified
          reference: reference || (p.method === "CASH" ? "Cash at Counter" : notes || "POS Terminal"),
        })),
      });
      const payment = payments[0];
      const methodLabel = parts.length > 1 ? "SPLIT" : parts[0].method;

      // 2. Update Order
      const updatedOrder = await tx.order.update({
        where: { id: freshOrder.id },
        data: {
          isPaid: isFullyPaid,
          status: isFullyPaid ? "BILLED" : freshOrder.status,
          paidAt: isFullyPaid ? now : freshOrder.paidAt,
          billClosedAt: isFullyPaid ? now : freshOrder.billClosedAt,
        },
      });

      let invoice: Awaited<ReturnType<typeof ensureInvoiceRecord>> | null = null;
      if (isFullyPaid) {
        invoice = await ensureInvoiceRecord(tx, updatedOrder);
        await deductQrOrderStockOnce(tx, { orderId: freshOrder.id, tenantId, userId });
        if (freshOrder.tableId) {
          await releaseTableAfterPayment(tx, {
            tableId: freshOrder.tableId,
            tenantId,
            outletId: freshOrder.outletId,
            paidOrderId: freshOrder.id,
          });
        }
      }

      const taxConfigs = await tx.taxConfig.findMany({
        where: { tenantId, isActive: true },
        select: { name: true, rateBps: true, isActive: true },
      });

      // 3. Audit log
      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: `OFFLINE_PAYMENT_RECORDED_${methodLabel}`,
          entity: "Payment",
          entityId: payment.id,
          metadataJson: JSON.stringify({
            orderId: freshOrder.id,
            orderNumber: freshOrder.orderNumber,
            amountPaise: paymentAmount,
            method: methodLabel,
            isFullyPaid,
            reference,
          }),
        },
      });

      return { status: 200 as const, payment, amountRecorded: paymentAmount, methodLabel, order: updatedOrder, isFullyPaid, invoice, taxConfigs };
    }
  );

  if ("error" in txResult) {
    return NextResponse.json(
      { error: txResult.error, ...(txResult.code ? { code: txResult.code } : {}) },
      { status: txResult.status }
    );
  }
  const result = txResult;

  appCache.delPrefix(`report_${result.order.tenantId}`);
  appCache.delPrefix(`tables_${result.order.tenantId}`);
  appCache.delPrefix("table_");

  // The payment is saved. A failed PDF, message or print must not report it as failed.
  let printJob: unknown = null;
  if (result.isFullyPaid) {
    const origin = req.nextUrl.origin;
    const postCtx = { ...rlsCtx, outletId: result.order.outletId };
    // The reply says nothing about the message or the PDF (the invoice link builds it on demand until
    // it is stored), so the till does not wait for them
    await runAfterResponse("invoice message and PDF", async () => {
      if (result.order.customerPhone) {
        await queueAndSendWhatsAppInvoice(result.order.id, { baseUrl: origin, rlsContext: postCtx });
      }
      // Always made again: a PDF stored earlier may still say UNPAID
      await generateAndPersistInvoicePdf(result.order.id, origin, { rlsContext: postCtx });
    });
    printJob = await queueAndDispatchBillPrintJob(result.order.id, { baseUrl: origin, rlsContext: postCtx }).catch(
      () => null
    );
  }

  return NextResponse.json({
    ok: true,
    isPaid: result.order.isPaid,
    paymentId: result.payment.id,
    orderId: result.order.id,
    orderNumber: result.order.orderNumber,
    invoiceNumber: result.invoice?.invoiceNumber ?? null,
    publicToken: result.invoice?.publicToken ?? null,
    digitalInvoiceUrl: result.invoice?.publicToken ? `${req.nextUrl.origin}/invoice/${result.invoice.publicToken}` : null,
    amountRecorded: result.amountRecorded,
    discountPaise: result.order.discountPaise,
    totals: { subtotal: result.order.subtotalPaise, tax: result.order.taxPaise, total: result.order.totalPaise },
    taxBreakdown: resolveInvoiceTaxBreakdown({
      taxConfigs: result.taxConfigs,
      taxablePaise: Math.max(0, result.order.subtotalPaise - result.order.discountPaise),
      recordedTaxPaise: result.order.taxPaise,
    }),
    method: result.methodLabel,
    printJob,
    isGatewayConfirmed: false,
  });
}

