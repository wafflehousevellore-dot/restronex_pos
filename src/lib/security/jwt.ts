/**
 * Legacy JWT session helpers.
 *
 * Security invariant: there is no hardcoded fallback secret. If JWT_SECRET is
 * missing or too short, signing throws and verification fails closed. This
 * prevents forged `restronex_session` cookies in misconfigured environments.
 */
import jwt from "jsonwebtoken";

const MIN_SECRET_LENGTH = 32;
let warnedMissingSecret = false;

export function getJwtSecret(): string | null {
  const secret = process.env.JWT_SECRET?.trim();
  if (secret && secret.length >= MIN_SECRET_LENGTH) return secret;

  if (!warnedMissingSecret) {
    warnedMissingSecret = true;
    console.error(
      "[security] JWT_SECRET is missing or shorter than 32 characters. Legacy JWT session auth is disabled (fail-closed)."
    );
  }
  return null;
}

export interface LegacySessionPayload {
  sub: string;
  email?: string;
  name?: string;
  isPlatformAdmin?: boolean;
  /** Clerk user ID whose verified sign-in this session was issued for; absent for password sign-in. */
  clk?: string;
  /** Issued-at (unix seconds); added by jsonwebtoken on sign, present on verified tokens. */
  iat?: number;
}

export function signLegacySession(
  payload: LegacySessionPayload,
  expiresIn: jwt.SignOptions["expiresIn"] = "7d"
): string {
  const secret = getJwtSecret();
  if (!secret) {
    throw new Error("JWT_SECRET_MISSING: legacy session signing is disabled");
  }
  return jwt.sign(payload, secret, { expiresIn });
}

export function verifyLegacySession(
  token: string | null | undefined
): LegacySessionPayload | null {
  if (!token) return null;
  const secret = getJwtSecret();
  if (!secret) return null;

  try {
    const decoded = jwt.verify(token, secret) as any;
    if (!decoded || typeof decoded.sub !== "string" || !decoded.sub) return null;
    return decoded as LegacySessionPayload;
  } catch {
    return null;
  }
}
