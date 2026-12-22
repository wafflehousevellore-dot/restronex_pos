"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import { useTheme } from "@/components/theme/ThemeProvider";
import { APP_APPEARANCE_KEY, THEME_VERSION, hasChosenAppearance, resolveAppMode } from "@/lib/app-theme";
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

export const DEFAULT_APPEARANCE: UserAppearancePreferences = {
  mode: "DARK",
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

type StoredPreferences = UserAppearancePreferences & { themeVersion?: number };

/** Preferences the user never saved (server or browser defaults) fall back to the dark app theme. */
function normalizePreferences(raw: Partial<StoredPreferences>): StoredPreferences {
  return { ...DEFAULT_APPEARANCE, ...raw, mode: resolveAppMode(raw) };
}

/** Light/dark itself is written to the page by the root ThemeProvider only. */
function applyDomPreferences(prefs: UserAppearancePreferences) {
  const root = document.documentElement;
  root.dataset.accent = prefs.accent;
  root.dataset.density = prefs.density;
  root.dataset.textScale = prefs.textScale;
}

export function RestroNexThemeProvider({ children }: { children: React.ReactNode }) {
  const { isSignedIn } = useAuth();
  const { theme: resolvedTheme, setAppMode } = useTheme();
  const [preferences, setPreferences] = useState<StoredPreferences>(() => {
    if (typeof window === "undefined") return DEFAULT_APPEARANCE;
    try {
      const raw = window.localStorage.getItem(APP_APPEARANCE_KEY);
      if (raw) {
        return normalizePreferences(JSON.parse(raw));
      }
    } catch {
      // ignore
    }
    return DEFAULT_APPEARANCE;
  });
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    applyDomPreferences(preferences);
    setAppMode(preferences.mode);
    try {
      window.localStorage.setItem(APP_APPEARANCE_KEY, JSON.stringify(preferences));
    } catch {
      // ignore
    }
  }, [preferences, setAppMode]);

  // Cross-device preference sync when signed in
  useEffect(() => {
    if (!isSignedIn) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/user/preferences", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data?.preferences && hasChosenAppearance(data.preferences.updatedAt)) {
          setPreferences((prev) => {
            const remoteTs = Date.parse(data.preferences.updatedAt || "");
            const localTs = Date.parse(prev.updatedAt || "");
            if (!Number.isNaN(remoteTs) && (Number.isNaN(localTs) || remoteTs >= localTs)) {
              return normalizePreferences(data.preferences);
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
      const next: StoredPreferences = {
        ...preferences,
        ...patch,
        themeVersion: THEME_VERSION,
        updatedAt: new Date().toISOString(),
      };
      setPreferences(next);
      try {
        window.localStorage.setItem(APP_APPEARANCE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      if (!isSignedIn) return;
      setSyncing(true);
      try {
        const res = await fetch("/api/user/preferences", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          // Always send the mode: the server would otherwise fill in its own light default.
          body: JSON.stringify({ mode: next.mode, themeVersion: THEME_VERSION, ...patch }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.preferences) setPreferences(normalizePreferences(data.preferences));
        }
      } finally {
        setSyncing(false);
      }
    },
    [preferences, isSignedIn]
  );

  const resetPreferences = useCallback(async () => {
    await updatePreferences({
      mode: "DARK" as AppearanceMode,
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
