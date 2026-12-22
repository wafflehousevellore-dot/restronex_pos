"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { Logo } from "@/components/Logo";
import {
  LayoutDashboard,
  ShoppingCart,
  FileText,
  ChefHat,
  Table2,
  Box,
  User,
  Bell,
  LogOut,
  Menu,
  X,
  Store,
  ShieldCheck,
} from "lucide-react";
import { useClerk } from "@clerk/nextjs";
import { clearRestroNexSessionClient } from "@/lib/client-auth";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { MobileBottomNav } from "@/components/app/MobileBottomNav";

interface StaffShellProps {
  children: React.ReactNode;
  user: {
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
  };
  membership: {
    id: string;
    role: string;
    permissions: string[];
    tenant: {
      id: string;
      name: string;
    };
    authorizedOutlets: {
      id: string;
      name: string;
    }[];
  };
  activeOutletId?: string | null;
  allMemberships?: {
    id: string;
    role: string;
    tenant: {
      id: string;
      name: string;
    };
  }[];
}

export function StaffShell({
  children,
  user,
  membership,
  activeOutletId,
  allMemberships = [],
}: StaffShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { signOut } = useClerk();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [switchingOutlet, setSwitchingOutlet] = useState(false);
  const [switchingOrg, setSwitchingOrg] = useState(false);

  const permissions = membership.permissions || [];
  const isOwner = membership.role === "OWNER";

  // Build permitted navigation items
  const navItems = [
    { label: "Dashboard", href: "/staff/dashboard", icon: LayoutDashboard, show: true },
    {
      label: "POS Billing",
      href: "/staff/pos",
      icon: ShoppingCart,
      show: isOwner || permissions.includes("pos.view"),
    },
    {
      label: "Live Orders",
      href: "/staff/orders",
      icon: FileText,
      show: isOwner || permissions.includes("orders.view"),
    },
    {
      label: "Kitchen (KDS)",
      href: "/staff/kitchen",
      icon: ChefHat,
      show: isOwner || permissions.includes("kitchen.view"),
    },
    {
      label: "Tables & Floor",
      href: "/staff/tables",
      icon: Table2,
      show: isOwner || permissions.includes("tables.view"),
    },
    {
      label: "Inventory",
      href: "/staff/inventory",
      icon: Box,
      show: isOwner || permissions.includes("inventory.view"),
    },
    { label: "Notifications", href: "/staff/notifications", icon: Bell, show: true },
    { label: "My Profile", href: "/staff/profile", icon: User, show: true },
  ].filter((item) => item.show);

  const bottomNavItems = [
    { label: "Home", href: "/staff/dashboard" },
    { label: "POS", href: "/staff/pos" },
    { label: "Orders", href: "/staff/orders" },
    { label: "Inventory", href: "/staff/inventory" },
  ].flatMap((tab) => {
    const allowed = navItems.find((item) => item.href === tab.href);
    return allowed ? [{ ...tab, icon: allowed.icon }] : [];
  });

  const activeOutlet =
    membership.authorizedOutlets.find((o) => o.id === activeOutletId) ||
    membership.authorizedOutlets[0];

  async function handleOutletSwitch(outletId: string) {
    setSwitchingOutlet(true);
    document.cookie = `restronex_outlet=${outletId}; path=/; max-age=2592000; SameSite=Lax`;
    router.refresh();
    setSwitchingOutlet(false);
  }

  async function handleOrgSwitch(orgId: string) {
    setSwitchingOrg(true);
    document.cookie = `restronex_org=${orgId}; path=/; max-age=2592000; SameSite=Lax`;
    router.push("/staff/dashboard");
    router.refresh();
  }

  async function handleSignOut() {
    await clearRestroNexSessionClient();
    await signOut({ redirectUrl: "/staff/login" });
  }

  return (
    <div className="min-h-screen bg-background flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-40 bg-surface border-b border-border shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Brand & Organization */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="lg:hidden p-2 rounded-xl text-muted-foreground hover:bg-surface-secondary"
              aria-label="Toggle Navigation"
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>

            <Link href="/staff/dashboard" className="flex items-center gap-2.5">
              <Logo showText={false} size="small" />
              <div>
                <span className="font-extrabold text-base tracking-tight text-foreground flex items-center gap-1.5">
                  RestroNex <span className="max-[380px]:hidden text-xs font-semibold px-2 py-0.5 rounded-md bg-primary/15 text-primary">STAFF</span>
                </span>
                <p className="text-[11px] text-muted-foreground truncate max-w-[110px] sm:max-w-[200px]">
                  {membership.tenant.name}
                </p>
              </div>
            </Link>
          </div>

          {/* Context Switchers & Navigation */}
          <div className="flex items-center gap-2 sm:gap-3">
            <ThemeToggle compact />
            {/* Multi-Org Switcher */}
            {allMemberships.length > 1 && (
              <div className="relative">
                <select
                  value={membership.tenant.id}
                  onChange={(e) => handleOrgSwitch(e.target.value)}
                  disabled={switchingOrg}
                  className="text-xs bg-background border border-border rounded-xl px-2.5 py-1.5 text-foreground font-medium focus:ring-1 focus:ring-primary outline-none"
                >
                  {allMemberships.map((m) => (
                    <option key={m.tenant.id} value={m.tenant.id}>
                      {m.tenant.name} ({m.role})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Authorized Outlet Selector */}
            {membership.authorizedOutlets.length > 1 ? (
              <div className="flex items-center gap-1 bg-surface-secondary rounded-xl px-2.5 py-1.5 border border-border">
                <Store className="w-3.5 h-3.5 text-primary" />
                <select
                  value={activeOutlet?.id || ""}
                  onChange={(e) => handleOutletSwitch(e.target.value)}
                  disabled={switchingOutlet}
                  className="text-xs bg-transparent text-foreground font-semibold focus:outline-none cursor-pointer"
                >
                  {membership.authorizedOutlets.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : activeOutlet ? (
              <div className="hidden sm:flex items-center gap-1.5 bg-surface-secondary rounded-xl px-2.5 py-1 text-xs text-foreground font-medium border border-border">
                <Store className="w-3.5 h-3.5 text-primary" />
                <span>{activeOutlet.name}</span>
              </div>
            ) : null}

            {/* Role Badge */}
            <span className="hidden md:inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-primary/15 text-primary border border-primary/20">
              <ShieldCheck className="w-3.5 h-3.5" />
              {membership.role}
            </span>

            {/* User Profile & Sign Out */}
            <div className="flex items-center gap-2 sm:pl-2 sm:border-l border-border">
              <div className="text-right hidden sm:block">
                <p className="text-xs font-bold text-foreground leading-tight">
                  {user.name}
                </p>
                <p className="text-[11px] text-muted-foreground">{user.email}</p>
              </div>

              <button
                onClick={handleSignOut}
                className="p-2 rounded-xl text-muted-foreground hover:text-destructive hover:bg-destructive/18 transition"
                title="Sign out of staff workspace"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Desktop Navigation Links */}
        <nav className="hidden lg:flex border-t border-border bg-surface-secondary">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex gap-1 py-1.5 w-full">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href || pathname.startsWith(item.href + "/");
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                    active
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:bg-primary/15 hover:text-primary"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </Link>
              );
            })}
          </div>
        </nav>

        {/* Mobile Navigation Dropdown */}
        {mobileMenuOpen && (
          <nav className="lg:hidden border-t border-border bg-surface p-4 space-y-1 shadow-lg">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href || pathname.startsWith(item.href + "/");
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold transition ${
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-surface-elevated"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        )}
      </header>

      {/* Main Page Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 pb-24 lg:pb-8">
        {children}
      </main>

      <MobileBottomNav
        items={bottomNavItems}
        onOpenDrawer={() => {
          setMobileMenuOpen(true);
          window.scrollTo({ top: 0 });
        }}
      />
    </div>
  );
}
