"use client";

/**
 * Clears RestroNex server session cookies and client context cookies cleanly.
 */
export async function clearRestroNexSessionClient(): Promise<void> {
  await fetch("/api/auth/sign-out", {
    method: "POST",
    keepalive: true,
    credentials: "same-origin",
  }).catch(() => null);

  if (typeof document !== "undefined") {
    const expired = "Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax";
    document.cookie = `restronex_outlet=; ${expired}`;
    document.cookie = `restronex_org=; ${expired}`;
    document.cookie = `restronex_session_js=; ${expired}`;
  }
}
