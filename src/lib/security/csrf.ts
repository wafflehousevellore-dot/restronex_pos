import { NextRequest, NextResponse } from "next/server";

/**
 * CSRF protection for cookie-authenticated state-changing requests.
 *
 * Strategy (defence in depth, no per-form tokens required):
 *   - Only mutating methods are checked.
 *   - Only requests that actually carry a cookie session are considered
 *     CSRF-relevant; bearer/token clients and signed webhooks are unaffected.
 *   - Cross-site `Sec-Fetch-Site` values are rejected outright.
 *   - `Origin` (preferred) or `Referer` must match the request host.
 *   - If neither header is present, the request is rejected unless the browser
 *     explicitly marked it same-origin/none.
 *
 * The legacy app previously accepted cookie-authenticated form posts with no
 * origin validation, so a third-party page could drive sign-in/onboarding/POS
 * mutations. Webhook endpoints are exempt because they authenticate with
 * provider HMAC signatures instead of cookies.
 */

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const COOKIE_SESSION_NAMES = [
  "restronex_session",
  "__session",
  "__clerk_db_jwt",
] as const;

const EXEMPT_PREFIXES = ["/api/webhooks/", "/api/cron/", "/api/internal/"];

export function hasCookieSession(req: NextRequest): boolean {
  return COOKIE_SESSION_NAMES.some((name) => Boolean(req.cookies.get(name)?.value));
}

export function isCsrfExemptPath(pathname: string): boolean {
  return EXEMPT_PREFIXES.some(
    (prefix) => pathname === prefix.slice(0, -1) || pathname.startsWith(prefix)
  );
}

function forbidden(reason: string): NextResponse {
  return NextResponse.json(
    { error: "Request blocked: cross-site request forgery protection", reason },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );
}

function hostMatches(value: string | null, host: string | null): boolean {
  if (!value || !host) return false;
  try {
    const parsed = new URL(value);
    return parsed.host === host;
  } catch {
    return false;
  }
}

export function enforceCsrf(req: NextRequest): NextResponse | null {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) return null;
  if (isCsrfExemptPath(req.nextUrl.pathname)) return null;
  // Sign-in is checked even without a session, or another site could sign a visitor in to its own account.
  const hasSession = hasCookieSession(req);
  if (!hasSession && req.nextUrl.pathname !== "/api/auth/sign-in") return null;

  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (!host) return forbidden("missing host");

  const secFetchSite = (req.headers.get("sec-fetch-site") || "").toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return forbidden(`sec-fetch-site=${secFetchSite}`);
  }

  const origin = req.headers.get("origin");
  if (origin) {
    return hostMatches(origin, host) ? null : forbidden("origin mismatch");
  }

  const referer = req.headers.get("referer");
  if (referer) {
    return hostMatches(referer, host) ? null : forbidden("referer mismatch");
  }

  if (secFetchSite === "same-origin" || secFetchSite === "none") return null;

  if (!hasSession) return null; // not a browser form post

  // Cookie present but no provenance headers: reject by default. Bearer-only
  // clients never reach this branch because they carry no session cookie.
  return forbidden("missing origin/referer");
}
