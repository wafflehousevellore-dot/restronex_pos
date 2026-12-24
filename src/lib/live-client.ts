"use client";

import { useEffect, useRef } from "react";
import { apiFetch } from "@/lib/api";
import type { LiveKind } from "@/lib/live-signal";

type Listener = { kinds: LiveKind[]; run: () => void };
const listeners = new Set<Listener>();
const MIN_GAP_MS = 1000;
const RENEW_MS = 6 * 3_600_000;

let started = false;
let close: (() => void) | null = null;
let topicsNow = "";
let retry: ReturnType<typeof setTimeout> | null = null;

const notify = (kinds?: string[]) => {
  for (const l of [...listeners]) if (!kinds || l.kinds.some((k) => kinds.includes(k))) l.run();
};

/** One connection for the whole page, shared by every screen that listens. */
async function connect() {
  if (retry) clearTimeout(retry);
  retry = setTimeout(connect, RENEW_MS); // the channel names change every day
  try {
    const res = await apiFetch("/api/live");
    if (res.status >= 500) throw new Error(`Status ${res.status}`);
    const live = res.ok ? await res.json() : { enabled: false };
    if (!live.enabled || live.topics.join() === topicsNow) return;
    const { RealtimeClient } = await import("@supabase/supabase-js");
    const client = new RealtimeClient(`${live.url.replace(/^http/, "ws")}/realtime/v1`, { params: { apikey: live.key } });
    const joinedOnce = new Set<string>();
    for (const topic of live.topics as string[]) {
      client
        .channel(topic)
        .on("broadcast", { event: "changed" }, (m: { payload?: { kinds?: unknown } }) =>
          notify(Array.isArray(m.payload?.kinds) ? (m.payload.kinds as string[]) : undefined)
        )
        .subscribe((status) => {
          if (status !== "SUBSCRIBED") return;
          // Back after a lost connection: changes made meanwhile were not heard
          if (joinedOnce.has(topic)) notify();
          joinedOnce.add(topic);
        });
    }
    close?.();
    close = () => void client.disconnect();
    topicsNow = live.topics.join();
  } catch {
    clearTimeout(retry);
    retry = setTimeout(connect, 30_000);
  }
}

/**
 * Loads again when something this screen shows was saved elsewhere, and when the device comes back
 * online or the screen comes back into view. Many changes at once cause one load a second at most.
 */
export function useLiveRefresh(kinds: LiveKind[], refresh: () => void) {
  const latest = useRef(refresh);
  useEffect(() => {
    latest.current = refresh;
  });
  const wanted = kinds.join();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = 0;
    const run = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        last = Date.now();
        latest.current();
      }, Math.max(50, MIN_GAP_MS - (Date.now() - last)));
    };
    const listener: Listener = { kinds: wanted.split(",") as LiveKind[], run };
    listeners.add(listener);
    const onVisible = () => document.visibilityState === "visible" && run();
    window.addEventListener("online", run);
    document.addEventListener("visibilitychange", onVisible);
    if (!started) {
      started = true;
      void connect();
    }
    return () => {
      listeners.delete(listener);
      if (timer) clearTimeout(timer);
      window.removeEventListener("online", run);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [wanted]);
}
