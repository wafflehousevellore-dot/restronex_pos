/**
 * RestroNex Progressive Web App Service Worker
 * Secure, privacy-conscious offline caching for restaurant POS and management.
 * 
 * SECURITY MANDATE:
 * Never cache sensitive customer data, payment information, credentials,
 * or private tenant records in public cache storage.
 */

// Every deployment serves a different sw-version.js. Browsers compare imported scripts byte for
// byte, so each release installs a new worker and clears the previous release's cache.
importScripts("/sw-version.js");
const CACHE_VERSION = `v2-${self.RESTRONEX_BUILD || "dev"}`;
const STATIC_CACHE_NAME = `restronex-static-${CACHE_VERSION}`;

// Pre-cached critical static shell assets
const STATIC_ASSETS = [
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-192.png",
  "/icon-maskable-512.png",
  "/apple-touch-icon.png",
  "/favicon.ico",
  "/logo.png",
  "/icon.png",
  "/manifest.webmanifest",
];

// A restaurant's connection can drop for a moment. Asking again is cheaper than a page that fails to open.
const RETRY_DELAYS_MS = [500, 1500, 3000];
async function fetchWithRetry(request) {
  for (const delay of RETRY_DELAYS_MS) {
    try {
      return await fetch(request);
    } catch (err) {
      if (request.signal && request.signal.aborted) throw err;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return fetch(request);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE_NAME)
      .then((cache) =>
        // "reload" bypasses the HTTP cache, so a new release never stores the old icons again
        Promise.allSettled(
          STATIC_ASSETS.map((asset) => cache.add(new Request(asset, { cache: "reload" })))
        )
      )
  // No skipWaiting() here: the new worker waits until the user accepts "Update & Reload" (or closes
  // every window), so a bill in progress is never interrupted and the reload really loads the update.
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("restronex-") && key !== STATIC_CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Never intercept cross-origin requests (e.g. Clerk FAPI, Razorpay, Supabase CDN)
  if (url.origin !== self.location.origin) {
    return;
  }

  // Never intercept non-GET requests (e.g. POST orders, payments, mutations)
  if (request.method !== "GET") {
    return;
  }

  // Never intercept Next.js RSC flight or router prefetches
  if (
    url.searchParams.has("_rsc") ||
    request.headers.get("RSC") === "1" ||
    request.headers.get("Next-Router-Prefetch") === "1"
  ) {
    return;
  }

  // PRIVACY & REDIRECT SAFETY: Never intercept API endpoints, auth portals, or protected tenant routes
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/sign-in") ||
    url.pathname.startsWith("/sign-up") ||
    url.pathname.startsWith("/owner") ||
    url.pathname.startsWith("/staff") ||
    url.pathname.startsWith("/app") ||
    url.pathname.startsWith("/platform") ||
    url.pathname.startsWith("/checkout") ||
    url.pathname.includes("token") ||
    url.pathname.includes("session")
  ) {
    return;
  }

  // Cache-first, for an explicit list only: build files (content-hashed) and our own public artwork.
  // Anything else, including any image or file belonging to a restaurant, always goes to the network.
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/images/") ||
    STATIC_ASSETS.includes(url.pathname)
  ) {
    event.respondWith(
      caches.match(request, { cacheName: STATIC_CACHE_NAME }).then((cachedResponse) => {
        if (cachedResponse) return cachedResponse;
        return fetchWithRetry(request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(STATIC_CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return networkResponse;
        });
      })
    );
    return;
  }

  // Public Top-Level Page Navigations: Network-first with graceful offline fallback
  if (request.mode !== "navigate") {
    return;
  }

  event.respondWith(
    fetch(request)
      .then((networkResponse) => networkResponse)
      .catch((err) => {
        if (request.signal && request.signal.aborted) throw err;
        // Offline placeholder or fallback
        return new Response(
          `<!DOCTYPE html>
          <html>
            <head>
              <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
              <title>RestroNex — Offline</title>
              <style>
                body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #111318; color: #FFFFFF; padding: 2rem; text-align: center; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 80vh; }
                .card { background: #20232B; border: 1px solid #31353F; border-radius: 1rem; padding: 2rem; max-width: 400px; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05); }
                h1 { font-size: 1.25rem; font-weight: 800; margin-bottom: 0.5rem; color: #FFFFFF; }
                p { font-size: 0.875rem; color: #A1A1AA; line-height: 1.5; margin-bottom: 1.5rem; }
                button { background: #FF574F; color: #111318; border: none; font-weight: 700; font-size: 0.875rem; padding: 0.75rem 1.5rem; border-radius: 0.75rem; cursor: pointer; }
              </style>
            </head>
            <body>
              <div class="card">
                <div style="font-size: 2.5rem; margin-bottom: 1rem;">📡</div>
                <h1>Device is Offline</h1>
                <p>RestroNex requires an active connection for real-time order relay and encrypted billing. Please reconnect to Wi-Fi or cellular network.</p>
                <button onclick="window.location.reload()">Retry Connection</button>
              </div>
            </body>
          </html>`,
          { headers: { "Content-Type": "text/html; charset=utf-8" } }
        );
      })
  );
});

// Listen for message to skip waiting when user accepts update
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});
