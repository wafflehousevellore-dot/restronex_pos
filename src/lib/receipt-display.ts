/**
 * Pure formatting helpers for browser & digital receipts.
 * Ensures absent tenant GSTIN/FSSAI numbers are omitted cleanly and
 * no hardcoded demo branding or tax identifiers are ever rendered.
 */

export const RECEIPT_POWERED_BY_FOOTER = "Powered by RestroNex";

/** Only a restaurant with a GST number may call its bill a tax invoice. */
export function billTitle(gstin?: string | null): "Tax Invoice" | "Bill" {
  return gstin?.trim() ? "Tax Invoice" : "Bill";
}

export interface PrintableReceiptHeaderInput {
  restaurantName?: string | null;
  outletName?: string | null;
  gstin?: string | null;
  fssai?: string | null;
}

export interface PrintableReceiptHeader {
  heading: string;
  outletSubline: string | null;
  registrationSummary: string | null;
}

export function resolvePrintableReceiptHeader(
  input: PrintableReceiptHeaderInput
): PrintableReceiptHeader {
  const cleanRestaurant = input.restaurantName?.trim() || "";
  const cleanOutlet = input.outletName?.trim() || "";
  const cleanGstin = input.gstin?.trim() || "";
  const cleanFssai = input.fssai?.trim() || "";

  const heading = cleanRestaurant || cleanOutlet || "Tax Invoice";
  const outletSubline =
    cleanRestaurant &&
    cleanOutlet &&
    cleanRestaurant.toLowerCase() !== cleanOutlet.toLowerCase()
      ? cleanOutlet
      : null;

  const regParts: string[] = [];
  if (cleanGstin) regParts.push(`GSTIN: ${cleanGstin}`);
  if (cleanFssai) regParts.push(`FSSAI: ${cleanFssai}`);

  return {
    heading,
    outletSubline,
    registrationSummary: regParts.length > 0 ? regParts.join(" • ") : null,
  };
}
