"use client";
import Link from "next/link";
import { useState } from "react";
import { navLinks } from "@/lib/brand";
import { Button } from "@/components/ui/button";
import { Menu, X, ChevronDown, Building2, UtensilsCrossed } from "lucide-react";
import { Logo } from "@/components/Logo";
import InstallAppButton from "@/components/pwa/InstallAppButton";
import { ThemeToggle } from "@/components/theme/ThemeToggle";

export default function Navbar() {
  const [open, setOpen] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);

  const mobileLinks = [
    { label: "Product Overview", href: "/poss" },
    { label: "Features", href: "/features" },
    { label: "Pricing", href: "/pricing" },
    { label: "Book Demo", href: "/book-demo" },
    { label: "Contact", href: "/contact" },
    { label: "Solutions", href: "/solutions" },
  ];

  return (
    <header className="sticky top-0 z-50 w-full bg-surface/95 border-b border-border backdrop-blur-md shadow-xs">
      <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
        <div className="flex h-[68px] items-center justify-between gap-4">
          {/* Brand */}
          <Link href="/" className="flex items-center gap-2.5 shrink-0">
            <Logo variant="light" />
          </Link>

          {/* Desktop nav — centered */}
          <nav className="hidden xl:flex items-center gap-1">
            {(navLinks as any).map((link: any) =>
              link.children ? (
                <div
                  key={link.label}
                  className="relative"
                  onMouseEnter={() => setOpenDropdown(link.label)}
                  onMouseLeave={() => setOpenDropdown(null)}
                >
                  <Link
                    href={link.href}
                    className="flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-2 text-[13.5px] font-medium text-muted-foreground hover:text-foreground hover:bg-primary/12 transition-colors"
                  >
                    {link.label} <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                  </Link>
                  {openDropdown === link.label && (
                    <div className="absolute left-1/2 -translate-x-1/2 top-full pt-2">
                      <div className="w-[540px] max-h-[85vh] overflow-y-auto rounded-2xl border border-border bg-surface p-3 shadow-xl">
                        <div className="grid grid-cols-2 gap-1.5">
                          {link.children.map((c: any) => (
                            <Link
                              key={c.href}
                              href={c.href}
                              className="rounded-xl px-4 py-2.5 hover:bg-surface-hover transition-colors group"
                            >
                              <div className="text-[13px] font-semibold text-foreground group-hover:text-primary">{c.label}</div>
                              <div className="text-[11px] text-muted-foreground mt-0.5">Explore capability & workflows</div>
                            </Link>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <Link
                  key={link.href}
                  href={link.href}
                  className="whitespace-nowrap rounded-full px-2.5 py-2 text-[13.5px] font-medium text-muted-foreground hover:text-foreground hover:bg-primary/12 transition-colors"
                >
                  {link.label}
                </Link>
              )
            )}
          </nav>

          {/* Desktop CTAs */}
          <div className="hidden xl:flex items-center gap-2 shrink-0">
            <ThemeToggle compact />
            <InstallAppButton variant="navbar" />

            {/* Direct Staff Portal Link */}
            <Link
              href="/staff/login"
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-2 text-[13px] font-medium text-muted-foreground hover:text-primary hover:bg-primary/12 transition-colors"
            >
              <UtensilsCrossed className="w-3.5 h-3.5 text-primary" />
              <span>Staff Portal</span>
            </Link>

            {/* Owner Login with Dropdown */}
            <div
              className="relative"
              onMouseEnter={() => setOpenDropdown("login")}
              onMouseLeave={() => setOpenDropdown(null)}
            >
              <Link
                href="/owner/login"
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-surface px-3.5 py-2 text-[13px] font-semibold text-foreground hover:bg-surface-hover hover:border-primary transition-colors shadow-xs"
              >
                <Building2 className="w-3.5 h-3.5 text-primary" />
                <span>Owner Login</span>
                <ChevronDown className="h-3 w-3 text-muted-foreground" />
              </Link>

              {openDropdown === "login" && (
                <div className="absolute right-0 top-full pt-2 z-50">
                  <div className="w-[320px] rounded-2xl border border-border bg-surface p-2.5 shadow-xl">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground px-2.5 py-1.5">
                      Select Login Portal
                    </div>
                    <div className="space-y-1">
                      <Link
                        href="/owner/login"
                        className="flex items-start gap-3 rounded-xl p-2.5 hover:bg-surface-hover transition-colors group"
                      >
                        <div className="w-8 h-8 rounded-lg bg-primary/15 border border-primary/20 flex items-center justify-center shrink-0 text-primary">
                          <Building2 className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-[13px] font-semibold text-foreground group-hover:text-primary flex items-center justify-between">
                            <span>Restaurant Owner</span>
                            <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-primary/15 text-primary">Admin</span>
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
                            Billing, menu, outlets, staff &amp; reports
                          </div>
                        </div>
                      </Link>

                      <Link
                        href="/staff/login"
                        className="flex items-start gap-3 rounded-xl p-2.5 hover:bg-surface-hover transition-colors group"
                      >
                        <div className="w-8 h-8 rounded-lg bg-primary/15 border border-primary/20 flex items-center justify-center shrink-0 text-primary">
                          <UtensilsCrossed className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-[13px] font-semibold text-foreground group-hover:text-primary flex items-center justify-between">
                            <span>Staff Member</span>
                            <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-primary/15 text-primary">POS / KDS</span>
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
                            Fast POS billing, kitchen display &amp; tables
                          </div>
                        </div>
                      </Link>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <Link href="/get-started">
              <Button size="sm" className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground border-0 text-[13px] font-bold h-9 px-5 shadow-sm">
                Get Started
              </Button>
            </Link>
          </div>

          {/* Mobile & Tablet actions & toggle */}
          <div className="flex xl:hidden items-center gap-2">
            {/* No room next to Install App on the narrowest phones: it is in the menu there */}
            <div className="max-[399px]:hidden">
              <ThemeToggle compact />
            </div>
            <InstallAppButton variant="mobile-bar" />
            <button
              className="rounded-xl p-2.5 text-foreground hover:bg-surface-hover transition-colors"
              onClick={() => setOpen(!open)}
              aria-label="Toggle menu"
            >
              {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile drawer */}
      {open && (
        <div className="xl:hidden bg-surface border-t border-border shadow-lg">
          <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8 py-6">
            <nav className="flex flex-col divide-y divide-border">
              {mobileLinks.map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  onClick={() => setOpen(false)}
                  className="py-4 text-[15px] font-medium text-foreground hover:text-primary transition-colors flex items-center justify-between"
                >
                  {l.label}
                  <span className="text-muted-foreground">›</span>
                </Link>
              ))}
            </nav>
            <div className="mt-6 flex flex-col gap-2.5 pt-4 border-t border-border">
              <div className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider px-1">
                Sign In to Workspace
              </div>
              <Link
                href="/owner/login"
                onClick={() => setOpen(false)}
                className="w-full flex items-center justify-between rounded-2xl border border-border bg-surface p-3.5 text-[14px] font-semibold text-foreground hover:border-primary transition shadow-xs"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-primary/15 border border-primary/20 flex items-center justify-center text-primary shrink-0">
                    <Building2 className="w-4 h-4" />
                  </div>
                  <div className="text-left">
                    <div className="text-[13px] font-semibold text-foreground">Restaurant Owner Login</div>
                    <div className="text-[11px] text-muted-foreground">Admin &amp; Business Management</div>
                  </div>
                </div>
                <span className="text-xs text-muted-foreground">Admin →</span>
              </Link>
              <Link
                href="/staff/login"
                onClick={() => setOpen(false)}
                className="w-full flex items-center justify-between rounded-2xl border border-border bg-background p-3.5 text-[14px] font-semibold text-foreground hover:border-primary transition shadow-xs"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-primary/15 border border-primary/20 flex items-center justify-center text-primary shrink-0">
                    <UtensilsCrossed className="w-4 h-4" />
                  </div>
                  <div className="text-left">
                    <div className="text-[13px] font-semibold text-foreground">Staff Portal Login</div>
                    <div className="text-[11px] text-muted-foreground">POS Terminal, Kitchen &amp; Tables</div>
                  </div>
                </div>
                <span className="text-xs text-muted-foreground">POS / KDS →</span>
              </Link>
              <Link
                href="/get-started"
                onClick={() => setOpen(false)}
                className="w-full text-center rounded-full bg-primary py-3 text-[14px] font-bold text-primary-foreground shadow-sm mt-1"
              >
                Get Started Free
              </Link>
              <InstallAppButton variant="drawer" onAction={() => setOpen(false)} />
              <div className="min-[400px]:hidden">
                <ThemeToggle />
              </div>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
