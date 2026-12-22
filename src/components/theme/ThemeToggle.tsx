"use client";

import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme, type ThemeMode } from "./ThemeProvider";
import { cn } from "@/lib/utils";

interface ThemeToggleProps {
  className?: string;
  compact?: boolean;
  /** Also save the choice elsewhere, e.g. to the signed-in user's profile. */
  onSelect?: (theme: ThemeMode) => void;
}

export function ThemeToggle({ className, compact = false, onSelect }: ThemeToggleProps) {
  const { theme, toggleTheme, mounted } = useTheme();
  const isDark = mounted ? theme === "dark" : false;

  return (
    <button
      type="button"
      onClick={() => {
        onSelect?.(isDark ? "light" : "dark");
        toggleTheme();
      }}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      title={isDark ? "Switch to light theme" : "Switch to dark theme"}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-xl border border-border bg-surface text-foreground hover:bg-surface-secondary transition-all duration-150 shadow-3d-sm active:translate-y-px cursor-pointer focus-ring",
        compact ? "h-9 w-9 p-0" : "h-9 px-3 text-xs font-semibold",
        className
      )}
    >
      {isDark ? (
        <>
          <Sun className="h-4 w-4 text-accent shrink-0" />
          {!compact && <span>Light</span>}
        </>
      ) : (
        <>
          <Moon className="h-4 w-4 text-primary shrink-0" />
          {!compact && <span>Dark</span>}
        </>
      )}
    </button>
  );
}
