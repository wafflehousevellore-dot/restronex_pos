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

export type ClerkLinkDecision<T> =
  | { action: "use"; user: T } // the row is already bound to this Clerk user
  | { action: "link"; user: T } // unbound row + verified email: bind it and clear any stored password
  | { action: "create" } // no row for this Clerk user or email
  | { action: "refuse"; reason: "BOUND_TO_OTHER_CLERK_USER" | "EMAIL_NOT_VERIFIED"; user: T };

/**
 * FRD-SEC-01: the one rule for tying a Clerk identity to an existing RestroNex user row, shared by the
 * Clerk webhook and the staff auth callback (getSession implements the same rule inline).
 *
 *  1. A row already bound to THIS Clerk user wins (looked up by Clerk id first, never by "id OR email").
 *  2. A row found only by email that is bound to a DIFFERENT Clerk user is never used, updated or
 *     returned: a second Clerk account with the same address must not become the first one's owner.
 *  3. An unbound row (no Clerk id, or only the legacy bcrypt marker) is bound only if Clerk reports the
 *     email as verified; otherwise it stays untouched. Binding also clears any stored password, so a
 *     password someone set on that row earlier cannot outlive the verified owner's claim.
 */
export function decideClerkLink<T extends { clerkId?: string | null }>(args: {
  byClerkId: T | null | undefined;
  byEmail: T | null | undefined;
  clerkUserId: string;
  emailVerified: boolean;
}): ClerkLinkDecision<T> {
  const { byClerkId, byEmail, clerkUserId, emailVerified } = args;
  if (byClerkId) return { action: "use", user: byClerkId };
  if (!byEmail) return { action: "create" };
  const bound = effectiveClerkId(byEmail.clerkId);
  if (bound && bound === clerkUserId) return { action: "use", user: byEmail };
  if (bound) return { action: "refuse", reason: "BOUND_TO_OTHER_CLERK_USER", user: byEmail };
  if (!emailVerified) return { action: "refuse", reason: "EMAIL_NOT_VERIFIED", user: byEmail };
  return { action: "link", user: byEmail };
}

/**
 * Build time of this release in unix seconds (baked in by next.config.ts), or 0 when not running
 * inside a Next build (test scripts), in which case the cutoff below is not enforced.
 */
export function legacySessionTrustEpoch(): number {
  const raw = Number(process.env.RESTRONEX_BUILD_EPOCH || 0);
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

/**
 * FRD-SEC-01: may this legacy session (the `restronex_session` JWT, valid 7 days) act for this user?
 *
 *  - User row NOT linked to Clerk: yes (unchanged; these are the old password accounts).
 *  - User row linked to Clerk: only if the session was issued at or after this release's build.
 *    Before this release, a squatter who registered the owner's email through the unverified legacy
 *    sign-up held a session that stayed valid after the real owner linked Clerk, for up to 7 days.
 *    From this release on, the only way to obtain a legacy session for a Clerk-linked row is a
 *    Clerk-verified flow (staff callback, invitation accept): legacy sign-up is closed and the
 *    password sign-in refuses linked accounts. So "issued at/after the build" separates the two.
 */
export function isLegacySessionAllowedFor(
  user: { clerkId?: string | null } | null | undefined,
  payload?: { iat?: number } | null
): boolean {
  if (!user) return false;
  if (!effectiveClerkId(user.clerkId)) return true;
  const epoch = legacySessionTrustEpoch();
  if (epoch === 0) return true; // not a Next build (test scripts): cutoff not enforced
  return typeof payload?.iat === "number" && payload.iat >= epoch;
}
