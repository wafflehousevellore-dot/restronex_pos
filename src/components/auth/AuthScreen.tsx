import * as React from "react";
import Link from "next/link";

/** Shared look for every sign-in and sign-up page. The form itself is always Clerk's. */
export const authAppearance = {
  options: { socialButtonsPlacement: "bottom" as const, logoPlacement: "none" as const },
  // Styled by the .auth-screen rules in globals.css
  elements: {},
};

export function AuthScreen({
  title,
  subtitle,
  notice,
  footer,
  children,
}: {
  title: string;
  subtitle: string;
  notice?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="auth-screen flex min-h-dvh flex-col items-center overflow-hidden bg-background text-foreground">
      <main className="flex w-full max-w-[420px] flex-1 flex-col px-6 pt-[max(2.5rem,env(safe-area-inset-top))]">
        <Link href="/" aria-label="RestroNex home" className="mx-auto flex flex-col items-center gap-2">
          <img src="/icon-192.png" alt="" width={72} height={72} className="h-18 w-18 rounded-2xl" />
          <span className="text-2xl font-extrabold tracking-tight">
            Restro<span className="text-primary">Nex</span>
          </span>
        </Link>

        <h1 className="mt-7 text-center text-2xl font-extrabold">{title}</h1>
        <p className="mt-1 text-center text-sm text-muted-foreground">{subtitle}</p>

        <div className="mt-6 space-y-4">
          {notice}
          <div className="flex min-h-[280px] justify-center">{children}</div>
        </div>

        {footer && <div className="mt-5 text-center text-sm text-muted-foreground">{footer}</div>}
      </main>
      <Storefront />
    </div>
  );
}

export function AuthLoading({ title }: { title: string }) {
  return (
    <div role="status" className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background text-foreground">
      <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      <p className="text-sm font-semibold">{title}</p>
    </div>
  );
}

/** Decorative night-time shopfront along the bottom edge. */
function Storefront() {
  const awning = Array.from({ length: 8 }, (_, i) => i);
  return (
    <svg
      viewBox="0 0 420 150"
      aria-hidden="true"
      className="mt-8 w-full max-w-[420px] shrink-0"
      preserveAspectRatio="xMidYMax meet"
    >
      <g className="fill-surface">
        <rect x="0" y="70" width="70" height="80" />
        <rect x="350" y="58" width="70" height="92" />
      </g>
      <g className="fill-warning" opacity="0.55">
        <rect x="14" y="84" width="12" height="14" rx="2" />
        <rect x="42" y="84" width="12" height="14" rx="2" />
        <rect x="366" y="74" width="12" height="14" rx="2" />
        <rect x="394" y="100" width="12" height="14" rx="2" />
      </g>
      <rect x="70" y="30" width="280" height="120" className="fill-surface-secondary" />
      <rect x="140" y="12" width="140" height="24" rx="6" className="fill-primary" />
      <text x="210" y="29" textAnchor="middle" fontSize="13" fontWeight="800" letterSpacing="1.5" className="fill-primary-foreground">
        RESTRONEX
      </text>
      {awning.map((i) => (
        <path
          key={i}
          d={`M${62 + i * 37} 46h37v18a18.5 12 0 0 1-37 0z`}
          className={i % 2 ? "fill-foreground" : "fill-primary"}
          opacity={i % 2 ? 0.9 : 1}
        />
      ))}
      <g className="fill-warning" opacity="0.8">
        <rect x="88" y="88" width="78" height="42" rx="4" />
        <rect x="254" y="88" width="78" height="42" rx="4" />
      </g>
      <g className="stroke-surface-secondary" strokeWidth="3">
        <path d="M127 88v42M293 88v42" />
      </g>
      <rect x="184" y="86" width="52" height="64" rx="4" className="fill-surface-elevated" />
      <rect x="191" y="93" width="38" height="34" rx="3" className="fill-warning" opacity="0.8" />
      <circle cx="227" cy="136" r="2.5" className="fill-foreground" />
      <g className="fill-success">
        <circle cx="78" cy="132" r="10" />
        <circle cx="342" cy="132" r="10" />
      </g>
      <g className="fill-surface-elevated">
        <rect x="71" y="138" width="14" height="12" rx="2" />
        <rect x="335" y="138" width="14" height="12" rx="2" />
        <rect x="0" y="147" width="420" height="3" />
      </g>
    </svg>
  );
}
