import { NextRequest, NextResponse } from "next/server";

const PREVIEW_ALLOWED_API_GET_PATHS = new Set([
  "/api/health",
  "/api/subscription-plans",
]);

const PREVIEW_ALLOWED_STATIC_PAGE_PATHS = new Set([
  "/",
  "/about",
  "/book-demo",
  "/contact",
  "/faq",
  "/features",
  "/get-started",
  "/integrations",
  "/poss",
  "/pricing",
  "/pricing/boxly",
  "/privacy",
  "/refund-policy",
  "/solutions",
  "/terms",
  "/robots.txt",
  "/sitemap.xml",
  "/manifest.webmanifest",
  "/icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/apple-icon.png",
  "/apple-touch-icon.png",
  "/favicon.ico",
  "/sw.js",
]);

const PREVIEW_ALLOWED_STATIC_PREFIXES = [
  "/_next/",
  "/features/",
  "/solutions/",
  "/images/",
  "/icons/",
  "/downloads/",
];

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isPreviewReadOnlyMode(): boolean {
  return process.env.VERCEL_ENV === "preview";
}

function previewBlockedResponse(): NextResponse {
  return NextResponse.json(
    {
      error:
        "Service unavailable: Preview environment is restricted to read-only health and catalog checks.",
    },
    {
      status: 503,
      headers: {
        "Cache-Control": "no-store",
        "X-RestroNex-Preview-Mode": "read-only",
      },
    }
  );
}

function isAllowedPreviewPagePath(pathname: string): boolean {
  if (PREVIEW_ALLOWED_STATIC_PAGE_PATHS.has(pathname)) {
    return true;
  }
  return PREVIEW_ALLOWED_STATIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * Enforces strict read-only allowlist isolation when VERCEL_ENV === "preview"
 * so Preview deployments sharing the Supabase database cannot mutate data,
 * trigger external side effects, or render tenant/customer/admin pages.
 *
 * Returns a 503 NextResponse if blocked, or null if the request may proceed.
 */
export function enforcePreviewReadOnlyGate(req: NextRequest): NextResponse | null {
  if (!isPreviewReadOnlyMode()) {
    return null;
  }

  const pathname = req.nextUrl.pathname;
  const method = req.method.toUpperCase();
  const isReadMethod = method === "GET" || method === "HEAD";

  // 1. Block all mutating requests & Server Actions anywhere in Preview
  if (!isReadMethod || MUTATING_METHODS.has(method) || req.headers.has("next-action")) {
    return previewBlockedResponse();
  }

  // 2. Allow only GET/HEAD on /api/health and /api/subscription-plans; block all other /api/** and /trpc/**
  if (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/trpc" ||
    pathname.startsWith("/trpc/")
  ) {
    return PREVIEW_ALLOWED_API_GET_PATHS.has(pathname) ? null : previewBlockedResponse();
  }

  // 3. Explicit allowlist for static marketing pages & public assets; block all app/tenant/admin/invoice pages
  if (isAllowedPreviewPagePath(pathname)) {
    return null;
  }

  return previewBlockedResponse();
}
