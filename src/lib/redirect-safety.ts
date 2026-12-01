/**
 * Route-boundary-aware internal redirect sanitization helpers.
 * Rejects protocol-relative URLs, external URLs, backslash bypasses,
 * control characters, and encoded dot-segment traversal while preserving
 * legitimate internal query strings.
 */

const ALLOWED_OWNER_PREFIXES = ["/app", "/checkout", "/organization"] as const;
const ALLOWED_STAFF_PREFIXES = ["/staff"] as const;
const EXCLUDED_STAFF_PREFIXES = ["/staff/login", "/staff/auth-callback"] as const;

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;

function hasPathBoundaryMatch(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function hasUnsafeEncodedOrRawSegments(rawValue: string): boolean {
  let current = rawValue;
  for (let i = 0; i < 3; i += 1) {
    if (
      CONTROL_CHARS_RE.test(current) ||
      current.includes("\\") ||
      current.startsWith("//")
    ) {
      return true;
    }

    const pathOnly = current.split(/[?#]/, 1)[0];
    if (pathOnly.startsWith("//")) {
      return true;
    }

    const segments = pathOnly.split("/");
    if (segments.some((seg) => seg === "." || seg === "..")) {
      return true;
    }

    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      current = decoded;
    } catch {
      return true;
    }
  }
  return false;
}

export interface SanitizeRedirectOptions {
  allowedPrefixes: readonly string[];
  excludedPrefixes?: readonly string[];
  fallback: string;
}

/**
 * Validates and normalizes a redirect target to an allowed internal path.
 */
export function sanitizeInternalRedirectPath(
  rawNext: string | null | undefined,
  options: SanitizeRedirectOptions
): string {
  const { allowedPrefixes, excludedPrefixes = [], fallback } = options;
  if (!rawNext || typeof rawNext !== "string") {
    return fallback;
  }

  // Reject leading/trailing whitespace smuggling and unescaped control characters
  if (rawNext !== rawNext.trim() || CONTROL_CHARS_RE.test(rawNext)) {
    return fallback;
  }

  if (!rawNext.startsWith("/") || rawNext.startsWith("//")) {
    return fallback;
  }

  if (hasUnsafeEncodedOrRawSegments(rawNext)) {
    return fallback;
  }

  const rawPathBeforeQuery = rawNext.split(/[?#]/, 1)[0];
  if (rawPathBeforeQuery.includes(":")) {
    return fallback;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawNext, "https://restronex.local");
  } catch {
    return fallback;
  }

  if (parsed.origin !== "https://restronex.local") {
    return fallback;
  }

  const normalizedPath = parsed.pathname;
  if (
    !normalizedPath.startsWith("/") ||
    normalizedPath.startsWith("//") ||
    normalizedPath.includes("\\")
  ) {
    return fallback;
  }

  const normalizedSegments = normalizedPath.split("/");
  if (normalizedSegments.some((seg) => seg === "." || seg === "..")) {
    return fallback;
  }

  const isAllowed = allowedPrefixes.some((prefix) =>
    hasPathBoundaryMatch(normalizedPath, prefix)
  );
  if (!isAllowed) {
    return fallback;
  }

  const isExcluded = excludedPrefixes.some((prefix) =>
    hasPathBoundaryMatch(normalizedPath, prefix)
  );
  if (isExcluded) {
    return fallback;
  }

  return `${normalizedPath}${parsed.search}`;
}

export function sanitizeOwnerRedirect(rawNext: string | null | undefined): string {
  return sanitizeInternalRedirectPath(rawNext, {
    allowedPrefixes: ALLOWED_OWNER_PREFIXES,
    fallback: "/app/auth-callback",
  });
}

export function sanitizeStaffRedirect(rawNext: string | null | undefined): string {
  return sanitizeInternalRedirectPath(rawNext, {
    allowedPrefixes: ALLOWED_STAFF_PREFIXES,
    excludedPrefixes: EXCLUDED_STAFF_PREFIXES,
    fallback: "/staff/dashboard",
  });
}
