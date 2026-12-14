"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export type StatusVariant =
  | "success"
  | "warning"
  | "info"
  | "destructive"
  | "neutral"
  | "purple";

export interface StatusBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  status: string;
  label?: string;
  variant?: StatusVariant;
  pulse?: boolean;
  size?: "sm" | "md";
}

function resolveStatusVariant(status: string): { variant: StatusVariant; defaultPulse: boolean } {
  const normalized = status.toUpperCase().replace(/\s+/g, "_");

  switch (normalized) {
    case "ACTIVE":
    case "PAID":
    case "COMPLETED":
    case "DELIVERED":
    case "SERVED":
    case "READY":
    case "IN_STOCK":
    case "VERIFIED":
    case "SUCCESS":
    case "ONLINE":
    case "LIVE":
      return { variant: "success", defaultPulse: false };

    case "PREPARING":
    case "KITCHEN":
    case "PENDING":
    case "IN_PROGRESS":
    case "PARTIAL":
    case "LOW_STOCK":
    case "OCCUPIED":
    case "BILLED":
    case "TRIAL":
    case "DUE":
      return { variant: "warning", defaultPulse: ["PREPARING", "PENDING"].includes(normalized) };

    case "CONFIRMED":
    case "ACCEPTED":
    case "OUT_FOR_DELIVERY":
    case "NEW":
    case "INFO":
    case "SCHEDULED":
    case "RESERVED":
    case "CONNECTING":
      return { variant: "info", defaultPulse: normalized === "OUT_FOR_DELIVERY" };

    case "CANCELLED":
    case "FAILED":
    case "REJECTED":
    case "OUT_OF_STOCK":
    case "SUSPENDED":
    case "EXPIRED":
    case "OVERDUE":
    case "ERROR":
      return { variant: "destructive", defaultPulse: false };

    case "PRO":
    case "ENTERPRISE":
    case "VIP":
      return { variant: "purple", defaultPulse: false };

    case "INACTIVE":
    case "DRAFT":
    case "VACANT":
    case "CLOSED":
    case "CLEANING":
    case "ARCHIVED":
    default:
      return { variant: "neutral", defaultPulse: false };
  }
}

const variantStyles: Record<StatusVariant, { badge: string; dot: string }> = {
  success: {
    badge: "bg-success/12 text-[var(--success-text)] border-success/25",
    dot: "bg-success",
  },
  warning: {
    badge: "bg-warning/14 text-[var(--warning-text)] border-warning/30",
    dot: "bg-warning",
  },
  info: {
    badge: "bg-info/12 text-[var(--info-text)] border-info/25",
    dot: "bg-info",
  },
  destructive: {
    badge: "bg-destructive/12 text-[var(--destructive-text)] border-destructive/25",
    dot: "bg-destructive",
  },
  purple: {
    badge: "bg-purple-500/12 text-purple-700 dark:text-purple-300 border-purple-500/25",
    dot: "bg-purple-500",
  },
  neutral: {
    badge: "bg-surface-secondary text-muted-foreground border-border",
    dot: "bg-muted-foreground",
  },
};

export function StatusBadge({
  status,
  label,
  variant: explicitVariant,
  pulse: explicitPulse,
  size = "md",
  className,
  ...props
}: StatusBadgeProps) {
  const resolved = resolveStatusVariant(status);
  const variant = explicitVariant || resolved.variant;
  const showPulse = explicitPulse !== undefined ? explicitPulse : resolved.defaultPulse;
  const style = variantStyles[variant];

  const displayLabel =
    label ||
    status
      .replace(/_/g, " ")
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full font-semibold border tracking-wide transition-colors whitespace-nowrap",
        size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs",
        style.badge,
        className
      )}
      {...props}
    >
      <span className="relative flex h-1.5 w-1.5">
        {showPulse && (
          <span
            className={cn(
              "animate-ping absolute inline-flex h-full w-full rounded-full opacity-75",
              style.dot
            )}
          />
        )}
        <span className={cn("relative inline-flex rounded-full h-1.5 w-1.5", style.dot)} />
      </span>
      <span>{displayLabel}</span>
    </span>
  );
}
