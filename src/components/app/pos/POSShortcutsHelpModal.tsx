"use client";

import * as React from "react";
import { X, Keyboard } from "lucide-react";

export interface POSShortcutsHelpModalProps {
  open: boolean;
  onClose: () => void;
}

export function POSShortcutsHelpModal({ open, onClose }: POSShortcutsHelpModalProps) {
  if (!open) return null;

  const shortcuts = [
    { key: "F1 or /", desc: "Focus Product Search input" },
    { key: "F2", desc: "Cycle Order Type (Dine-in / Takeaway / Delivery)" },
    { key: "F4", desc: "Hold Current Bill to queue" },
    { key: "F8", desc: "Open Discount & Coupon dialog" },
    { key: "F9", desc: "Quick Cash Checkout" },
    { key: "F10", desc: "Quick UPI QR Checkout" },
    { key: "Esc", desc: "Close any open dialog or clear search" },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-xs transition-opacity animate-in fade-in"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        className="relative z-50 w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-2xl space-y-4 animate-in zoom-in-95 duration-150"
      >
        <div className="flex items-center justify-between pb-3 border-b border-border">
          <div className="flex items-center gap-2">
            <div className="h-9 w-9 rounded-xl bg-primary/12 text-primary flex items-center justify-center shrink-0">
              <Keyboard className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-foreground">POS Keyboard Shortcuts</h2>
              <div className="text-xs text-muted-foreground">Fast cashier operations</div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl border border-border text-muted-foreground hover:text-foreground hover:bg-surface-hover transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="divide-y divide-border">
          {shortcuts.map((s) => (
            <div key={s.key} className="py-2.5 flex items-center justify-between text-xs">
              <span className="text-muted-foreground font-medium">{s.desc}</span>
              <kbd className="font-mono text-xs font-bold bg-surface-secondary border border-border px-2 py-1 rounded-lg text-foreground">
                {s.key}
              </kbd>
            </div>
          ))}
        </div>

        <div className="pt-2 text-center text-[11px] text-muted-foreground">
          Shortcuts are active when not typing inside text inputs.
        </div>
      </div>
    </div>
  );
}
