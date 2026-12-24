"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, ShoppingCart, ReceiptText, PackageSearch, Menu, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface BottomNavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** The page itself holds no restaurant data, so it can be fetched ahead of the tap. */
  shell?: boolean;
}

export const OWNER_NAV_ITEMS: BottomNavItem[] = [
  { label: "Home", href: "/app/dashboard", icon: LayoutDashboard },
  { label: "POS", href: "/app/pos", icon: ShoppingCart },
  { label: "Orders", href: "/app/orders", icon: ReceiptText },
  { label: "Inventory", href: "/app/inventory", icon: PackageSearch, shell: true },
];

interface MobileBottomNavProps {
  onOpenDrawer: () => void;
  /** Staff pass only the tabs their permissions allow. */
  items?: BottomNavItem[];
}

const tabClass =
  "flex flex-1 flex-col items-center justify-center gap-1 rounded-xl min-w-0 min-h-[50px] px-1 transition-colors select-none";

export function MobileBottomNav({ onOpenDrawer, items = OWNER_NAV_ITEMS }: MobileBottomNavProps) {
  const pathname = usePathname();
  // Optimistic highlight: the tapped tab turns active on touch, before the route resolves,
  // so the bar responds immediately even while the page data is still loading.
  const [pendingHref, setPendingHref] = React.useState<string | null>(null);
  React.useEffect(() => setPendingHref(null), [pathname]);

  return (
    <nav
      aria-label="Main"
      className="fixed bottom-0 left-0 right-0 z-40 bg-surface/95 backdrop-blur-md border-t border-border px-1.5 pt-1.5 lg:hidden pb-[calc(0.375rem+env(safe-area-inset-bottom))]"
    >
      <div className="flex items-stretch gap-0.5 max-w-lg mx-auto">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = pendingHref
            ? pendingHref === item.href
            : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              // Default prefetch only (loading shell, ~free). Full prefetch of these heavy
              // dynamic pages was measured to HURT: a tap during the in-flight prefetch fired a
              // second identical render and both queued on the single DB connection.
              prefetch={item.shell ? true : undefined}
              onPointerDown={() => setPendingHref(item.href)}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                tabClass,
                isActive
                  ? "bg-primary/15 text-primary-text font-bold"
                  : "text-muted-foreground hover:text-foreground font-medium"
              )}
            >
              <Icon className={cn("w-5 h-5", isActive && "stroke-[2.5]")} />
              <span className="text-[11px] leading-none">{item.label}</span>
            </Link>
          );
        })}

        <button
          type="button"
          onClick={onOpenDrawer}
          className={cn(tabClass, "text-muted-foreground hover:text-foreground font-medium cursor-pointer")}
        >
          <Menu className="w-5 h-5" />
          <span className="text-[11px] leading-none">More</span>
        </button>
      </div>
    </nav>
  );
}
