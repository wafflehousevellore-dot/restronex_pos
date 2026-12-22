"use client";

import { AuthLoading, AuthScreen, ClerkFormCard, authAppearance } from "@/components/auth/AuthScreen";
import { SignUp as ClerkSignUp } from "@clerk/nextjs";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { sanitizeNextPath } from "@/lib/security/safe-redirect";

function OwnerSignupContent() {
  const searchParams = useSearchParams();
  const next = sanitizeNextPath(searchParams.get("next"), "/checkout");

  return (
    <AuthScreen title="Create Your Restaurant Workspace" subtitle="Set up billing, kitchen and stock in one place">
      <ClerkFormCard>
        <ClerkSignUp
          routing="hash"
          signInUrl="/owner/login"
          forceRedirectUrl={next}
          fallbackRedirectUrl="/checkout"
          appearance={authAppearance}
        />
      </ClerkFormCard>
    </AuthScreen>
  );
}

export default function OwnerSignupPage() {
  return (
    <Suspense fallback={<AuthLoading title="Loading sign up..." />}>
      <OwnerSignupContent />
    </Suspense>
  );
}

