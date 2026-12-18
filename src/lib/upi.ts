/**
 * Shared UPI VPA validation & deep-link utilities.
 * Ensures hardcoded fallback VPAs or malformed UPI identifiers are never used.
 */

export const UPI_VPA_REGEX = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/;

export function normalizeValidUpiVpa(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 320) return null;
  return UPI_VPA_REGEX.test(trimmed) ? trimmed : null;
}

export function isValidUpiVpa(raw: unknown): boolean {
  return normalizeValidUpiVpa(raw) !== null;
}

export function buildUpiDeepLink(opts: {
  upiId: unknown;
  merchantName?: string | null;
  amountPaise: number;
  transactionNote?: string | null;
}): string | null {
  const validUpi = normalizeValidUpiVpa(opts.upiId);
  if (!validUpi) return null;
  if (!Number.isFinite(opts.amountPaise) || opts.amountPaise <= 0) return null;

  const merchantName = (opts.merchantName || "").trim() || "Restaurant";
  const amountStr = (opts.amountPaise / 100).toFixed(2);
  const note = (opts.transactionNote || "").trim();

  const params = [
    `pa=${encodeURIComponent(validUpi)}`,
    `pn=${encodeURIComponent(merchantName)}`,
    `am=${amountStr}`,
    "cu=INR",
  ];
  if (note) {
    params.push(`tn=${encodeURIComponent(note)}`);
  }

  return `upi://pay?${params.join("&")}`;
}

export function isPhonePeEnvConfigured(): boolean {
  return Boolean(
    process.env.PHONEPE_MERCHANT_ID?.trim() && process.env.PHONEPE_SALT_KEY?.trim()
  );
}
