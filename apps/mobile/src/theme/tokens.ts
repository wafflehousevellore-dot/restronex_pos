export const colors = {
  background: "#090A0F",
  primarySurface: "#12141C",
  cardSurface: "#191D27",
  elevatedSurface: "#222736",
  textPrimary: "#F3F4F6",
  textSecondary: "#9CA3AF",
  textMuted: "#6B7280",
  border: "#292E3A",
  primary: "#F97316",
  primaryHover: "#EA580C",
  primarySoft: "rgba(249, 115, 22, 0.14)",
  success: "#10B981",
  successSoft: "rgba(16, 185, 129, 0.14)",
  warning: "#F59E0B",
  warningSoft: "rgba(245, 158, 11, 0.14)",
  danger: "#EF4444",
  dangerSoft: "rgba(239, 68, 68, 0.14)",
  white: "#FFFFFF",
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
