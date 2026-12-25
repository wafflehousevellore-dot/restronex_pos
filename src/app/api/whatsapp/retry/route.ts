import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  requireStaffContext,
  requireOutletAccess,
  authErrorResponse,
} from "@/lib/server-auth";
import { dispatchWhatsAppQueueItem, queueAndSendWhatsAppInvoice } from "@/lib/whatsapp-invoice";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { queueId, orderId } = body;

    if (!queueId && !orderId) {
      return NextResponse.json({ error: "queueId or orderId required" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      permission: "orders.update",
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

    const item = await withRlsTransaction(rlsCtx, (tx) =>
      queueId
        ? tx.whatsAppMessageQueue.findFirst({ where: { id: queueId, tenantId } })
        : tx.whatsAppMessageQueue.findFirst({
            where: { orderId, tenantId },
            orderBy: { createdAt: "desc" },
          })
    );

    if (!item) {
      if (orderId) {
        const order = await withRlsTransaction(rlsCtx, (tx) =>
          tx.order.findFirst({ where: { id: orderId, tenantId } })
        );
        if (!order) return NextResponse.json({ error: "Order not found in active tenant" }, { status: 404 });
        await requireOutletAccess(membership, order.outletId);
        const qRes = await queueAndSendWhatsAppInvoice(order.id, {
          baseUrl: req.nextUrl.origin,
          rlsContext: { ...rlsCtx, outletId: order.outletId },
        });
        return NextResponse.json({ ok: qRes.status !== "FAILED", result: qRes });
      }
      return NextResponse.json({ error: "WhatsApp queue record not found" }, { status: 404 });
    }

    if (item.outletId) {
      await requireOutletAccess(membership, item.outletId);
    }

    // Prevent duplicate delivery if already succeeded
    if (["SENT", "DELIVERED", "READ"].includes(item.status)) {
      return NextResponse.json({
        ok: true,
        queueId: item.id,
        replayed: true,
        result: { success: true, status: item.status, wamid: item.wamid },
      });
    }

    const claimed = await withRlsTransaction(
      { ...rlsCtx, outletId: item.outletId ?? rlsCtx.outletId },
      (tx) =>
        tx.whatsAppMessageQueue.updateMany({
          where: {
            id: item.id,
            tenantId,
            status: { notIn: ["SENT", "DELIVERED", "READ", "SENDING"] },
          },
          data: {
            status: "QUEUED",
            lastError: null,
            updatedAt: new Date(),
          },
        })
    );

    if (claimed.count === 0) {
      return NextResponse.json({
        ok: true,
        queueId: item.id,
        replayed: true,
        result: { success: true, status: item.status, wamid: item.wamid },
      });
    }

    const dispatchResult = await dispatchWhatsAppQueueItem(item.id, undefined, {
      rlsContext: { ...rlsCtx, outletId: item.outletId ?? rlsCtx.outletId },
    });

    return NextResponse.json({
      ok: true,
      queueId: item.id,
      result: dispatchResult,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
