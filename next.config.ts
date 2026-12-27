import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const isProd = process.env.NODE_ENV === "production";

function normalizeOrigin(rawUrl: string | undefined): string | null {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

function resolveAdditionalDevOrigins(rawUrl: string | undefined): string[] {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed || trimmed.includes("localhost")) return [];
  try {
    const hostname = new URL(trimmed).hostname;
    return hostname ? [hostname] : [];
  } catch {
    return [];
  }
}

function resolveAllowedCorsOrigin(): string | null {
  const explicitOrigin = normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL);
  if (explicitOrigin) {
    return explicitOrigin;
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  if (process.env.VERCEL_ENV === "preview" || isProd) {
    return null;
  }
  return "http://localhost:3000";
}

const allowedCorsOrigin = resolveAllowedCorsOrigin();

const nextConfig: NextConfig = {
  // FRD-SEC-01: build time (unix seconds), baked in at `next build`. Legacy password sessions
  // minted before this release may not act for a Clerk-linked account (see legacy-credentials.ts).
  // Not a secret; it is only a timestamp.
  env: { RESTRONEX_BUILD_EPOCH: String(Math.floor(Date.now() / 1000)) },
  compress: true,
  poweredByHeader: false,
  reactStrictMode: true,
  devIndicators: false,
  serverExternalPackages: ["pdfkit"],
  outputFileTracingIncludes: {
    "/api/**/*": ["./assets/fonts/**/*"],
    "/invoice/**/*": ["./assets/fonts/**/*"],
  },
  turbopack: { root: __dirname },
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "date-fns",
      "recharts",
      "@clerk/nextjs",
      "@clerk/themes",
      "clsx",
      "tailwind-merge",
    ],
  },
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      { protocol: "https", hostname: "**.supabase.co" },
      { protocol: "https", hostname: "img.clerk.com" },
      { protocol: "https", hostname: "api.qrserver.com" },
    ],
  },
  allowedDevOrigins: [
    "*.e2b.app",
    "*.e2b.dev",
    "*.amazonaws.com",
    "*.arena.ai",
    ...resolveAdditionalDevOrigins(process.env.NEXT_PUBLIC_APP_URL),
  ],
  async redirects() {
    return [
      {
        source: "/organization",
        destination: "/app/organization",
        permanent: false,
      },
      {
        source: "/app",
        destination: "/app/dashboard",
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: isProd ? "SAMEORIGIN" : "ALLOWALL" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          ...(isProd
            ? [{ key: "Content-Security-Policy", value: "base-uri 'self'; object-src 'none'; frame-ancestors 'self'" }]
            : []),
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(), browsing-topics=()" },
          { key: "X-XSS-Protection", value: "1; mode=block" },
          { key: "Access-Control-Allow-Headers", value: "Content-Type, Authorization, e2b-traffic-access-token, x-e2b-token, x-forwarded-proto" },
          ...(allowedCorsOrigin
            ? [{ key: "Access-Control-Allow-Origin", value: allowedCorsOrigin }]
            : []),
        ],
      },
      // Static asset caching for CDN & edge performance
      {
        source: "/(images|icons)/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
      // Private application & portal routes — strictly noindex & nofollow
      {
        source: "/(app|staff|platform|platform-admin|checkout|standard-checkout|order|qr|feedback|api|dashboard)/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, nosnippet" },
        ],
      },
    ];
  },
};

// Sentry configuration wrapper
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG || "restronex",
  project: process.env.SENTRY_PROJECT || "restronex",
  silent: !process.env.CI,
  sourcemaps: {
    disable: !process.env.SENTRY_AUTH_TOKEN,
  },
  widenClientFileUpload: true,
  reactComponentAnnotation: {
    enabled: true,
  },
  tunnelRoute: "/monitoring",
  // Smaller global client bundle: Replay already masks all text and blocks media, so iframe and
  // shadow-DOM capture add nothing useful; SDK debug logging is never needed in production.
  webpack: {
    treeshake: {
      removeDebugLogging: true,
      excludeReplayIframe: true,
      excludeReplayShadowDOM: true,
    },
  },
});
