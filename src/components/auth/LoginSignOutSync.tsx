"use client";

import { useAuth, useClerk } from "@clerk/nextjs";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { clearRestroNexSessionClient } from "@/lib/client-auth";

/**
 * Completes deterministic server-side RestroNex cookie cleanup when Clerk
 * redirects to /login?action=signout after sign-out.
 */
export function LoginSignOutSync() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { isLoaded, isSignedIn } = useAuth();
  const { signOut } = useClerk();
  const handledRef = useRef(false);

  const isSignOutAction = searchParams.get("action") === "signout";

  useEffect(() => {
    if (!isSignOutAction || !isLoaded || handledRef.current) return;
    handledRef.current = true;

    let cancelled = false;
    (async () => {
      await clearRestroNexSessionClient();
      if (isSignedIn) {
        await signOut().catch(() => null);
      }
      if (!cancelled) {
        router.replace("/login");
        router.refresh();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isSignOutAction, isLoaded, isSignedIn, signOut, router]);

  return null;
}
