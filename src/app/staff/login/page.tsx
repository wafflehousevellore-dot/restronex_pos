"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { sanitizeNextPath } from "@/lib/security/safe-redirect";
import { SignIn as ClerkSignIn, useAuth, useClerk } from "@clerk/nextjs";
import Link from "next/link";
import { Suspense, useEffect } from "react";
import { AlertCircle, Mail, UserCheck, LogOut, ArrowRight } from "lucide-react";
import { AuthLoading, AuthScreen, authAppearance } from "@/components/auth/AuthScreen";

function StaffLoginContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { isLoaded, isSignedIn } = useAuth();
  const { signOut } = useClerk();
  const error = searchParams.get("error");
  const next = sanitizeNextPath(searchParams.get("next"), "/staff/dashboard");

  // Automatically redirect already-authenticated staff members ONLY if there is no error state
  useEffect(() => {
    if (isLoaded && isSignedIn && !error) {
      router.replace(`/staff/auth-callback?next=${encodeURIComponent(next)}`);
    }
  }, [isLoaded, isSignedIn, error, next, router]);

  if (isLoaded && isSignedIn && !error) {
    return <AuthLoading title="Opening your workspace..." />;
  }

  return (
    <AuthScreen
      title="Welcome Back, Team Member"
      subtitle="Sign in to your staff workspace"
      notice={
        <>
        {/* Informative Error Banners */}
        {error === "suspended" && (
          <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-900 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-2">
              <div>
                <p className="font-semibold">Account Access Suspended</p>
                <p className="mt-0.5 text-xs text-amber-800">
                  Your employee account is currently inactive or suspended. Please contact your restaurant owner or manager to restore access.
                </p>
              </div>
              {isSignedIn && (
                <button
                  onClick={() => signOut().then(() => router.push("/staff/login"))}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 px-3 py-1.5 rounded-lg transition"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out & Switch Account
                </button>
              )}
            </div>
          </div>
        )}

        {error === "no_membership" && (
          <div className="rounded-2xl bg-red-50 border border-red-200 p-4 text-sm text-red-900 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="space-y-3">
              <div>
                <p className="font-semibold">No Restaurant Membership Found</p>
                <p className="mt-0.5 text-xs text-red-800">
                  You are signed in, but this account is not assigned to an active restaurant staff team.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isSignedIn && (
                  <button
                    onClick={() => signOut().then(() => router.push("/staff/login"))}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-900 bg-red-100 hover:bg-red-200 px-3 py-1.5 rounded-lg transition"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out & Switch Account
                  </button>
                )}
                <Link
                  href="/app"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#16845B] bg-[#E8F5EE] hover:bg-[#D5EFE2] px-3 py-1.5 rounded-lg transition"
                >
                  Owner Portal
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          </div>
        )}

        {error === "server_error" && (
          <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-900 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Authentication Verification Notice</p>
              <p className="mt-0.5 text-xs text-amber-800">
                We encountered a temporary session verification issue. Please try signing in again below.
              </p>
            </div>
          </div>
        )}

        {error === "invitation_required" && (
          <div className="rounded-2xl bg-blue-50 border border-blue-200 p-4 text-sm text-blue-900 flex items-start gap-3">
            <UserCheck className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Invitation Required</p>
              <p className="mt-0.5 text-xs text-blue-800">
                Staff accounts cannot self-register. Please use the invitation link sent by your restaurant administrator.
              </p>
            </div>
          </div>
        )}
        </>
      }
      footer={
        <span className="flex flex-col items-center gap-3">
          <Link
            href="/staff/accept-invitation"
            className="inline-flex items-center gap-2 font-semibold text-primary-text hover:underline"
          >
            <Mail className="w-4 h-4" />
            Have an invitation link?
          </Link>
          <span>
            Restaurant owner?{" "}
            <Link href="/owner/login" className="font-semibold text-primary-text hover:underline">
              Owner sign in
            </Link>
          </span>
        </span>
      }
    >
      <ClerkSignIn
        routing="hash"
        forceRedirectUrl={`/staff/auth-callback?next=${encodeURIComponent(next)}`}
        fallbackRedirectUrl={`/staff/auth-callback?next=${encodeURIComponent(next)}`}
        appearance={{
          ...authAppearance,
          // Staff join by invitation only, so there is no "create account" link here
          elements: { ...authAppearance.elements, footerAction: "hidden" },
        }}
      />
    </AuthScreen>
  );
}

export default function StaffLoginPage() {
  return (
    <Suspense fallback={<AuthLoading title="Loading sign in..." />}>
      <StaffLoginContent />
    </Suspense>
  );
}
