import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useColorScheme } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import type {
  AccentPreset,
  AppearanceMode,
  DensityMode,
  TextScaleMode,
  UserAppearancePreferences,
} from "@restronex/shared-types";
import { buildThemePalette, lightColors } from "@/theme/tokens";
import type { RestroNexApiClient } from "@/lib/api-client";

const STORAGE_KEY = "restronex_appearance";

export const DEFAULT_MOBILE_APPEARANCE: UserAppearancePreferences = {
  mode: "LIGHT",
  accent: "EMERALD",
  density: "COMFORTABLE",
  textScale: "DEFAULT",
  updatedAt: new Date(0).toISOString(),
};

interface ThemeContextValue {
  preferences: UserAppearancePreferences;
  resolvedScheme: "light" | "dark";
  palette: typeof lightColors;
  textMultiplier: number;
  isCompact: boolean;
  syncing: boolean;
  updatePreferences: (
    patch: Partial<Omit<UserAppearancePreferences, "updatedAt">>,
    api?: RestroNexApiClient | null
  ) => Promise<void>;
  resetPreferences: (api?: RestroNexApiClient | null) => Promise<void>;
  syncFromServer: (api: RestroNexApiClient) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const osScheme = useColorScheme();
  const [preferences, setPreferences] = useState<UserAppearancePreferences>(
    DEFAULT_MOBILE_APPEARANCE
  );
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          setPreferences({ ...DEFAULT_MOBILE_APPEARANCE, ...parsed });
        }
      } catch {
        // ignore
      }
    })();
  }, []);

  const resolvedScheme: "light" | "dark" = useMemo(() => {
    if (preferences.mode === "DARK") return "dark";
    if (preferences.mode === "LIGHT") return "light";
    return osScheme === "dark" ? "dark" : "light";
  }, [preferences.mode, osScheme]);

  const palette = useMemo(
    () => buildThemePalette(resolvedScheme, preferences.accent),
    [resolvedScheme, preferences.accent]
  );

  const syncFromServer = useCallback(async (api: RestroNexApiClient) => {
    try {
      const res = await api.get<{ preferences?: UserAppearancePreferences }>(
        API_ENDPOINTS.userPreferences
      );
      if (res?.preferences) {
        setPreferences((prev) => {
          const remoteTs = Date.parse(res.preferences!.updatedAt || "");
          const localTs = Date.parse(prev.updatedAt || "");
          if (!Number.isNaN(remoteTs) && (Number.isNaN(localTs) || remoteTs >= localTs)) {
            void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(res.preferences));
            return res.preferences!;
          }
          return prev;
        });
      }
    } catch {
      // non-blocking
    }
  }, []);

  const updatePreferences = useCallback(
    async (
      patch: Partial<Omit<UserAppearancePreferences, "updatedAt">>,
      api?: RestroNexApiClient | null
    ) => {
      const next: UserAppearancePreferences = {
        ...preferences,
        ...patch,
        updatedAt: new Date().toISOString(),
      };
      setPreferences(next);
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => {});
      if (!api) return;
      setSyncing(true);
      try {
        const res = await api.patch<{ preferences?: UserAppearancePreferences }>(
          API_ENDPOINTS.userPreferences,
          patch
        );
        if (res?.preferences) {
          setPreferences(res.preferences);
          await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(res.preferences)).catch(() => {});
        }
      } catch {
        // local preference stays cached
      } finally {
        setSyncing(false);
      }
    },
    [preferences]
  );

  const resetPreferences = useCallback(
    async (api?: RestroNexApiClient | null) => {
      await updatePreferences(
        {
          mode: "LIGHT" as AppearanceMode,
          accent: "EMERALD" as AccentPreset,
          density: "COMFORTABLE" as DensityMode,
          textScale: "DEFAULT" as TextScaleMode,
        },
        api
      );
    },
    [updatePreferences]
  );

  return (
    <ThemeContext.Provider
      value={{
        preferences,
        resolvedScheme,
        palette,
        textMultiplier: preferences.textScale === "LARGE" ? 1.12 : 1,
        isCompact: preferences.density === "COMPACT",
        syncing,
        updatePreferences,
        resetPreferences,
        syncFromServer,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    return {
      preferences: DEFAULT_MOBILE_APPEARANCE,
      resolvedScheme: "light" as const,
      palette: lightColors,
      textMultiplier: 1,
      isCompact: false,
      syncing: false,
      updatePreferences: async () => {},
      resetPreferences: async () => {},
      syncFromServer: async () => {},
    };
  }
  return ctx;
}
