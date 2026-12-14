import React from "react";
import { useColorScheme } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  ThemeColors,
  ThemeMode,
  getThemeColors,
  setActiveThemeMode,
} from "./tokens";
import {
  createThemeSyncController,
  resolveThemeMode,
  type ThemePreference,
  type ThemeSyncApiClient,
} from "./theme-sync";

export type { ThemePreference, ThemeSyncApiClient };

interface MobileThemeContextValue {
  theme: ThemeMode;
  preference: ThemePreference;
  colors: ThemeColors;
  setTheme: (mode: ThemePreference, api?: ThemeSyncApiClient | null) => void;
  toggleTheme: (api?: ThemeSyncApiClient | null) => void;
  syncFromServer: (api?: ThemeSyncApiClient | null) => Promise<boolean>;
}

const MobileThemeContext = React.createContext<MobileThemeContextValue>({
  theme: "light",
  preference: "system",
  colors: getThemeColors("light"),
  setTheme: () => {},
  toggleTheme: () => {},
  syncFromServer: async () => false,
});

export function MobileThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [userPref, setUserPref] = React.useState<ThemePreference | null>(null);
  const [controller] = React.useState(() =>
    createThemeSyncController(AsyncStorage, (next) => {
      setUserPref(next);
    })
  );

  React.useEffect(() => {
    void controller.hydrateFromStorage();
  }, [controller]);

  const resolvedTheme: ThemeMode = resolveThemeMode(userPref, systemScheme);

  // Keep imperative `colors` proxy synchronized with active theme
  setActiveThemeMode(resolvedTheme);

  const setTheme = React.useCallback(
    (next: ThemePreference, api?: ThemeSyncApiClient | null) => {
      setActiveThemeMode(resolveThemeMode(next, systemScheme));
      void controller.selectPreference(next, api);
    },
    [controller, systemScheme]
  );

  const toggleTheme = React.useCallback(
    (api?: ThemeSyncApiClient | null) => {
      setTheme(resolvedTheme === "dark" ? "light" : "dark", api);
    },
    [resolvedTheme, setTheme]
  );

  const syncFromServer = React.useCallback(
    (api?: ThemeSyncApiClient | null) => controller.syncFromServer(api),
    [controller]
  );

  const value = React.useMemo(
    () => ({
      theme: resolvedTheme,
      preference: userPref ?? "system",
      colors: getThemeColors(resolvedTheme),
      setTheme,
      toggleTheme,
      syncFromServer,
    }),
    [resolvedTheme, userPref, setTheme, toggleTheme, syncFromServer]
  );

  return (
    <MobileThemeContext.Provider value={value}>
      {children}
    </MobileThemeContext.Provider>
  );
}

export function useTheme() {
  return React.useContext(MobileThemeContext);
}

export function useThemeColors(): ThemeColors {
  return React.useContext(MobileThemeContext).colors;
}
