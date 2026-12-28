"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePageLoadRecovery } from "@/lib/use-page-load-recovery";
import { AlertTriangle, RotateCcw, Home } from "lucide-react";
import { AuthMessage } from "@/components/auth/AuthScreen";
import { authPrimaryButton, authSecondaryButton } from "@/components/auth/auth-styles";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const loadProblem = usePageLoadRecovery(error);

  useEffect(() => {
    console.error("[Global Error Boundary]", error);
  }, [error]);

  return (
    <AuthMessage
      icon={<AlertTriangle />}
      title={loadProblem?.title ?? "Application Notice"}
      reference={error?.digest}
      actions={
        <>
          <button type="button" onClick={() => (loadProblem ? loadProblem.reload() : reset())} className={authPrimaryButton}>
            <RotateCcw className="h-4 w-4" />
            Reload Page
          </button>
          <Link href="/" className={authSecondaryButton}>
            <Home className="h-4 w-4" />
            Return to Home
          </Link>
        </>
      }
    >
      {loadProblem?.text ?? "A temporary service issue occurred while loading this page."}
    </AuthMessage>
  );
}
