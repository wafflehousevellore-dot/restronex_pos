/**
 * Safe same-origin redirect handling for auth flows.
 *
 * Only relative paths are allowed. Absolute URLs, protocol-relative URLs,
 * backslash tricks, control characters and scheme-like payloads are rejected.
 * The returned value is always a path beginning with a single "/".
 */

export const DEFAULT_POST_AUTH_REDIRECT = "/app/dashboard";
const MAX_REDIRECT_LENGTH = 2048;
const INTERNAL_ORIGIN = "https://restronex.invalid";

export function sanitizeNextPath(
  input: unknown,
  fallback: string = DEFAULT_POST_AUTH_REDIRECT
): string {
  const safeFallback =
    typeof fallback === "string" && fallback.startsWith("/") && !fallback.startsWith("//")
      ? fallback
      : DEFAULT_POST_AUTH_REDIRECT;

  if (typeof input !== "string") return safeFallback;

  const raw = input.trim();
  if (!raw || raw.length > MAX_REDIRECT_LENGTH) return safeFallback;

  // Reject control characters (header/CRLF injection) and backslashes.
  if (/[\u0000-\u001f\u007f]/.test(raw)) return safeFallback;
  if (raw.includes("\\")) return safeFallback;

  // Must be a relative path, never absolute or protocol-relative.
  if (!raw.startsWith("/")) return safeFallback;
  if (raw.startsWith("//")) return safeFallback;

  // Reject "/javascript:...", "/data:...", "/https://..." style payloads.
  if (/^\/\s*[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) return safeFallback;

  try {
    const url = new URL(raw, INTERNAL_ORIGIN);
    if (url.origin !== INTERNAL_ORIGIN) return safeFallback;
    if (url.username || url.password) return safeFallback;
    if (url.host !== "restronex.invalid") return safeFallback;

    const result = `${url.pathname}${url.search}${url.hash}`;
    if (!result.startsWith("/") || result.startsWith("//")) return safeFallback;
    return result;
  } catch {
    return safeFallback;
  }
}

/**
 * HTML-escapes a value before it is interpolated into an HTML/JS template.
 * Kept intentionally strict for attribute and inline-script contexts.
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"'`=/]/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#x27;";
      case "`":
        return "&#x60;";
      case "=":
        return "&#x3D;";
      case "/":
        return "&#x2F;";
      default:
        return char;
    }
  });
}
