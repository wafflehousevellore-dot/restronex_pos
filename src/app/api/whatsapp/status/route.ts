import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  requireStaffContext,
  requireOutletAccess,
  authErrorResponse,
} from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const orderId = req.nextUrl.searchParams.get("orderId");
    if (!orderId) return NextResponse.json({ error: "orderId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "orders.view",
    });
    const tenantId = membership.tenantId;

    const rlsCtx = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email,
      tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member" as const,
    };

    const orderMeta = await withRlsTransaction(rlsCtx, (tx) =>
      tx.order.findFirst({
        where: { id: orderId, tenantId },
        select: { id: true, outletId: true, whatsappStatus: true, printStatus: true, customerPhone: true },
      })
    );
    if (!orderMeta) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }
    await requireOutletAccess(membership, orderMeta.outletId);

    const { queueItem, printJob } = await withRlsTransaction(
      { ...rlsCtx, outletId: orderMeta.outletId },
      async (tx) => {
        const queueItem = await tx.whatsAppMessageQueue.findFirst({
          where: { orderId, tenantId },
          orderBy: { createdAt: "desc" },
        });
        const printJob = await tx.printJob.findFirst({
          where: { orderId, tenantId, jobType: "BILL" },
          include: { printer: { select: { name: true, type: true, paperWidth: true } } },
          orderBy: { createdAt: "desc" },
        });
        return { queueItem, printJob };
      }
    );
    const order = orderMeta;

  const phone = queueItem?.recipientPhone || order.customerPhone || "";
  const maskedPhone =
    phone.length >= 10
      ? `+${phone.slice(0, 2)} ${phone.slice(2, 4)}*** **${phone.slice(-3)}`
      : phone;

  return NextResponse.json({
    orderId: order.id,
    id: queueItem?.id || null,
    invoiceNumber: queueItem?.invoiceNumber || null,
    recipientPhone: maskedPhone,
    status: queueItem?.status || order.whatsappStatus || "NOT_CONFIGURED",
    wamid: queueItem?.wamid || null,
    error: queueItem?.lastError || null,
    retryCount: queueItem?.retryCount || 0,
    sentAt: queueItem?.sentAt || null,
    deliveredAt: queueItem?.deliveredAt || null,
    readAt: queueItem?.readAt || null,
    pdfUrl: queueItem?.pdfUrl || null,
    printJob: printJob
      ? {
          id: printJob.id,
          status: printJob.status,
          paperWidth: printJob.paperWidth,
          printerName: printJob.printer?.name || null,
          printerType: printJob.printer?.type || null,
          attempts: printJob.attempts,
          lastError: printJob.lastError,
        }
      : {
          id: null,
          status: order.printStatus || "NOT_CONFIGURED",
        },
  });
  } catch (err) {
    return authErrorResponse(err);
  }
}
