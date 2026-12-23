"use client";

import { createContext, useCallback, useContext, type ReactNode } from "react";
import { addDaysToDateString, getTimeZoneDateString } from "@/lib/timezone";

const RestaurantTimeZoneContext = createContext<string | null>(null);

export function RestaurantTimeZoneProvider({
  timeZone,
  children,
}: {
  timeZone?: string | null;
  children: ReactNode;
}) {
  return (
    <RestaurantTimeZoneContext.Provider value={timeZone ?? null}>{children}</RestaurantTimeZoneContext.Provider>
  );
}

/** The restaurant's timezone, for screens that turn a stored moment into its calendar day. */
export function useRestaurantTimeZone(): string | null {
  return useContext(RestaurantTimeZoneContext);
}

/**
 * Returns a function giving today's date at the restaurant as YYYY-MM-DD, optionally moved by
 * whole days. The server and the browser agree on it, whatever clock either one runs on.
 */
export function useRestaurantToday(): (addDays?: number) => string {
  const timeZone = useContext(RestaurantTimeZoneContext);
  return useCallback(
    (addDays = 0) => addDaysToDateString(getTimeZoneDateString(new Date(), timeZone), addDays),
    [timeZone]
  );
}
