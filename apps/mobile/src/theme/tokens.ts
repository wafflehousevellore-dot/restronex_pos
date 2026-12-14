export type ThemeMode = "light" | "dark";

export interface ThemeColors {
  // Unified Semantic Tokens (Web & Mobile Parity)
  background: string;
  surface: string;
  surfaceSecondary: string;
  surfaceElevated: string;
  sidebar: string;
  sidebarForeground: string;
  primary: string;
  primaryHover: string;
  primaryForeground: string;
  accent: string;
  accentForeground: string;
  foreground: string;
  mutedForeground: string;
  border: string;
  focusRing: string;
  disabledBg: string;
  disabledForeground: string;
  success: string;
  successText: string;
  warning: string;
  warningText: string;
  destructive: string;
  destructiveText: string;
  info: string;
  infoText: string;

  // Backward-compatible Mobile Aliases
  primarySurface: string;
  cardSurface: string;
  elevatedSurface: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  primarySoft: string;
  successSoft: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  white: string;
}

export const lightColors: ThemeColors = {
  background: "#F5F6F7",
  surface: "#FFFFFF",
  surfaceSecondary: "#F1F2F3",
  surfaceElevated: "#FFFFFF",
  sidebar: "#17191D",
  sidebarForeground: "#D5D8DD",
  primary: "#D93627",
  primaryHover: "#C52F23",
  primaryForeground: "#FFFFFF",
  accent: "#F2A23A",
  accentForeground: "#202329",
  foreground: "#202329",
  mutedForeground: "#666B74",
  border: "#E5E7EA",
  focusRing: "#D93627",
  disabledBg: "#EAECEF",
  disabledForeground: "#767B84",
  success: "#269B62",
  successText: "#1B7A4B",
  warning: "#D99527",
  warningText: "#8F5B0C",
  destructive: "#D94242",
  destructiveText: "#B92D2D",
  info: "#3986C8",
  infoText: "#2566A0",

  primarySurface: "#FFFFFF",
  cardSurface: "#FFFFFF",
  elevatedSurface: "#F1F2F3",
  textPrimary: "#202329",
  textSecondary: "#666B74",
  textMuted: "#666B74",
  primarySoft: "rgba(217, 54, 39, 0.12)",
  successSoft: "rgba(38, 155, 98, 0.12)",
  warningSoft: "rgba(217, 149, 39, 0.14)",
  danger: "#D94242",
  dangerSoft: "rgba(217, 66, 66, 0.12)",
  white: "#FFFFFF",
};

export const darkColors: ThemeColors = {
  background: "#101216",
  surface: "#181B21",
  surfaceSecondary: "#20242C",
  surfaceElevated: "#242933",
  sidebar: "#0B0D10",
  sidebarForeground: "#D5D8DD",
  primary: "#FF5542",
  primaryHover: "#E74635",
  primaryForeground: "#101216",
  accent: "#F2A23A",
  accentForeground: "#101216",
  foreground: "#F4F5F7",
  mutedForeground: "#A0A5AF",
  border: "#30343D",
  focusRing: "#FF5542",
  disabledBg: "#1F232B",
  disabledForeground: "#7B818C",
  success: "#34B778",
  successText: "#4CC98B",
  warning: "#F2B249",
  warningText: "#F2B249",
  destructive: "#FF6B6B",
  destructiveText: "#FF7A7A",
  info: "#5AA5E6",
  infoText: "#6EB4F0",

  primarySurface: "#181B21",
  cardSurface: "#181B21",
  elevatedSurface: "#242933",
  textPrimary: "#F4F5F7",
  textSecondary: "#A0A5AF",
  textMuted: "#A0A5AF",
  primarySoft: "rgba(255, 85, 66, 0.14)",
  successSoft: "rgba(52, 183, 120, 0.14)",
  warningSoft: "rgba(242, 178, 73, 0.14)",
  danger: "#FF6B6B",
  dangerSoft: "rgba(255, 107, 107, 0.14)",
  white: "#FFFFFF",
};

export function getThemeColors(mode: ThemeMode): ThemeColors {
  return mode === "dark" ? darkColors : lightColors;
}

const activeThemeState: { mode: ThemeMode; palette: ThemeColors } = {
  mode: "light",
  palette: lightColors,
};

export function setActiveThemeMode(mode: ThemeMode): void {
  activeThemeState.mode = mode;
  activeThemeState.palette = getThemeColors(mode);
}

export function getActiveThemeMode(): ThemeMode {
  return activeThemeState.mode;
}

/**
 * Dynamic proxy preserving existing `colors.xyz` imports across all screens
 * while returning the active Light or Dark semantic token.
 */
export const colors: ThemeColors = new Proxy(lightColors, {
  get(_target, prop: keyof ThemeColors) {
    return activeThemeState.palette[prop];
  },
}) as ThemeColors;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  full: 999,
} as const;

export const MIN_TOUCH_TARGET = 48;

export function formatMoney(paise: number): string {
  const val = Number(paise || 0) / 100;
  return `₹${val.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatDateTime(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
