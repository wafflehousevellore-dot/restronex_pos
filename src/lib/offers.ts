export interface OfferTerms {
  discountType: "FLAT" | "PERCENT";
  discountValue: number; // rupees for FLAT, percent for PERCENT
  minOrderValuePaise: number;
  maxDiscountPaise: number; // 0 means no cap; applies to PERCENT
}

/** What an offer takes off a bill. The POS and the server share this, so they always agree. */
export function offerDiscountPaise(offer: OfferTerms, subtotalPaise: number): number {
  if (subtotalPaise <= 0 || subtotalPaise < offer.minOrderValuePaise) return 0;
  const raw =
    offer.discountType === "FLAT"
      ? Math.round(offer.discountValue * 100)
      : Math.round(subtotalPaise * (offer.discountValue / 100));
  const capped =
    offer.discountType === "PERCENT" && offer.maxDiscountPaise > 0 ? Math.min(raw, offer.maxDiscountPaise) : raw;
  return Math.max(0, Math.min(capped, subtotalPaise));
}
