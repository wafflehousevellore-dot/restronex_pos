/**
 * Helpers for detecting legacy password-auth markers that were historically
 * stored in `User.clerkId` (a bcrypt prefix). Those values must never be
 * treated as real Clerk user IDs.
 */

const BCRYPT_PREFIX_PATTERN = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{13,53}$/;

export function isLegacyPasswordMarker(value: string | null | undefined): boolean {
  return typeof value === "string" && BCRYPT_PREFIX_PATTERN.test(value.trim());
}

/**
 * Returns a Clerk user ID only when the stored value is not a legacy password
 * marker. This lets accounts created by the old password flow be safely
 * re-linked to Clerk by verified email.
 */
export function effectiveClerkId(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || isLegacyPasswordMarker(trimmed)) return null;
  return trimmed;
}
