import type { AccentPreset } from "@restronex/shared-types";

/**
 * Centralized RestroNex Mobile Design Tokens
 * Single source of truth matching src/app/globals.css Light & Dark variables.
 */
export const lightColors = {
  background: "#F8FAF9",
  surface: "#FFFFFF",
  surfaceSecondary: "#F0F4F2",
  primarySurface: "#FFFFFF",
  cardSurface: "#FFFFFF",
  elevatedSurface: "#F0F4F2",

  foreground: "#172B25",
  textPrimary: "#172B25",
  textSecondary: "#718078",
  muted: "#F0F4F2",
  mutedForeground: "#718078",
  textMuted: "#718078",

  border: "#E5EBE7",
  input: "#E5EBE7",
  divider: "#D1DDD6",

  primary: "#16845B",
  primaryForeground: "#FFFFFF",
  primaryHover: "#116B49",
  primarySoft: "#E8F5EE",

  secondary: "#E8F5EE",
  secondaryForeground: "#16845B",
  accent: "#E8F5EE",
  accentForeground: "#16845B",

  success: "#16845B",
  successForeground: "#FFFFFF",
  successSoft: "#E8F5EE",

  warning: "#F59E0B",
  warningForeground: "#78350F",
  warningSoft: "#FEF3C7",

  destructive: "#EF4444",
  destructiveForeground: "#FFFFFF",
  danger: "#EF4444",
  dangerSoft: "#FEE2E2",

  info: "#0284C7",
  infoForeground: "#FFFFFF",
  infoSoft: "#E0F2FE",

  white: "#FFFFFF",
  backdrop: "rgba(23, 43, 37, 0.45)",
};

export const darkColors: typeof lightColors = {
  background: "#0B1411",
  surface: "#12201B",
  surfaceSecondary: "#182923",
  primarySurface: "#12201B",
  cardSurface: "#12201B",
  elevatedSurface: "#182923",

  foreground: "#ECF5F0",
  textPrimary: "#ECF5F0",
  textSecondary: "#96ABA1",
  muted: "#182923",
  mutedForeground: "#96ABA1",
  textMuted: "#96ABA1",

  border: "#233830",
  input: "#233830",
  divider: "#2A4239",

  primary: "#1FA371",
  primaryForeground: "#FFFFFF",
  primaryHover: "#26B881",
  primarySoft: "#173329",

  secondary: "#173329",
  secondaryForeground: "#7CE0B6",
  accent: "#173329",
  accentForeground: "#7CE0B6",

  success: "#1FA371",
  successForeground: "#FFFFFF",
  successSoft: "#173329",

  warning: "#F59E0B",
  warningForeground: "#FEF3C7",
  warningSoft: "#3B2809",

  destructive: "#EF4444",
  destructiveForeground: "#FFFFFF",
  danger: "#F87171",
  dangerSoft: "#3B1518",

  info: "#38BDF8",
  infoForeground: "#082F49",
  infoSoft: "#0C2D42",

  white: "#FFFFFF",
  backdrop: "rgba(0, 0, 0, 0.68)",
};

export const ACCENT_SWATCHES: Record<AccentPreset, { light: string; dark: string; hover: string }> = {
  EMERALD: { light: "#16845B", dark: "#1FA371", hover: "#116B49" },
  TEAL: { light: "#0F766E", dark: "#14B8A6", hover: "#0D9488" },
  FOREST: { light: "#15803D", dark: "#22C55E", hover: "#166534" },
  AMBER: { light: "#B45309", dark: "#F59E0B", hover: "#D97706" },
};

export function buildThemePalette(scheme: "light" | "dark", accent: AccentPreset) {
  const base = scheme === "dark" ? darkColors : lightColors;
  const sw = ACCENT_SWATCHES[accent] || ACCENT_SWATCHES.EMERALD;
  const primary = scheme === "dark" ? sw.dark : sw.light;
  return {
    ...base,
    primary,
    primaryHover: sw.hover,
    secondaryForeground: primary,
    accentForeground: primary,
  };
}

export const colors = lightColors;

export const typography = {
  h1: { fontSize: 24, fontWeight: "800" as const, letterSpacing: -0.4 },
  h2: { fontSize: 20, fontWeight: "800" as const, letterSpacing: -0.3 },
  h3: { fontSize: 16, fontWeight: "700" as const },
  body: { fontSize: 15, fontWeight: "400" as const },
  bodyBold: { fontSize: 15, fontWeight: "700" as const },
  caption: { fontSize: 12, fontWeight: "600" as const },
  badge: { fontSize: 11, fontWeight: "700" as const },
} as const;

export const shadows = {
  card: {
    shadowColor: "#172B25",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  elevated: {
    shadowColor: "#172B25",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.09,
    shadowRadius: 14,
    elevation: 4,
  },
} as const;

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
