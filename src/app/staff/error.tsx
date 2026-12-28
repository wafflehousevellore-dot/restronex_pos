"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePageLoadRecovery } from "@/lib/use-page-load-recovery";
import { AlertTriangle, RotateCcw, Home, LogIn } from "lucide-react";
import { AuthMessage } from "@/components/auth/AuthScreen";
import { authPrimaryButton, authSecondaryButton } from "@/components/auth/auth-styles";

export default function StaffError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const loadProblem = usePageLoadRecovery(error);

  useEffect(() => {
    console.error("[Staff Error Boundary]", error);
  }, [error]);

  return (
    <AuthMessage
      icon={<AlertTriangle />}
      title={loadProblem?.title ?? "Station Connection Notice"}
      reference={error?.digest}
      actions={
        <>
          <button type="button" onClick={() => (loadProblem ? loadProblem.reload() : reset())} className={authPrimaryButton}>
            <RotateCcw className="h-4 w-4" />
            Reload Station
          </button>
          <Link href="/staff/login" className={authSecondaryButton}>
            <LogIn className="h-4 w-4" />
            Return to Staff Login
          </Link>
          <Link href="/" className={authSecondaryButton}>
            <Home className="h-4 w-4" />
            Back to RestroNex Home
          </Link>
        </>
      }
    >
      {loadProblem?.text ?? "An unexpected error occurred while loading this staff workspace view."}
    </AuthMessage>
  );
}
