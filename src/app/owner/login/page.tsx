"use client";

import { PageShell } from "@/components/marketing/PageShell";
import { SignIn as ClerkSignIn, ClerkLoading, ClerkFailed, useAuth, useClerk } from "@clerk/nextjs";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { sanitizeOwnerRedirect } from "@/lib/redirect-safety";
import { clearRestroNexSessionClient } from "@/lib/client-auth";

function OwnerLoginContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { isLoaded, isSignedIn } = useAuth();
  const { signOut } = useClerk();
  const [isSwitching, setIsSwitching] = useState(false);

  const safeNext = sanitizeOwnerRedirect(searchParams.get("next"));
  const isSwitchRequested = searchParams.get("action") === "switch";

  const handleSwitchAccount = useCallback(async () => {
    setIsSwitching(true);
    try {
      await clearRestroNexSessionClient();
      if (isSignedIn) {
        await signOut();
      }
    } finally {
      setIsSwitching(false);
      router.replace("/owner/login");
      router.refresh();
    }
  }, [isSignedIn, router, signOut]);

  useEffect(() => {
    if (!isLoaded) return;

    if (isSwitchRequested) {
      void handleSwitchAccount();
      return;
    }

    if (isSignedIn && !isSwitching) {
      router.replace(safeNext);
    }
  }, [isLoaded, isSignedIn, isSwitchRequested, isSwitching, safeNext, router, handleSwitchAccount]);

  if (isLoaded && (isSwitchRequested || isSwitching)) {
    return (
      <PageShell
        title="Restaurant Owner Portal"
        subtitle="Sign in to manage your restaurant, subscriptions, outlets, and staff."
        badge="RestroNex • Owner Login"
      >
        <div className="max-w-md mx-auto text-center py-12">
          <div className="w-12 h-12 border-4 border-[#16845B] border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <h2 className="text-lg font-bold text-[#0F1E19]">Signing out current session...</h2>
          <p className="text-xs text-[#4A5D55] mt-1">Preparing clean owner sign-in</p>
        </div>
      </PageShell>
    );
  }

  if (isLoaded && isSignedIn) {
    return (
      <PageShell
        title="Restaurant Owner Portal"
        subtitle="Sign in to manage your restaurant, subscriptions, outlets, and staff."
        badge="RestroNex • Owner Login"
      >
        <div className="max-w-md mx-auto text-center py-12">
          <div className="w-12 h-12 border-4 border-[#16845B] border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <h2 className="text-lg font-bold text-[#0F1E19]">Redirecting to Owner Workspace...</h2>
          <p className="text-xs text-[#4A5D55] mt-1">Resolving your restaurant business dashboard</p>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell
      title="Restaurant Owner Portal"
      subtitle="Sign in to manage your restaurant, subscriptions, outlets, and staff."
      badge="RestroNex • Owner Login"
    >
      <div className="max-w-md mx-auto">
        <div className="bg-white py-8 px-4 shadow-xl shadow-black/5 rounded-3xl sm:px-10 border border-[#E3EBE6]">
          <div className="flex flex-col items-center justify-center min-h-[260px]">
            <ClerkLoading>
              <div className="py-10 text-center space-y-3">
                <div className="w-8 h-8 border-3 border-[#16845B] border-t-transparent rounded-full animate-spin mx-auto" />
                <p className="text-xs font-medium text-[#4A5D55]">Loading secure owner sign-in...</p>
              </div>
            </ClerkLoading>
            <ClerkFailed>
              <div className="w-full rounded-2xl bg-amber-50 border border-amber-200 p-4 text-center space-y-3">
                <p className="text-sm font-semibold text-amber-900">Unable to load sign-in service</p>
                <p className="text-xs text-amber-800">
                  Please check your internet connection or disable ad/script blockers for Clerk authentication, then retry.
                </p>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center justify-center rounded-xl bg-[#16845B] hover:bg-[#126B49] px-4 py-2 text-xs font-semibold text-white transition"
                >
                  Retry Loading Sign-In
                </button>
              </div>
            </ClerkFailed>
            <ClerkSignIn
              routing="hash"
              signUpUrl="/owner/signup"
              forceRedirectUrl={safeNext}
              fallbackRedirectUrl="/app/auth-callback"
              appearance={{
                elements: {
                  card: "shadow-none border-0 p-0 w-full",
                  formButtonPrimary:
                    "bg-[#16845B] hover:bg-[#126B49] text-white font-semibold py-2.5 px-4 rounded-xl transition duration-150",
                  formFieldInput:
                    "rounded-xl border-[#D2DFD8] focus:border-[#16845B] focus:ring-[#16845B]",
                },
              }}
            />
          </div>

          <div className="mt-6 pt-4 border-t border-[#EEF3F0] text-center space-y-2">
            <p className="text-xs text-[#6F8279]">
              Are you a kitchen employee or restaurant staff?{" "}
              <Link
                href="/staff/login"
                className="font-semibold text-[#16845B] hover:underline"
              >
                Staff Login Here
              </Link>
            </p>
          </div>
        </div>
      </div>
    </PageShell>
  );
}

export default function OwnerLoginPage() {
  return (
    <Suspense fallback={<div className="min-h-[50vh] flex items-center justify-center text-sm text-[#4A5D55]">Loading owner login...</div>}>
      <OwnerLoginContent />
    </Suspense>
  );
}
