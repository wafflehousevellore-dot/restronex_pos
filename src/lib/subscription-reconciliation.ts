export type PendingPaymentClassification =
  | "PROVIDER_CONFIRMED_PAID"
  | "PROVIDER_ATTEMPTED_FAILED"
  | "ABANDONED_EXPIRED"
  | "AWAITING_PAYMENT"
  | "REQUIRES_MANUAL_RECONCILIATION";

export interface SubscriptionPaymentCandidate {
  id: string;
  tenantId: string | null;
  amountPaise: number;
  razorpayOrderId: string | null;
  createdAt: Date;
}

export interface RazorpayOrderSnapshot {
  id: string;
  status: "created" | "attempted" | "paid";
  amount_paid: number;
}

/**
 * Classifies a PENDING SubscriptionPayment row using age and authoritative
 * Razorpay order state without mutating any records unless provider-verified.
 */
export function classifyPendingSubscriptionPayment(
  row: SubscriptionPaymentCandidate,
  providerOrder: RazorpayOrderSnapshot | null,
  now: Date = new Date()
): PendingPaymentClassification {
  const ageMs = now.getTime() - row.createdAt.getTime();
  const isOlderThan24h = ageMs > 24 * 60 * 60 * 1000;

  if (!row.razorpayOrderId || !row.razorpayOrderId.startsWith("order_")) {
    return isOlderThan24h ? "ABANDONED_EXPIRED" : "REQUIRES_MANUAL_RECONCILIATION";
  }

  if (!providerOrder) {
    return "REQUIRES_MANUAL_RECONCILIATION";
  }

  if (providerOrder.status === "paid" && providerOrder.amount_paid >= row.amountPaise) {
    return "PROVIDER_CONFIRMED_PAID";
  }

  if (providerOrder.status === "attempted") {
    return isOlderThan24h ? "ABANDONED_EXPIRED" : "PROVIDER_ATTEMPTED_FAILED";
  }

  return isOlderThan24h ? "ABANDONED_EXPIRED" : "AWAITING_PAYMENT";
}
