"use client";

import { useEffect } from "react";
import Link from "next/link";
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
  useEffect(() => {
    console.error("[Staff Error Boundary]", error);
  }, [error]);

  return (
    <AuthMessage
      icon={<AlertTriangle />}
      title="Station Connection Notice"
      reference={error?.digest}
      actions={
        <>
          <button type="button" onClick={() => reset()} className={authPrimaryButton}>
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
      An unexpected error occurred while loading this staff workspace view.
    </AuthMessage>
  );
}
