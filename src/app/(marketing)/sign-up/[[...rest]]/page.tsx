"use client";
import { AuthNotice, AuthScreen, ClerkFormCard, authAppearance } from "@/components/auth/AuthScreen";
import { sanitizeNextPath } from "@/lib/security/safe-redirect";
import { SignUp as ClerkSignUp } from "@clerk/nextjs";
import Link from "next/link";
import { useEffect, useState } from "react";

export default function SignUpPage() {
  const [planInfo, setPlanInfo] = useState<{ plan: string | null; cycle: string | null; next: string | null }>({
    plan: null,
    cycle: null,
    next: null,
  });

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const plan =
      p.get("plan") ||
      document.cookie.split("; ").find((s) => s.startsWith("restronex_plan="))?.split("=")[1] ||
      localStorage.getItem("restronex_plan");
    const cycle =
      p.get("cycle") ||
      document.cookie.split("; ").find((s) => s.startsWith("restronex_cycle="))?.split("=")[1] ||
      "MONTHLY";
    const next = sanitizeNextPath(
      p.get("next"),
      plan ? `/app/auth-callback?plan=${plan}&cycle=${cycle}` : "/app/auth-callback"
    );
    setPlanInfo({ plan: plan ? decodeURIComponent(plan) : null, cycle, next });
    if (plan) {
      document.cookie = `restronex_plan=${encodeURIComponent(
        decodeURIComponent(plan)
      )}; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax`;
      document.cookie = `restronex_cycle=${cycle}; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax`;
    }
  }, []);

  return (
    <AuthScreen
      title="Create your RestroNex account"
      subtitle="Set up billing, kitchen and stock for your restaurant."
      notice={
        planInfo.plan && (
          <AuthNotice tone="info" title="Your plan is saved for checkout">
            <b className="capitalize text-foreground">{planInfo.plan}</b>, {(planInfo.cycle || "MONTHLY").toLowerCase()}.{" "}
            <Link href="/pricing" className="font-semibold text-primary underline">
              Change
            </Link>
          </AuthNotice>
        )
      }
      footer={
        <>
          Joining as kitchen or restaurant staff?{" "}
          <Link href="/staff/accept-invitation" className="font-semibold text-primary hover:underline">
            Use your invitation
          </Link>
        </>
      }
    >
      <ClerkFormCard>
        <ClerkSignUp
          routing="path"
          path="/sign-up"
          signInUrl={`/sign-in?plan=${planInfo.plan || ""}&cycle=${planInfo.cycle || ""}&next=${encodeURIComponent(
            planInfo.next || "/app/auth-callback"
          )}`}
          forceRedirectUrl={planInfo.next || "/app/auth-callback"}
          fallbackRedirectUrl="/app/auth-callback"
          appearance={authAppearance}
        />
      </ClerkFormCard>
    </AuthScreen>
  );
}
