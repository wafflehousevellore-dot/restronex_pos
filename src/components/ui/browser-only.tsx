"use client";

import { useSyncExternalStore, type ReactNode } from "react";

const subscribe = () => () => {};

/**
 * Draws its children only once the page is running in the browser. For sign-in widgets, which draw
 * something else as soon as the sign-in service has loaded and so may not match the server's page.
 */
export function BrowserOnly({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }) {
  const inBrowser = useSyncExternalStore(subscribe, () => true, () => false);
  return inBrowser ? children : fallback;
}
