"use client";

import { AuthLoading, AuthScreen, ClerkFormCard, authAppearance } from "@/components/auth/AuthScreen";
import { sanitizeNextPath } from "@/lib/security/safe-redirect";
import { SignIn as ClerkSignIn, useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { Suspense, useEffect } from "react";

function OwnerLoginContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { isLoaded, isSignedIn } = useAuth();
  const next = sanitizeNextPath(searchParams.get("next"), "/app/auth-callback");

  // Automatically redirect already-authenticated owners to their dashboard
  useEffect(() => {
    if (isLoaded && isSignedIn) {
      router.replace(next);
    }
  }, [isLoaded, isSignedIn, next, router]);

  if (isLoaded && isSignedIn) {
    return <AuthLoading title="Opening your restaurant..." />;
  }

  return (
    <AuthScreen
      title="Welcome Back"
      subtitle="Sign in to your restaurant"
      footer={
        <>
          Kitchen or restaurant staff?{" "}
          <Link href="/staff/login" className="font-semibold text-primary hover:underline">
            Staff sign in
          </Link>
        </>
      }
    >
      <ClerkFormCard>
        <ClerkSignIn
          routing="hash"
          signUpUrl="/owner/signup"
          forceRedirectUrl={next}
          fallbackRedirectUrl="/app/auth-callback"
          appearance={authAppearance}
        />
      </ClerkFormCard>
    </AuthScreen>
  );
}

export default function OwnerLoginPage() {
  return (
    <Suspense fallback={<AuthLoading title="Loading sign in..." />}>
      <OwnerLoginContent />
    </Suspense>
  );
}
