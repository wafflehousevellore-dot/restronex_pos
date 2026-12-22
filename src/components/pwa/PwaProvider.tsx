"use client";

import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { WifiOff, RefreshCw, X } from "lucide-react";
import {
  INSTALLED_STORAGE_KEY,
  INSTALL_READY_EVENT,
  type BeforeInstallPromptEvent,
} from "@/lib/pwa-install";

interface PwaContextType {
  isOnline: boolean;
  /** Chrome (Android or desktop) has offered its own install prompt for this page. */
  canInstall: boolean;
  /** Running as the installed app, or installed earlier from this browser. */
  isInstalled: boolean;
  promptInstall: () => Promise<"accepted" | "dismissed" | "unavailable">;
  updateAvailable: boolean;
  applyUpdate: () => void;
}

const PwaContext = createContext<PwaContextType>({
  isOnline: true,
  canInstall: false,
  isInstalled: false,
  promptInstall: async () => "unavailable",
  updateAvailable: false,
  applyUpdate: () => {},
});

export function usePwa() {
  return useContext(PwaContext);
}

/** An installed POS can stay open for days, so ask for updates on return and at this interval. */
const UPDATE_CHECK_MS = 30 * 60 * 1000;

function rememberInstalled(installed: boolean) {
  try {
    if (installed) localStorage.setItem(INSTALLED_STORAGE_KEY, "1");
    else localStorage.removeItem(INSTALLED_STORAGE_KEY);
  } catch {
    // storage blocked: the button then simply shows the manual steps
  }
}

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(false);
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [dismissUpdate, setDismissUpdate] = useState<boolean>(false);
  const userRequestedUpdateRef = useRef<boolean>(false);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // Install state. The prompt event itself is captured by the inline script in the root layout.
  useEffect(() => {
    const standalone = window.matchMedia?.("(display-mode: standalone)");
    let remembered = false;
    try {
      remembered = localStorage.getItem(INSTALLED_STORAGE_KEY) === "1";
    } catch {
      // storage blocked
    }
    setIsInstalled(
      Boolean(standalone?.matches) ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true ||
        remembered
    );

    const handleReady = () => {
      if (!window.__restronexInstallPrompt) return;
      // Chrome only offers the prompt while the app is not installed, so this also detects removal.
      setDeferredPrompt(window.__restronexInstallPrompt);
      setIsInstalled(false);
      rememberInstalled(false);
    };
    const handleInstalled = () => {
      window.__restronexInstallPrompt = null;
      setDeferredPrompt(null);
      setIsInstalled(true);
      rememberInstalled(true);
    };

    handleReady();
    window.addEventListener(INSTALL_READY_EVENT, handleReady);
    window.addEventListener("appinstalled", handleInstalled);
    return () => {
      window.removeEventListener(INSTALL_READY_EVENT, handleReady);
      window.removeEventListener("appinstalled", handleInstalled);
    };
  }, []);

  // Service worker registration (production or localhost) and update detection
  useEffect(() => {
    if (
      !("serviceWorker" in navigator) ||
      (window.location.protocol !== "https:" && window.location.hostname !== "localhost")
    ) {
      return;
    }
    let registration: ServiceWorkerRegistration | null = null;
    let cancelled = false;

    const offerUpdate = (worker: ServiceWorker | null) => {
      // Without a controller this is the first install, not an update.
      if (cancelled || !worker || !navigator.serviceWorker.controller) return;
      setWaitingWorker(worker);
      setDismissUpdate(false);
    };

    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((reg) => {
        if (cancelled) return;
        registration = reg;
        offerUpdate(reg.waiting); // downloaded on an earlier visit and still waiting
        reg.addEventListener("updatefound", () => {
          const worker = reg.installing;
          worker?.addEventListener("statechange", () => {
            if (worker.state === "installed") offerUpdate(worker);
          });
        });
      })
      .catch((err) => {
        console.warn("[PWA SW Register Error]:", err);
      });

    const checkForUpdate = () => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        registration?.update().catch(() => {});
      }
    };
    const timer = setInterval(checkForUpdate, UPDATE_CHECK_MS);
    document.addEventListener("visibilitychange", checkForUpdate);

    const handleControllerChange = () => {
      // Reload only when the user asked for the update
      if (!userRequestedUpdateRef.current) return;
      userRequestedUpdateRef.current = false;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", handleControllerChange);

    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", checkForUpdate);
      navigator.serviceWorker.removeEventListener("controllerchange", handleControllerChange);
    };
  }, []);

  const promptInstall = async () => {
    if (!deferredPrompt) return "unavailable" as const;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    // Each event can be used once. Chrome sends a new one if the app is still not installed.
    window.__restronexInstallPrompt = null;
    setDeferredPrompt(null);
    return outcome;
  };

  const updateAvailable = waitingWorker !== null;

  const applyUpdate = () => {
    if (waitingWorker && waitingWorker.state === "installed") {
      userRequestedUpdateRef.current = true;
      waitingWorker.postMessage({ type: "SKIP_WAITING" });
    } else {
      window.location.reload();
    }
  };

  return (
    <PwaContext.Provider
      value={{
        isOnline,
        canInstall: deferredPrompt !== null,
        isInstalled,
        promptInstall,
        updateAvailable,
        applyUpdate,
      }}
    >
      {/* Offline Alert Banner */}
      {!isOnline && (
        <div className="bg-warning text-warning-foreground px-4 py-2 text-xs font-bold flex items-center justify-between sticky top-0 z-50 shadow-md">
          <div className="flex items-center gap-2 max-w-7xl mx-auto w-full">
            <WifiOff className="w-4 h-4 shrink-0 animate-pulse" />
            <span>
              <strong>Offline Mode:</strong> Internet connection lost. New orders and payments are paused until connectivity is restored to prevent duplicate billing.
            </span>
          </div>
        </div>
      )}

      {/* New Version Update Banner */}
      {updateAvailable && !dismissUpdate && (
        <div className="bg-foreground text-background px-4 py-2.5 text-xs font-medium flex items-center justify-between sticky top-0 z-50 shadow-lg animate-in slide-in-from-top">
          <div className="flex items-center gap-2">
            <RefreshCw className="w-4 h-4 shrink-0" />
            <span>
              A new version of RestroNex is ready.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={applyUpdate}
              className="px-3 py-1 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground font-bold text-xs shadow-xs transition cursor-pointer"
            >
              Update &amp; Reload
            </button>
            <button
              onClick={() => setDismissUpdate(true)}
              className="p-1 opacity-70 hover:opacity-100 transition"
              title="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {children}
    </PwaContext.Provider>
  );
}
