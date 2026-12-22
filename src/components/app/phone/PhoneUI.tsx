"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** Building blocks shared by the phone layouts of Home, POS, Orders and Inventory (below `md`). */

export const phoneIconButton =
  "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-foreground transition active:scale-95 cursor-pointer";

interface PhoneSelectProps {
  value: string;
  options: { id: string; name: string }[];
  onChange: (id: string) => void;
  label: string;
  className?: string;
}

/** Compact "Main Branch ▾" picker. With nothing to choose between, it is plain text. */
export function PhoneSelect({ value, options, onChange, label, className }: PhoneSelectProps) {
  const current = options.find((o) => o.id === value) ?? options[0];
  if (!current) return null;
  if (options.length === 1) {
    return <span className={cn("block truncate text-xs text-muted-foreground", className)}>{current.name}</span>;
  }
  return (
    <span className={cn("relative inline-flex max-w-full items-center gap-1 text-xs text-muted-foreground", className)}>
      <span className="truncate">{current.name}</span>
      <ChevronDown className="h-3.5 w-3.5 shrink-0" />
      <select
        aria-label={label}
        value={current.id}
        onChange={(e) => onChange(e.target.value)}
        className="absolute -inset-y-2 inset-x-0 w-full cursor-pointer opacity-0"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </span>
  );
}

export function PhoneHeader({
  title,
  picker,
  children,
}: {
  title: string;
  picker?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 md:hidden">
      <div className="min-w-0">
        <h1 className="text-xl font-extrabold leading-tight text-foreground">{title}</h1>
        {picker}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

export interface PhoneChip {
  id: string;
  label: string;
  count?: number;
}

export function PhoneChips({
  chips,
  active,
  onSelect,
  label,
}: {
  chips: PhoneChip[];
  active: string;
  onSelect: (id: string) => void;
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="-mx-3 flex gap-2 overflow-x-auto px-3 scrollbar-none md:hidden [scrollbar-width:none]"
    >
      {chips.map((c) => (
        <button
          key={c.id}
          type="button"
          aria-pressed={active === c.id}
          onClick={() => onSelect(c.id)}
          className={cn(
            "min-h-10 shrink-0 whitespace-nowrap rounded-full px-4 text-xs font-semibold transition cursor-pointer",
            active === c.id
              ? "bg-primary text-primary-foreground"
              : "border border-border bg-surface text-muted-foreground"
          )}
        >
          {c.label}
          {c.count !== undefined && ` (${c.count})`}
        </button>
      ))}
    </div>
  );
}

const TONES = {
  success: "bg-success text-success-foreground",
  warning: "bg-warning text-warning-foreground",
  danger: "bg-destructive text-destructive-foreground",
  neutral: "bg-surface-elevated text-foreground",
};

export type PhoneTone = keyof typeof TONES;

export function PhoneBadge({ tone, children }: { tone: PhoneTone; children: React.ReactNode }) {
  return (
    <span className={cn("shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-bold", TONES[tone])}>
      {children}
    </span>
  );
}

export function PhoneEmpty({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-surface px-6 py-10 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

/** "Just now", "8 min ago", "3 hr ago", then the date. */
export function timeAgo(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} hr ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
