"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useAuth } from "@clerk/nextjs";
export type {
  AccentPreset,
  AppearanceMode,
  DensityMode,
  TextScaleMode,
  UserAppearancePreferences,
} from "../../packages/shared-types/src";
import type {
  AccentPreset,
  AppearanceMode,
  DensityMode,
  TextScaleMode,
  UserAppearancePreferences,
} from "../../packages/shared-types/src";

const STORAGE_KEY = "restronex_appearance";

export const DEFAULT_APPEARANCE: UserAppearancePreferences = {
  mode: "LIGHT",
  accent: "EMERALD",
  density: "COMFORTABLE",
  textScale: "DEFAULT",
  updatedAt: new Date(0).toISOString(),
};

interface ThemeContextValue {
  preferences: UserAppearancePreferences;
  resolvedTheme: "light" | "dark";
  syncing: boolean;
  updatePreferences: (patch: Partial<Omit<UserAppearancePreferences, "updatedAt">>) => Promise<void>;
  resetPreferences: () => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function applyDomTheme(prefs: UserAppearancePreferences, resolved: "light" | "dark") {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", resolved === "dark");
  root.classList.toggle("light", resolved === "light");
  root.dataset.theme = resolved;
  root.dataset.accent = prefs.accent;
  root.dataset.density = prefs.density;
  root.dataset.textScale = prefs.textScale;
  root.style.colorScheme = resolved;
}

export function RestroNexThemeProvider({ children }: { children: React.ReactNode }) {
  const { isSignedIn } = useAuth();
  const [preferences, setPreferences] = useState<UserAppearancePreferences>(() => {
    if (typeof window === "undefined") return DEFAULT_APPEARANCE;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return { ...DEFAULT_APPEARANCE, ...parsed };
      }
      const toggleTheme = window.localStorage.getItem("restronex-theme");
      if (toggleTheme === "dark") {
        return { ...DEFAULT_APPEARANCE, mode: "DARK" };
      }
    } catch {
      // ignore
    }
    return DEFAULT_APPEARANCE;
  });
  const [systemDark, setSystemDark] = useState<boolean>(() => {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const resolvedTheme: "light" | "dark" = useMemo(() => {
    if (preferences.mode === "DARK") return "dark";
    if (preferences.mode === "LIGHT") return "light";
    return systemDark ? "dark" : "light";
  }, [preferences.mode, systemDark]);

  useEffect(() => {
    applyDomTheme(preferences, resolvedTheme);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    } catch {
      // ignore
    }
  }, [preferences, resolvedTheme]);

  // Cross-device preference sync when signed in
  useEffect(() => {
    if (!isSignedIn) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/user/preferences", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data?.preferences) {
          setPreferences((prev) => {
            const remoteTs = Date.parse(data.preferences.updatedAt || "");
            const localTs = Date.parse(prev.updatedAt || "");
            if (!Number.isNaN(remoteTs) && (Number.isNaN(localTs) || remoteTs >= localTs)) {
              return data.preferences;
            }
            return prev;
          });
        }
      } catch {
        // non-blocking
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isSignedIn]);

  const updatePreferences = useCallback(
    async (patch: Partial<Omit<UserAppearancePreferences, "updatedAt">>) => {
      const next: UserAppearancePreferences = {
        ...preferences,
        ...patch,
        updatedAt: new Date().toISOString(),
      };
      setPreferences(next);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      if (!isSignedIn) return;
      setSyncing(true);
      try {
        const res = await fetch("/api/user/preferences", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.preferences) setPreferences(data.preferences);
        }
      } finally {
        setSyncing(false);
      }
    },
    [preferences, isSignedIn]
  );

  const resetPreferences = useCallback(async () => {
    await updatePreferences({
      mode: "LIGHT" as AppearanceMode,
      accent: "EMERALD" as AccentPreset,
      density: "COMFORTABLE" as DensityMode,
      textScale: "DEFAULT" as TextScaleMode,
    });
  }, [updatePreferences]);

  return (
    <ThemeContext.Provider
      value={{ preferences, resolvedTheme, syncing, updatePreferences, resetPreferences }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useRestroNexTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useRestroNexTheme must be used inside RestroNexThemeProvider");
  return ctx;
}
