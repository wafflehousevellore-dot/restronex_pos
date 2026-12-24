import { withRlsTransaction } from "@/lib/rls-context";

/**
 * Online payment always collects the whole bill, so it must not start once any of it has been paid.
 * Returns the reason to show, or null when the bill can be paid online.
 */
export async function onlinePaymentBlocker(order: {
  id: string;
  tenantId: string;
  outletId: string;
  status: string;
}): Promise<string | null> {
  if (order.status === "CANCELLED") return "This order was cancelled";
  const paid = await withRlsTransaction(
    { tenantId: order.tenantId, outletId: order.outletId, accessMode: "webhook_system" },
    (tx) =>
      tx.payment.count({
        where: { orderId: order.id, status: { in: ["COMPLETED", "PARTIALLY_REFUNDED"] } },
      })
  );
  return paid > 0 ? "Part of this bill is already paid. Please pay the rest at the counter." : null;
}
