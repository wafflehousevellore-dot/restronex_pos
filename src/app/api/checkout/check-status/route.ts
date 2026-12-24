import { NextRequest, NextResponse } from "next/server";
import { getSession, resolveTenantId, setActiveOrgId } from "@/lib/auth";
import { isRazorpayConfigured } from "@/lib/razorpay";
import { ensureSeedPlans } from "@/lib/seed";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  fetchCapturedPayment,
  fetchGatewayOrder,
  settleOrderForOwner,
  SettlementError,
} from "@/lib/subscription-settlement";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const orderId = searchParams.get("orderId")?.trim();

  if (!orderId) {
    return NextResponse.json({ error: "orderId query parameter required" }, { status: 400 });
  }

  const { userId } = await getSession();
  if (!userId) {
    return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  }

  await ensureSeedPlans({ rlsContext: { userId, accessMode: "signup_flow" } });

  const initialTenantId = await resolveTenantId(userId);
  if (initialTenantId) {
    const existingCheck = await withRlsTransaction(
      { userId, tenantId: initialTenantId, accessMode: "tenant_member" },
      async (tx) => {
        const pay = await tx.subscriptionPayment.findFirst({
          where: {
            OR: [{ providerPaymentId: orderId }, { razorpayOrderId: orderId }],
            status: "COMPLETED",
          },
          include: { subscription: true },
        });
        if (!pay || !pay.tenantId) return { pay, mem: null };
        const mem = await tx.membership.findFirst({
          where: { userId, tenantId: pay.tenantId, status: "ACTIVE", role: "OWNER" },
        });
        return { pay, mem };
      }
    );

    if (existingCheck.pay) {
      if (!existingCheck.pay.tenantId || !existingCheck.mem) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      return NextResponse.json({
        paid: true,
        status: "PAID",
        subscriptionId: existingCheck.pay.subscriptionId,
        next: "/app/onboarding",
      });
    }
  }

  if (!isRazorpayConfigured()) {
    return NextResponse.json(
      { error: "Razorpay gateway is not configured on the server" },
      { status: 503 }
    );
  }

  const [order, payment] = await Promise.all([fetchGatewayOrder(orderId), fetchCapturedPayment(orderId)]);
  if (!order || !payment) {
    return NextResponse.json({
      paid: false,
      status: "WAITING",
      orderId,
      message: "Awaiting captured payment confirmation",
    });
  }

  try {
    const settled = await settleOrderForOwner({
      userId,
      order,
      payment,
      resolveTenantId: () => resolveTenantId(userId, undefined, { skipCache: true }),
    });
    if (settled.createdNewTenant && settled.tenantId) await setActiveOrgId(settled.tenantId);
    return NextResponse.json({
      paid: true,
      status: "PAID",
      paymentId: payment.id,
      subscriptionId: settled.subscriptionId,
      ...(settled.deduped ? { deduped: true } : {}),
      next: "/app/onboarding",
    });
  } catch (err) {
    if (err instanceof SettlementError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode });
    }
    console.error("[check-status] Activation transaction failed:", err);
    return NextResponse.json({ error: "Failed to activate subscription" }, { status: 500 });
  }
}
