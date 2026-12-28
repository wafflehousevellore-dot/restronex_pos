"use client";

import { useEffect } from "react";
import { AlertCircle, RefreshCw, Home } from "lucide-react";
import Link from "next/link";
import { usePageLoadRecovery } from "@/lib/use-page-load-recovery";

export default function AppErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const loadProblem = usePageLoadRecovery(error);

  useEffect(() => {
    console.error("[RestroNex App Error]", error);
  }, [error]);

  return (
    <div className="min-h-[60vh] flex items-center justify-center p-6 text-foreground">
      <div className="max-w-md w-full bg-surface border border-border rounded-2xl p-8 text-center space-y-4 shadow-sm">
        <div className="h-14 w-14 rounded-2xl bg-warning/10 text-warning grid place-items-center mx-auto text-2xl font-bold shrink-0">
          <AlertCircle className="h-7 w-7 text-warning" />
        </div>
        <h2 className="text-xl font-extrabold text-foreground">{loadProblem?.title ?? "Something Went Wrong"}</h2>
        <p className="text-sm text-muted-foreground leading-relaxed break-words" role={loadProblem ? "status" : undefined}>
          {loadProblem?.text || error?.message || "An unexpected error occurred while loading this section."}
        </p>
        <div className="pt-2 flex items-center justify-center gap-3">
          <button
            onClick={() => (loadProblem ? loadProblem.reload() : reset())}
            className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground px-5 py-2.5 text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" /> {loadProblem ? "Reload" : "Try Again"}
          </button>
          <Link
            href="/app/dashboard"
            className="rounded-xl border border-border bg-surface-elevated hover:bg-surface-hover text-foreground px-5 py-2.5 text-xs font-semibold transition shadow-xs flex items-center gap-1.5"
          >
            <Home className="h-3.5 w-3.5" /> Back to Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}

