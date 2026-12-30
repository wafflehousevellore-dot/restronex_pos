import type { OrderDTO } from "@restronex/shared-types";

export interface NormalizedOrderReceipt extends OrderDTO {
  subtotalPaise: number;
  taxPaise: number;
  discountPaise: number;
  receiptMeta?: {
    restaurantName?: string | null;
    outletName?: string | null;
    gstin?: string | null;
    fssai?: string | null;
  };
}

/**
 * Normalizes POST /api/orders responses across direct order objects and
 * `{ ok, orderId, orderNumber, totals }` payloads so confirmation sheets and
 * receipts always display the server-authoritative total, tax, and discount.
 */
export function normalizeCreatedOrderResponse(res: any): NormalizedOrderReceipt {
  const raw = res?.order ?? res ?? {};
  const totals = res?.totals ?? {};
  const totalPaise = Number(raw.totalPaise ?? totals.totalPaise ?? totals.total ?? 0);
  const subtotalPaise = Number(
    raw.subtotalPaise ?? totals.subtotalPaise ?? totals.subtotal ?? totalPaise
  );
  const taxPaise = Number(raw.taxPaise ?? totals.taxPaise ?? totals.tax ?? 0);
  const derivedDiscount =
    totals.subtotal != null && totals.afterDiscount != null
      ? Math.max(0, Number(totals.subtotal) - Number(totals.afterDiscount))
      : 0;
  const discountPaise = Number(raw.discountPaise ?? totals.discountPaise ?? derivedDiscount ?? 0);

  return {
    ...raw,
    id: String(raw.id ?? res?.orderId ?? ""),
    orderNumber: String(raw.orderNumber ?? res?.orderNumber ?? ""),
    subtotalPaise,
    taxPaise,
    discountPaise,
    totalPaise,
    receiptMeta: res?.receiptMeta ?? raw.receiptMeta,
    createdAt: String(raw.createdAt ?? new Date().toISOString()),
    items: Array.isArray(raw.items) ? raw.items : [],
  };
}
