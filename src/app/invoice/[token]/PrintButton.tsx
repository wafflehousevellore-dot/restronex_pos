"use client";

import React from "react";
import { Printer } from "lucide-react";

export default function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-foreground bg-surface-elevated border border-border hover:bg-surface-hover rounded-xl transition cursor-pointer"
    >
      <Printer className="h-3.5 w-3.5 text-muted-foreground" />
      <span>Print</span>
    </button>
  );
}
