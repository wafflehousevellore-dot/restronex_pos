import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { requireStaffContext, requireOutletAccess, authErrorResponse } from "@/lib/server-auth";
import { retryCustomerInvoiceMessage } from "@/lib/messaging/customer-messaging-service";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { orderId, channel } = body;
    if (!orderId || !channel) {
      return NextResponse.json({ error: "orderId and channel are required" }, { status: 400 });
    }

    if (channel !== "WHATSAPP" && channel !== "SMS") {
      return NextResponse.json({ error: "channel must be WHATSAPP or SMS" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      permission: "orders.update",
    });
    const tenantId = membership.tenantId;

    const order = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      (tx) =>
        tx.order.findFirst({
          where: { id: String(orderId), tenantId },
        })
    );
    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    await requireOutletAccess(membership, order.outletId);

    const origin = req.nextUrl.origin;
    const result = await retryCustomerInvoiceMessage({
      orderId,
      tenantId: order.tenantId,
      channel,
      baseUrl: origin,
    });

    return NextResponse.json(result);
  } catch (err: any) {
    if (typeof err?.status === "number") {
      return authErrorResponse(err);
    }
    console.error("[CustomerMessages] Retry error:", err);
    return NextResponse.json({ error: err.message || "Failed to retry message" }, { status: 500 });
  }
}
