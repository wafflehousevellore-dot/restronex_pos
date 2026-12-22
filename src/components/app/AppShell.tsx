"use client";

import * as React from "react";
import Link from "next/link";
import { AppSidebar } from "./AppSidebar";
import { AppHeader } from "./AppHeader";
import { MobileBottomNav } from "./MobileBottomNav";
import { ToastProvider } from "@/components/ui/toast-notification";
import { RestroNexThemeProvider } from "@/components/ThemeProvider";
import { cn } from "@/lib/utils";

export interface AppShellProps {
  children: React.ReactNode;
  user?: any;
  tenant?: any;
  outlet?: any;
}

export default function AppShell({
  children,
  user,
  tenant,
  outlet,
}: AppShellProps) {
  const [collapsed, setCollapsed] = React.useState<boolean>(false);
  const [mobileOpen, setMobileOpen] = React.useState<boolean>(false);

  // Load saved sidebar state from localStorage if available
  React.useEffect(() => {
    try {
      const saved = localStorage.getItem("restronex_sidebar_collapsed");
      // Until the user chooses, small laptops and tablets start with the icon rail so the POS has room
      const smallDesktop = window.innerWidth >= 1024 && window.innerWidth < 1280;
      setCollapsed(saved !== null ? saved === "true" : smallDesktop);
    } catch {}
  }, []);

  const handleToggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("restronex_sidebar_collapsed", String(next));
      } catch {}
      return next;
    });
  };

  return (
    <RestroNexThemeProvider>
      <ToastProvider>
        <div className="min-h-screen bg-background text-foreground flex flex-col antialiased">
          {/* Reusable Grouped Sidebar for Desktop & Compact Mobile Drawer */}
          <AppSidebar
            collapsed={collapsed}
            onToggleCollapsed={handleToggleCollapsed}
            mobileOpen={mobileOpen}
            onCloseMobile={() => setMobileOpen(false)}
            tenant={tenant}
            outlet={outlet}
            user={user}
          />

          {/* Main Content Area */}
          <div
            className={cn(
              "flex-1 flex flex-col min-h-screen transition-all duration-300 bg-background",
              collapsed ? "lg:pl-[72px]" : "lg:pl-[260px]"
            )}
          >
            {/* Top Sticky Navigation */}
            <AppHeader
              onOpenMobile={() => setMobileOpen(true)}
              tenant={tenant}
              outlet={outlet}
              user={user}
            />

            {/* Page Content Body with Safe-Area & Mobile Bottom Nav clearance */}
            <main className="flex-1 p-3 sm:p-5 lg:p-8 pb-24 lg:pb-8 bg-background text-foreground max-w-[1600px] w-full mx-auto">
              {children}
            </main>

            {/* Mobile Bottom Navigation Bar (Phone/Tablet Viewports) */}
            <MobileBottomNav onOpenDrawer={() => setMobileOpen(true)} />

            {/* Standardized Application Footer */}
            <footer className="border-t border-border px-6 py-4 text-xs text-muted-foreground flex flex-wrap gap-2 items-center justify-between mt-auto hidden lg:flex">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-foreground">RestroNex Restaurant OS</span>
                <span>•</span>
                <span>Enterprise Edition</span>
                <span>•</span>
                <span className="text-primary font-medium">RestroNex Architecture</span>
              </div>

              <div className="flex items-center gap-4">
                <Link
                  href="/app/settings"
                  className="text-muted-foreground hover:text-foreground transition"
                >
                  Settings
                </Link>
                <Link
                  href="/"
                  className="text-primary hover:underline font-semibold"
                >
                  Public Website →
                </Link>
              </div>
            </footer>
          </div>
        </div>
      </ToastProvider>
    </RestroNexThemeProvider>
  );
}
