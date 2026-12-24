"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { sanitizeNextPath } from "@/lib/security/safe-redirect";
import { SignIn as ClerkSignIn, useAuth, useClerk } from "@clerk/nextjs";
import Link from "next/link";
import { Suspense, useEffect } from "react";
import { Mail, LogOut, ArrowRight } from "lucide-react";
import { AuthLoading, AuthNotice, AuthScreen, ClerkFormCard, authAppearance } from "@/components/auth/AuthScreen";
import { authSecondaryButton } from "@/components/auth/auth-styles";

const noticeButton = `${authSecondaryButton} min-h-10! w-auto!`;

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

  const switchAccount = (
    <button type="button" onClick={() => signOut().then(() => router.push("/staff/login"))} className={noticeButton}>
      <LogOut className="h-4 w-4" />
      Sign Out & Switch Account
    </button>
  );

  return (
    <AuthScreen
      title="Welcome Back, Team Member"
      subtitle="Sign in to your staff workspace"
      notice={
        <>
          {error === "suspended" && (
            <AuthNotice tone="warning" title="Account Access Suspended" actions={isSignedIn && switchAccount}>
              Your employee account is currently inactive or suspended. Please contact your restaurant owner or manager to
              restore access.
            </AuthNotice>
          )}
          {error === "no_membership" && (
            <AuthNotice
              tone="error"
              title="No Restaurant Membership Found"
              actions={
                <>
                  {isSignedIn && switchAccount}
                  <Link href="/app" className={noticeButton}>
                    Owner Portal
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </>
              }
            >
              You are signed in, but this account is not assigned to an active restaurant staff team.
            </AuthNotice>
          )}
          {error === "server_error" && (
            <AuthNotice tone="warning" title="Authentication Verification Notice">
              We encountered a temporary session verification issue. Please try signing in again below.
            </AuthNotice>
          )}
          {error === "invitation_required" && (
            <AuthNotice tone="info" title="Invitation Required">
              Staff accounts cannot self-register. Please use the invitation link sent by your restaurant administrator.
            </AuthNotice>
          )}
        </>
      }
      footer={
        <span className="flex flex-col gap-3">
          <Link
            href="/staff/accept-invitation"
            className="inline-flex items-center gap-2 font-semibold text-primary hover:underline"
          >
            <Mail className="w-4 h-4" />
            Have an invitation link?
          </Link>
          <span>
            Restaurant owner?{" "}
            <Link href="/owner/login" className="font-semibold text-primary hover:underline">
              Owner sign in
            </Link>
          </span>
        </span>
      }
    >
      <ClerkFormCard>
        <ClerkSignIn
          routing="hash"
          forceRedirectUrl={`/staff/auth-callback?next=${encodeURIComponent(next)}`}
          fallbackRedirectUrl={`/staff/auth-callback?next=${encodeURIComponent(next)}`}
          appearance={{
            ...authAppearance,
            // Staff join by invitation only, so there is no "create account" link here
            elements: { ...authAppearance.elements, footerAction: { display: "none" } },
          }}
        />
      </ClerkFormCard>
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
