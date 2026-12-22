/**
 * Install-prompt plumbing shared by the root layout and the client provider.
 *
 * Chrome can fire `beforeinstallprompt` before React has hydrated, and fires it only once per page
 * load. The inline script below keeps the event so the Install App button never misses it.
 */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

declare global {
  interface Window {
    __restronexInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

export const INSTALL_READY_EVENT = "restronex:install-ready";
/** Remembered per browser: after installing, Chrome stops offering the prompt in ordinary tabs. */
export const INSTALLED_STORAGE_KEY = "restronex_pwa_installed";

export const INSTALL_CAPTURE_SCRIPT = `(function(){window.addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.__restronexInstallPrompt=e;window.dispatchEvent(new Event("${INSTALL_READY_EVENT}"));});})();`;

export type InstallGuide = "ios" | "android" | "desktop";

/** Which Add-to-Home-Screen steps to show when the browser has no install prompt. */
export function detectInstallGuide(userAgent: string, maxTouchPoints = 0): InstallGuide {
  if (/iphone|ipad|ipod/i.test(userAgent)) return "ios";
  // iPadOS Safari reports itself as a Mac.
  if (/macintosh/i.test(userAgent) && maxTouchPoints > 1) return "ios";
  if (/android/i.test(userAgent)) return "android";
  return "desktop";
}
