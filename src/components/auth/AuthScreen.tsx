"use client";

import * as React from "react";
import Link from "next/link";
import { ClerkFailed, ClerkLoading } from "@clerk/nextjs";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { authSecondaryButton } from "./auth-styles";

/** Shared look for every sign-in and sign-up page. The form itself is always Clerk's. */
export const authAppearance = {
  options: { socialButtonsPlacement: "bottom" as const, logoPlacement: "none" as const },
  // Styled by the .auth-screen rules in globals.css
  elements: {},
};

const NOTICE = {
  error: { icon: AlertCircle, box: "border-destructive/40 bg-destructive/12", tint: "text-destructive" },
  warning: { icon: AlertTriangle, box: "border-warning/40 bg-warning/10", tint: "text-warning" },
  info: { icon: Info, box: "border-info/40 bg-info/12", tint: "text-info" },
  success: { icon: CheckCircle2, box: "border-success/40 bg-success/10", tint: "text-success" },
};

export function AuthNotice({
  tone,
  title,
  children,
  actions,
}: {
  tone: keyof typeof NOTICE;
  title: string;
  children?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const { icon: Icon, box, tint } = NOTICE[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={cn("flex items-start gap-3 rounded-xl border p-4 text-left", box)}>
      <Icon className={cn("mt-0.5 h-5 w-5 shrink-0", tint)} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        {children && <div className="mt-1 text-sm leading-relaxed text-muted-foreground">{children}</div>}
        {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}

function BrandMark({ className }: { className?: string }) {
  return (
    <Link href="/" aria-label="RestroNex home" className={cn("inline-flex items-center gap-3", className)}>
      <img src="/icon-192.png" alt="" width={44} height={44} className="h-11 w-11 rounded-xl" />
      <span className="text-xl font-extrabold tracking-tight">
        Restro<span className="text-primary">Nex</span>
      </span>
    </Link>
  );
}

/** Two columns on a computer (brand, then the form); just the form on a phone. */
export function AuthScreen({
  title,
  subtitle,
  notice,
  footer,
  children,
  wide = false,
}: {
  title: string;
  subtitle?: React.ReactNode;
  notice?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="auth-screen grid min-h-dvh bg-background text-foreground lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <BrandPanel />
      <main className="flex min-w-0 flex-col items-center px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.75rem,env(safe-area-inset-top))] sm:px-8 lg:justify-center lg:py-12">
        <div className={cn("w-full", wide ? "max-w-2xl" : "max-w-[440px]")}>
          <BrandMark className="mb-7 lg:hidden" />
          <h1 className="text-[26px] font-extrabold leading-tight tracking-tight sm:text-3xl">{title}</h1>
          {subtitle && <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{subtitle}</p>}
          <div className="mt-6 space-y-4">
            {notice}
            {children}
          </div>
          {footer && <div className="mt-6 text-sm text-muted-foreground">{footer}</div>}
        </div>
      </main>
    </div>
  );
}

/** Card around a Clerk form, with its own loading and "could not load" states. */
export function ClerkFormCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-[300px] rounded-2xl border border-border bg-surface p-4 sm:p-6">
      <ClerkLoading>
        <div role="status" aria-label="Loading the secure form" className="animate-pulse space-y-5 p-1">
          <div className="h-4 w-28 rounded bg-surface-hover" />
          <div className="h-12 rounded-xl bg-surface-secondary" />
          <div className="h-12 rounded-xl bg-primary/30" />
          <div className="mx-auto h-4 w-40 rounded bg-surface-hover" />
          <div className="h-12 rounded-xl bg-surface-elevated" />
        </div>
      </ClerkLoading>
      <ClerkFailed>
        <AuthNotice
          tone="error"
          title="The secure form could not load"
          actions={
            <button type="button" onClick={() => window.location.reload()} className={`${authSecondaryButton} min-h-10! w-auto!`}>
              <RotateCcw className="h-4 w-4" /> Try again
            </button>
          }
        >
          Check your internet connection, then try again. An ad blocker can also stop it.
        </AuthNotice>
      </ClerkFailed>
      {children}
    </div>
  );
}

export function AuthLoading({ title }: { title: string }) {
  return (
    <div role="status" className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-background text-foreground">
      <img src="/icon-192.png" alt="" width={56} height={56} className="h-14 w-14 rounded-2xl" />
      <div className="h-1 w-32 overflow-hidden rounded-full bg-surface-elevated">
        <div className="h-full w-1/2 animate-pulse rounded-full bg-primary" />
      </div>
      <p className="text-sm font-semibold">{title}</p>
    </div>
  );
}

/** Full-page message for errors and dead ends. */
export function AuthMessage({
  icon,
  title,
  children,
  reference,
  actions,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
  reference?: string;
  actions: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-7 bg-background px-4 py-10 text-foreground">
      <BrandMark />
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-6 text-center sm:p-8">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-warning/12 text-warning [&>svg]:h-7 [&>svg]:w-7 shrink-0">
          {icon}
        </span>
        <h1 className="mt-5 text-xl font-bold">{title}</h1>
        <div className="mt-2 text-sm leading-relaxed text-muted-foreground">{children}</div>
        {reference && <p className="mt-2 font-mono text-xs text-muted-foreground">Reference: {reference}</p>}
        <div className="mt-6 flex flex-col gap-3">{actions}</div>
      </div>
    </div>
  );
}

const TICKETS = [
  { table: "Table 4", items: "2 Paneer Tikka, 4 Garlic Naan", state: "Preparing", tone: "bg-warning/15 text-warning" },
  { table: "Takeaway", items: "1 Veg Biryani, 1 Raita", state: "Ready", tone: "bg-success/15 text-success" },
  { table: "Table 9", items: "1 Butter Chicken, 2 Butter Roti", state: "New", tone: "bg-info/20 text-info" },
];

function BrandPanel() {
  return (
    <aside className="relative hidden overflow-hidden border-r border-border bg-surface-secondary lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
      <BrandMark className="self-start" />
      <div className="max-w-md">
        <p className="text-4xl font-extrabold leading-[1.1] tracking-tight xl:text-[44px]">
          Billing, kitchen and stock, all in step.
        </p>
        <p className="mt-4 text-base leading-relaxed text-muted-foreground">
          One place for every order your restaurant takes, from the counter to the kitchen screen.
        </p>
        <div aria-hidden="true" className="mt-10 rounded-2xl border border-border bg-surface p-2 shadow-3d-lg">
          {TICKETS.map((t, i) => (
            <div key={t.table} className={cn("flex items-center gap-4 px-4 py-3.5", i > 0 && "border-t border-border")}>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold">{t.table}</div>
                <div className="truncate text-sm text-muted-foreground">{t.items}</div>
              </div>
              <span className={cn("rounded-lg px-2.5 py-1 text-xs font-bold", t.tone)}>{t.state}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="h-1 w-16 rounded-full bg-primary" />
    </aside>
  );
}
