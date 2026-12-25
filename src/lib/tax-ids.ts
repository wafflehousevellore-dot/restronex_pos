const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** Checks a GSTIN's shape and its last character, which is calculated from the other 14. */
export function isValidGstin(value: string): boolean {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = CHARS.indexOf(value[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36] === value[14];
}

/** Shown when a GST rate is charged but no GST number is saved. */
export const GST_WITHOUT_NUMBER =
  "A restaurant without a GST number must not charge GST. Set the rate to 0, or enter the GST number.";

/** Returns what is wrong with the numbers printed on bills, or null. Empty is allowed: the line is then left off. */
export function taxIdError(gstin: string | null | undefined, fssai: string | null | undefined): string | null {
  if (gstin && !isValidGstin(gstin)) return "This GST number is not valid. Check all 15 characters against the certificate.";
  if (fssai && !/^\d{14}$/.test(fssai)) return "The FSSAI licence number must be 14 digits.";
  return null;
}
