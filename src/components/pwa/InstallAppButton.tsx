"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Smartphone, X, Share, MoreVertical, MonitorDown } from "lucide-react";
import { usePwa } from "@/components/pwa/PwaProvider";
import { detectInstallGuide, type InstallGuide } from "@/lib/pwa-install";

interface InstallAppButtonProps {
  variant?: "navbar" | "mobile-bar" | "hero" | "drawer";
  onAction?: () => void;
}

const GUIDES: Record<InstallGuide, { title: string; Icon: typeof Share; steps: React.ReactNode[] }> = {
  ios: {
    title: "On iPhone or iPad",
    Icon: Share,
    steps: [
      <>Open this page in <strong>Safari</strong> and tap the <strong>Share</strong> button.</>,
      <>Scroll down and tap <strong>Add to Home Screen</strong>.</>,
      <>Tap <strong>Add</strong>. RestroNex appears with your other apps.</>,
    ],
  },
  android: {
    title: "On Android",
    Icon: MoreVertical,
    steps: [
      <>Open this page in <strong>Chrome</strong> and tap the menu (<strong>⋮</strong>).</>,
      <>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</>,
      <>Tap <strong>Install</strong> to confirm.</>,
    ],
  },
  desktop: {
    title: "On a computer",
    Icon: MonitorDown,
    steps: [
      <>Open this page in <strong>Chrome</strong> or <strong>Edge</strong>.</>,
      <>Click the install icon in the address bar, or open the menu and choose <strong>Install RestroNex</strong>.</>,
    ],
  },
};

/**
 * Installs the web app itself. Chrome's own prompt opens when the browser offers one; anywhere else
 * (iPhone Safari, Firefox...) the button explains how to add the app to the home screen.
 */
export default function InstallAppButton({
  variant = "navbar",
  onAction,
}: InstallAppButtonProps) {
  const { canInstall, isInstalled, promptInstall } = usePwa();
  const [showModal, setShowModal] = useState(false);
  const [guide, setGuide] = useState<InstallGuide>("desktop");

  useEffect(() => {
    if (!showModal) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setShowModal(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showModal]);

  const handleClick = async () => {
    if (canInstall) {
      await promptInstall();
      onAction?.();
      return;
    }
    // The menu drawer stays open behind the steps: closing it would unmount this dialog.
    setGuide(detectInstallGuide(navigator.userAgent, navigator.maxTouchPoints));
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
    onAction?.();
  };

  if (isInstalled) return null;

  const label = "Install App";
  const { title, Icon, steps } = GUIDES[guide];

  const buttonNode =
    variant === "hero" ? (
      <button
        type="button"
        onClick={handleClick}
        className="w-full sm:w-auto rounded-xl border border-primary/30 bg-primary/15 px-6 py-3.5 text-sm font-bold text-primary hover:bg-primary/25 transition shadow-2xs inline-flex items-center justify-center gap-2 cursor-pointer"
      >
        <Download className="h-4 w-4 shrink-0" />
        <span>{label}</span>
      </button>
    ) : variant === "mobile-bar" ? (
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/15 px-3 py-1.5 text-xs font-bold text-primary hover:bg-primary/25 transition-colors cursor-pointer shrink-0"
      >
        <Download className="h-3.5 w-3.5" />
        <span>
          Install<span className="max-[359px]:sr-only"> App</span>
        </span>
      </button>
    ) : variant === "drawer" ? (
      <button
        type="button"
        onClick={handleClick}
        className="w-full flex items-center justify-between rounded-2xl border border-primary/30 bg-primary/15 p-3.5 text-[14px] font-semibold text-foreground hover:bg-primary/25 transition shadow-xs cursor-pointer"
      >
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-surface border border-primary/20 flex items-center justify-center text-primary shrink-0">
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="text-left">
            <div className="text-[13px] font-bold text-primary">
              {label}
            </div>
            <div className="text-[11px] text-muted-foreground">
              Straight from your browser, no app store
            </div>
          </div>
        </div>
        <Download className="w-4 h-4 text-primary shrink-0" />
      </button>
    ) : (
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/15 px-3.5 py-2 text-[13px] font-semibold text-primary hover:bg-primary/25 transition-colors cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        <span>{label}</span>
      </button>
    );

  return (
    <>
      {buttonNode}

      {showModal &&
        // The website header is blurred, which would trap a fixed dialog inside it.
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs p-0 sm:p-4"
            onClick={closeModal}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="install-app-title"
              className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-surface border border-border p-6 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <img src="/icon-192.png" alt="" width={44} height={44} className="h-11 w-11 rounded-xl shrink-0" />
                  <div>
                    <h3 id="install-app-title" className="text-base font-bold text-foreground">
                      Install RestroNex
                    </h3>
                    <p className="text-xs text-muted-foreground">Opens full screen, like any other app.</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeModal}
                  aria-label="Close install dialog"
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-background"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="mt-5 rounded-xl border border-border bg-background p-4 text-sm text-muted-foreground">
                <div className="font-bold text-foreground flex items-center gap-1.5">
                  <Icon className="w-4 h-4 text-primary" />
                  <span>{title}</span>
                </div>
                <ol className="mt-2 list-decimal space-y-1.5 pl-5">
                  {steps.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
              </div>

              <button
                type="button"
                onClick={closeModal}
                className="mt-4 w-full rounded-xl border border-border py-2.5 text-xs font-semibold text-muted-foreground hover:bg-surface-hover cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
