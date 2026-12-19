"use client";

import React, { useEffect, useState } from "react";
import { Download, Smartphone, CheckCircle2, X, Share, MoreVertical } from "lucide-react";
import { usePwa } from "@/components/pwa/PwaProvider";

interface InstallAppButtonProps {
  variant?: "navbar" | "mobile-bar" | "hero" | "drawer";
  onAction?: () => void;
}

export default function InstallAppButton({
  variant = "navbar",
  onAction,
}: InstallAppButtonProps) {
  const { canInstall, promptInstall } = usePwa();
  const [showModal, setShowModal] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [apkAvailable, setApkAvailable] = useState(false);
  const [apkUrl, setApkUrl] = useState<string>(
    process.env.NEXT_PUBLIC_ANDROID_APK_URL || "/downloads/restronex-mobile-latest.apk"
  );
  const [apkVersion, setApkVersion] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      (window.navigator as any).standalone === true;
    setIsStandalone(Boolean(standalone));
    setIsIos(/iphone|ipad|ipod/i.test(window.navigator.userAgent));
  }, []);

  useEffect(() => {
    if (!showModal) return;
    let active = true;
    if (process.env.NEXT_PUBLIC_ANDROID_APK_URL) {
      setApkAvailable(true);
      return;
    }
    // Same-origin release manifest: only a PUBLISHED, signed release is offered. (A HEAD on the
    // download route would follow a cross-origin redirect and fail CORS, hiding a valid APK.)
    fetch("/api/releases/android", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((m) => {
        if (!active) return;
        const ok = Boolean(m && m.status === "PUBLISHED" && typeof m.downloadUrl === "string");
        setApkAvailable(ok);
        if (ok) {
          setApkUrl(m.downloadUrl);
          setApkVersion(m.version ? String(m.version) : null);
        }
      })
      .catch(() => {
        if (active) setApkAvailable(false);
      });
    return () => {
      active = false;
    };
  }, [showModal]);

  const handleClick = async () => {
    onAction?.();
    if (canInstall) {
      await promptInstall();
      return;
    }
    setShowModal(true);
  };

  if (isStandalone) {
    return null;
  }

  const buttonNode =
    variant === "hero" ? (
      <button
        type="button"
        onClick={handleClick}
        className="w-full sm:w-auto rounded-full border border-primary/30 bg-primary/15 px-6 py-3.5 text-sm font-bold text-primary hover:bg-[#D8EFE3] transition shadow-2xs inline-flex items-center justify-center gap-2 cursor-pointer"
      >
        <Download className="h-4 w-4 shrink-0" />
        <span>{canInstall ? "Install App" : "Download App"}</span>
      </button>
    ) : variant === "mobile-bar" ? (
      <button
        type="button"
        onClick={handleClick}
        className="lg:hidden inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/15 px-3 py-1.5 text-xs font-bold text-primary hover:bg-[#D8EFE3] transition-colors cursor-pointer shrink-0"
      >
        <Download className="h-3.5 w-3.5" />
        <span>App</span>
      </button>
    ) : variant === "drawer" ? (
      <button
        type="button"
        onClick={handleClick}
        className="w-full flex items-center justify-between rounded-2xl border border-primary/30 bg-primary/15 p-3.5 text-[14px] font-semibold text-foreground hover:bg-[#D8EFE3] transition shadow-xs cursor-pointer"
      >
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-surface border border-primary/20 flex items-center justify-center text-primary">
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="text-left">
            <div className="text-[13px] font-bold text-primary">
              {canInstall ? "Install RestroNex App" : "Download RestroNex App"}
            </div>
            <div className="text-[11px] text-muted-foreground">
              Android Chrome &amp; Mobile POS ready
            </div>
          </div>
        </div>
        <Download className="w-4 h-4 text-primary shrink-0" />
      </button>
    ) : (
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/15 px-3.5 py-2 text-[13px] font-semibold text-primary hover:bg-[#D8EFE3] transition-colors cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        <span>{canInstall ? "Install App" : "Download App"}</span>
      </button>
    );

  return (
    <>
      {buttonNode}

      {showModal && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setShowModal(false)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-surface border border-border p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-primary/15 border border-primary/20 flex items-center justify-center text-primary shrink-0">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-foreground">
                    Install RestroNex App
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Full-screen mobile POS, KDS &amp; thermal billing
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Close install dialog"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-background"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-5 space-y-3 text-xs text-muted-foreground">
              {apkAvailable && (
                <a
                  href={apkUrl}
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-primary hover:bg-primary-hover text-white font-bold py-3 px-4 text-sm transition shadow-xs"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Android APK{apkVersion ? ` v${apkVersion}` : ""}</span>
                </a>
              )}
              {apkAvailable && (
                <a href="/download" className="block text-center underline hover:text-primary">
                  Install steps &amp; SHA-256 checksum
                </a>
              )}

              {isIos ? (
                <div className="rounded-xl border border-border bg-background p-4 space-y-2">
                  <div className="font-bold text-foreground flex items-center gap-1.5">
                    <Share className="w-4 h-4 text-primary" />
                    <span>Install on iPhone / iPad (Safari)</span>
                  </div>
                  <p>1. Tap the <strong>Share</strong> button at the bottom of Safari.</p>
                  <p>2. Scroll down and tap <strong>Add to Home Screen</strong>.</p>
                </div>
              ) : (
                <div className="rounded-xl border border-border bg-background p-4 space-y-2">
                  <div className="font-bold text-foreground flex items-center gap-1.5">
                    <MoreVertical className="w-4 h-4 text-primary" />
                    <span>Install Directly from Chrome (Android &amp; Desktop)</span>
                  </div>
                  <p>1. Tap the Chrome menu (<strong>⋮</strong>) in the top-right corner.</p>
                  <p>2. Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>
                  <p className="text-[11px] text-muted-foreground flex items-center gap-1 pt-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-primary shrink-0" />
                    <span>Installs as a standalone app with offline shell &amp; app icon.</span>
                  </p>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="mt-4 w-full rounded-xl border border-border py-2.5 text-xs font-semibold text-muted-foreground hover:bg-background cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
}
