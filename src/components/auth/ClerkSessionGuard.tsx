"use client";

import { useAuth } from "@clerk/nextjs";
import { useEffect, useRef } from "react";
import { clearRestroNexSessionClient } from "@/lib/client-auth";

/**
 * Global safety net that clears RestroNex fallback cookies if Clerk signs out
 * through any Clerk UI flow (such as UserButton or UserProfile modal).
 */
export function ClerkSessionGuard() {
  const { isLoaded, isSignedIn } = useAuth();
  const wasSignedInRef = useRef(false);

  useEffect(() => {
    if (!isLoaded) return;

    if (isSignedIn) {
      wasSignedInRef.current = true;
      return;
    }

    if (wasSignedInRef.current && !isSignedIn) {
      wasSignedInRef.current = false;
      void clearRestroNexSessionClient();
    }
  }, [isLoaded, isSignedIn]);

  return null;
}
