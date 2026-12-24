"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  Building2,
  ChartLine,
  CreditCard,
  FileText,
  History,
  Hourglass,
  KeyRound,
  LayoutDashboard,
  Repeat,
  Settings,
  Store,
  Tags,
  Users,
} from "lucide-react";
import { Logo } from "@/components/Logo";
import { cn } from "@/lib/utils";

const ITEMS = [
  { label: "Overview", href: "/platform", icon: LayoutDashboard },
  { label: "Organizations", href: "/platform/tenants", icon: Building2 },
  { label: "Outlets", href: "/platform/outlets", icon: Store },
  { label: "Subscriptions", href: "/platform/subscriptions", icon: Repeat },
  { label: "Lifecycle & Jobs", href: "/platform/lifecycle", icon: Hourglass },
  { label: "Plans & Pricing", href: "/platform/plans", icon: Tags },
  { label: "Payments", href: "/platform/payments", icon: CreditCard },
  { label: "Invoices", href: "/platform/invoices", icon: FileText },
  { label: "Revenue Analytics", href: "/platform/revenue", icon: ChartLine },
  { label: "Notifications", href: "/platform/notifications", icon: Bell },
  { label: "Audit Logs", href: "/platform/audit-logs", icon: History },
  { label: "Platform Staff", href: "/platform/users", icon: Users },
  { label: "Permissions", href: "/platform/permissions", icon: KeyRound },
  { label: "Platform Settings", href: "/platform/settings", icon: Settings },
];

function useActive() {
  const pathname = usePathname();
  return (href: string) => (href === "/platform" ? pathname === href : pathname.startsWith(href));
}

/** Side rail on computers. */
export function PlatformNav() {
  const isActive = useActive();

  return (
    <>
      <aside
        data-rail
        className="fixed inset-y-0 left-0 z-30 hidden w-[250px] flex-col border-r border-white/10 bg-sidebar text-sidebar-foreground lg:flex"
      >
        <div className="flex h-[68px] items-center border-b border-white/10 px-5">
          <Logo variant="dark" size="small" />
        </div>
        <nav aria-label="Super Admin" className="flex-1 space-y-0.5 overflow-y-auto p-3">
          {ITEMS.map(({ label, href, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={isActive(href) ? "page" : undefined}
              className={cn(
                "relative flex min-h-[42px] items-center gap-3 rounded-xl px-3 text-[13px] font-medium transition-colors",
                isActive(href)
                  ? "bg-primary/16 font-bold text-white before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-full before:bg-primary"
                  : "text-sidebar-foreground/75 hover:bg-white/8 hover:text-white"
              )}
            >
              <Icon className={cn("h-4 w-4 shrink-0", isActive(href) ? "text-primary" : "text-sidebar-foreground/65")} />
              {label}
            </Link>
          ))}
        </nav>
      </aside>
    </>
  );
}

/** The same links as a scrolling strip, for phones and tablets. */
export function PlatformNavStrip() {
  const isActive = useActive();
  return (
    <>
      <nav
        aria-label="Super Admin sections"
        className="flex gap-2 overflow-x-auto border-b border-border bg-surface-secondary px-4 py-2.5 [scrollbar-width:none] sm:px-6 lg:hidden"
      >
        {ITEMS.map(({ label, href }) => (
          <Link
            key={href}
            href={href}
            aria-current={isActive(href) ? "page" : undefined}
            className={cn(
              "inline-flex min-h-9 shrink-0 items-center rounded-lg px-3 text-xs font-semibold transition",
              isActive(href)
                ? "bg-primary text-primary-foreground"
                : "border border-border bg-surface text-muted-foreground hover:text-foreground"
            )}
          >
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}
