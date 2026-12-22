"use client";
import { AuthScreen, authAppearance } from "@/components/auth/AuthScreen";
import { sanitizeNextPath } from "@/lib/security/safe-redirect";
import { SignIn as ClerkSignIn } from "@clerk/nextjs";
import Link from "next/link";
import { useEffect, useState } from "react";

export default function SignInPage() {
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
    const cycle = p.get("cycle") || "MONTHLY";
    const next = sanitizeNextPath(
      p.get("next"),
      plan ? `/app/auth-callback?plan=${plan}&cycle=${cycle}` : "/app/auth-callback"
    );
    setPlanInfo({ plan: plan ? decodeURIComponent(plan) : null, cycle, next });
    if (plan) {
      document.cookie = `restronex_plan=${encodeURIComponent(
        decodeURIComponent(plan)
      )}; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax`;
    }
  }, []);

  return (
    <AuthScreen
      title="Welcome Back"
      subtitle="Sign in to your restaurant"
      notice={
        planInfo.plan && (
          <div className="rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm text-foreground">
            Your <b className="capitalize">{planInfo.plan}</b> plan ({(planInfo.cycle || "MONTHLY").toLowerCase()}) is saved for
            checkout.{" "}
            <Link href="/pricing" className="font-semibold text-primary-text underline">
              Change
            </Link>
          </div>
        )
      }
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
        routing="path"
        path="/sign-in"
        signUpUrl={`/sign-up?plan=${planInfo.plan || ""}&cycle=${planInfo.cycle || ""}&next=${encodeURIComponent(
          planInfo.next || "/app/auth-callback"
        )}`}
        forceRedirectUrl={planInfo.next || "/app/auth-callback"}
        fallbackRedirectUrl="/app/auth-callback"
        appearance={authAppearance}
      />
    </AuthScreen>
  );
}
