"use client";

import { AuthLoading, AuthScreen, authAppearance } from "@/components/auth/AuthScreen";
import { SignIn as ClerkSignIn, useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { Suspense, useEffect } from "react";

function OwnerLoginContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { isLoaded, isSignedIn } = useAuth();
  const next = searchParams.get("next") || "/app/auth-callback";

  // Automatically redirect already-authenticated owners to their dashboard
  useEffect(() => {
    if (isLoaded && isSignedIn) {
      router.replace(next.startsWith("/app") ? next : "/app/auth-callback");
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
          <Link href="/staff/login" className="font-semibold text-primary-text hover:underline">
            Staff sign in
          </Link>
        </>
      }
    >
      <ClerkSignIn
        routing="hash"
        signUpUrl="/owner/signup"
        forceRedirectUrl={next}
        fallbackRedirectUrl="/app/auth-callback"
        appearance={authAppearance}
      />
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
