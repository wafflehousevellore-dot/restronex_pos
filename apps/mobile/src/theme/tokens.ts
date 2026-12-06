/**
 * Centralized RestroNex Mobile Design Tokens
 * Single source of truth: Website Light Theme (src/app/globals.css)
 */
export const colors = {
  // Semantic website tokens (exact HEX from src/app/globals.css)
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
} as const;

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
