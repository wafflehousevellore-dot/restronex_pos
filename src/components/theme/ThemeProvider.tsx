"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import {
  APP_APPEARANCE_KEY,
  APP_THEME_COLOR,
  SITE_THEME_KEY,
  getScreenKind,
  resolveAppMode,
  type AppThemeMode,
  type ScreenKind,
} from "@/lib/app-theme";

export type ThemeMode = "light" | "dark";

interface ThemeContextValue {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  /** Applies the signed-in user's saved mode to the app screens (used by the appearance sync). */
  setAppMode: (mode: AppThemeMode) => void;
  mounted: boolean;
}

const ThemeContext = React.createContext<ThemeContextValue>({
  theme: "light",
  setTheme: () => {},
  toggleTheme: () => {},
  setAppMode: () => {},
  mounted: false,
});

const useIsomorphicLayoutEffect = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

function readAppearance(): Record<string, unknown> | null {
  try {
    return JSON.parse(localStorage.getItem(APP_APPEARANCE_KEY) || "null");
  } catch {
    return null;
  }
}

function applyThemeToDom(mode: ThemeMode, screen: ScreenKind) {
  const root = document.documentElement;
  root.classList.toggle("dark", mode === "dark");
  root.dataset.theme = mode;
  root.dataset.screen = screen;
  root.style.colorScheme = mode;

  // The page's theme-color wins over the manifest's, so the installed app's title bar follows it.
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
    meta.dataset.site ??= meta.content;
    meta.content =
      screen === "app" ? (mode === "dark" ? APP_THEME_COLOR : "#F5F6F7") : meta.dataset.site;
  });
}

/** The only writer of the theme on <html>: one choice for the website, a separate one for the app. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const screen = getScreenKind(usePathname());
  const [siteTheme, setSiteTheme] = React.useState<ThemeMode>("light");
  const [appMode, setAppMode] = React.useState<AppThemeMode>("DARK");
  const [systemDark, setSystemDark] = React.useState(false);
  const [mounted, setMounted] = React.useState(false);

  useIsomorphicLayoutEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    const prefersDark = Boolean(mq?.matches);
    setSystemDark(prefersDark);
    try {
      const stored = localStorage.getItem(SITE_THEME_KEY);
      setSiteTheme(stored === "dark" || (stored !== "light" && prefersDark) ? "dark" : "light");
    } catch {
      // Ignore storage errors in restricted environments
    }
    setAppMode(resolveAppMode(readAppearance()));
    setMounted(true);

    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq?.addEventListener("change", onChange);
    return () => mq?.removeEventListener("change", onChange);
  }, []);

  const appTheme: ThemeMode =
    appMode === "SYSTEM" ? (systemDark ? "dark" : "light") : appMode === "DARK" ? "dark" : "light";
  const theme = screen === "app" ? appTheme : siteTheme;

  useIsomorphicLayoutEffect(() => {
    if (mounted) applyThemeToDom(theme, screen);
  }, [mounted, theme, screen]);

  const setTheme = React.useCallback(
    (next: ThemeMode) => {
      try {
        if (screen === "app") {
          localStorage.setItem(
            APP_APPEARANCE_KEY,
            JSON.stringify({
              ...readAppearance(),
              mode: next === "dark" ? "DARK" : "LIGHT",
              updatedAt: new Date().toISOString(),
            })
          );
        } else {
          localStorage.setItem(SITE_THEME_KEY, next);
        }
      } catch {
        // Ignore storage errors
      }
      if (screen === "app") setAppMode(next === "dark" ? "DARK" : "LIGHT");
      else setSiteTheme(next);
    },
    [screen]
  );

  const toggleTheme = React.useCallback(() => {
    setTheme(theme === "dark" ? "light" : "dark");
  }, [theme, setTheme]);

  const value = React.useMemo(
    () => ({ theme, setTheme, toggleTheme, setAppMode, mounted }),
    [theme, setTheme, toggleTheme, mounted]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return React.useContext(ThemeContext);
}
