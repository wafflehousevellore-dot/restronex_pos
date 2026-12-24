import crypto from "node:crypto";

export function isAuthorizedCronRequest(
  authHeader: string | null,
  cronSecret: string | undefined
): boolean {
  if (!cronSecret || !cronSecret.trim() || !authHeader) {
    return false;
  }

  const prefix = "Bearer ";
  if (!authHeader.startsWith(prefix)) {
    return false;
  }

  const providedToken = authHeader.slice(prefix.length);
  const expectedBuf = Buffer.from(cronSecret, "utf8");
  const providedBuf = Buffer.from(providedToken, "utf8");

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}
