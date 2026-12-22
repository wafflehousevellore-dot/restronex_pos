export const dynamic = "force-dynamic";
import { getPlatformAdminSession } from "@/lib/platform-auth";
import { PLATFORM_ROLE_DESCRIPTIONS, PlatformRole } from "@/lib/platform-roles";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Logo } from "@/components/Logo";
import { UserButton } from "@clerk/nextjs";
import PlatformVerificationGate from "./PlatformVerificationGate";
import { PlatformNav, PlatformNavStrip } from "./PlatformNav";

export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const authResult = await getPlatformAdminSession();

  if (!authResult.authorized && "reason" in authResult) {
    if (authResult.reason === "UNAUTHENTICATED") {
      redirect("/sign-in?next=/platform");
    }
    if (
      authResult.reason === "TOTP_REQUIRED" ||
      authResult.reason === "MFA_REQUIRED" ||
      authResult.reason === "REVERIFICATION_REQUIRED"
    ) {
      return (
        <PlatformVerificationGate
          reason={authResult.reason}
          message={authResult.message}
          requireMfaLevel={authResult.reason === "MFA_REQUIRED"}
        />
      );
    }
    redirect("/app/dashboard");
  }
  if (!("user" in authResult)) {
    redirect("/sign-in?next=/platform");
  }

  const roleMeta = PLATFORM_ROLE_DESCRIPTIONS[authResult.user.role as PlatformRole] || {
    label: authResult.user.role,
    badgeColor: "bg-primary text-primary-foreground",
  };

  return (
    <div className="min-h-screen bg-background text-foreground lg:pl-[250px]">
      <PlatformNav />
      <header className="sticky top-0 z-20 flex h-[68px] items-center justify-between gap-3 border-b border-border bg-background/95 px-4 backdrop-blur-md sm:px-6 lg:px-8">
        <Link href="/platform" className="flex min-w-0 items-center gap-2.5">
          <span className="lg:hidden">
            <Logo showText={false} size="small" />
          </span>
          <span className="truncate text-sm font-bold">
            RestroNex <span className="text-primary">Control Center</span>
          </span>
          <span className="hidden rounded-lg bg-primary/14 px-2.5 py-1 text-[11px] font-bold text-primary sm:inline">
            {roleMeta.label.toUpperCase()}
          </span>
        </Link>
        <div className="flex shrink-0 items-center gap-3">
          <Link
            href="/app/dashboard"
            className="hidden h-9 items-center rounded-xl border border-border bg-surface-elevated px-4 text-xs font-semibold transition hover:bg-surface-hover sm:inline-flex"
          >
            Restaurant Workspace →
          </Link>
          <UserButton />
        </div>
      </header>
      <PlatformNavStrip />

      {!authResult.mfaEnrolled && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-warning/30 bg-warning/10 px-4 py-2.5 text-xs sm:px-6 lg:px-8">
          <span>
            <strong>Security Recommendation:</strong> Enroll in Free RestroNex 2FA / TOTP Authenticator to protect your Platform Admin account.
          </span>
          <Link
            href="/platform/settings"
            className="inline-flex h-8 items-center rounded-lg bg-primary px-3 font-semibold text-primary-foreground transition hover:bg-primary-hover"
          >
            Setup 2FA Now
          </Link>
        </div>
      )}

      <main className="mx-auto max-w-[1500px] px-4 py-6 pb-28 sm:px-6 lg:px-8 lg:pb-10">{children}</main>
    </div>
  );
}
