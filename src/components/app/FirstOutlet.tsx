"use client";

import { createContext, useCallback, useContext, type ReactNode } from "react";
import { pickedOutletId } from "@/lib/api";

const FirstOutletContext = createContext<string | null>(null);

export function FirstOutletProvider({ outletId, children }: { outletId?: string | null; children: ReactNode }) {
  return <FirstOutletContext.Provider value={outletId ?? null}>{children}</FirstOutletContext.Provider>;
}

/**
 * Returns a function giving the outlet a page will most likely start on ("" when unknown), so its data
 * can be asked for together with the outlet list instead of after it. Only a guess that saves a round
 * trip: the server still checks access to it, and the outlet list decides the outlet that is shown.
 */
export function useFirstOutletId(): () => string {
  const fromLayout = useContext(FirstOutletContext);
  return useCallback(() => pickedOutletId() || fromLayout || "", [fromLayout]);
}
