"use client";

import { useEffect, useState } from "react";
import { isPageLoadError, nextReloadLog, RELOAD_LOG_KEY } from "@/lib/page-load-error";

const CHECK_EVERY_MS = 3_000;

/**
 * For error screens. When a page failed only because a part of it could not be downloaded, waits until the
 * site answers again and reloads. The screen that failed is already gone, so a reload loses nothing more.
 */
export function usePageLoadRecovery(error: unknown) {
  const failed = isPageLoadError(error);
  const [waiting, setWaiting] = useState(true);

  useEffect(() => {
    if (!failed) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;

    const siteAnswers = async () => {
      const abort = new AbortController();
      const limit = setTimeout(() => abort.abort(), 8_000);
      try {
        return (await fetch("/sw-version.js", { cache: "no-store", signal: abort.signal })).ok;
      } catch {
        return false;
      } finally {
        clearTimeout(limit);
      }
    };

    const check = async () => {
      const answered = await siteAnswers();
      if (stopped) return;
      if (!answered) {
        timer = setTimeout(check, CHECK_EVERY_MS);
        return;
      }
      let log: string | null = null;
      try {
        log = nextReloadLog(sessionStorage.getItem(RELOAD_LOG_KEY), Date.now());
        if (log) sessionStorage.setItem(RELOAD_LOG_KEY, log);
      } catch {
        log = null; // without a record we could reload for ever, so leave it to the button
      }
      if (log) window.location.reload();
      else setWaiting(false);
    };

    timer = setTimeout(check, 1_000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [failed]);

  if (!failed) return null;
  return {
    title: "Internet problem",
    text: waiting
      ? "Part of this page could not be loaded. RestroNex is trying again and will open it as soon as the internet is back."
      : "Part of this page still could not be loaded. Please check the internet, then press Reload.",
    reload: () => window.location.reload(),
  };
}
