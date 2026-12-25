import { isValidGstin } from "./tax-ids";

/**
 * GST on RestroNex's own subscriptions. Only a business registered for GST may charge it, so nothing is added
 * and no GST number is shown until the real one is set in NEXT_PUBLIC_PLATFORM_GSTIN.
 */
export function platformGstin(): string | null {
  const value = (process.env.NEXT_PUBLIC_PLATFORM_GSTIN || "").trim().toUpperCase();
  return isValidGstin(value) ? value : null;
}

export function platformGstBps(): number {
  return platformGstin() ? 1800 : 0;
}

/** For price labels: " + 18% GST", or nothing when no GST is charged. */
export function platformGstSuffix(): string {
  return platformGstin() ? " + 18% GST" : "";
}

/** Splits an amount already paid into price and GST. */
export function splitPlatformPayment(amountPaise: number) {
  const bps = platformGstBps();
  const subtotalPaise = Math.round((amountPaise * 10000) / (10000 + bps));
  const totalTaxPaise = amountPaise - subtotalPaise;
  const cgstPaise = Math.floor(totalTaxPaise / 2);
  return { subtotalPaise, cgstPaise, sgstPaise: totalTaxPaise - cgstPaise, totalTaxPaise };
}
