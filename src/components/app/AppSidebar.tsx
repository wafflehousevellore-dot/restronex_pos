"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Logo } from "@/components/Logo";
import {
  LayoutDashboard,
  ShoppingCart,
  ReceiptText,
  Table2,
  ChefHat,
  UtensilsCrossed,
  PackageSearch,
  Truck,
  Users,
  ShieldUser,
  BarChart3,
  SlidersHorizontal,
  CreditCard,
  Layers,
  History,
  Globe,
  MessageSquareShare,
  Tv2,
  ChevronDown,
  ChevronRight,
  ShieldCheck,
  PanelLeftClose,
  PanelLeft,
  X,
  Store,
} from "lucide-react";
import { cn } from "@/lib/utils";

export interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
  exact?: boolean;
  /** The page itself holds no restaurant data (it loads that after opening), so it can be fetched ahead of the click. */
  shell?: boolean;
}

export interface NavGroup {
  id: string;
  title: string;
  items: NavItem[];
}

export const navigationGroups: NavGroup[] = [
  {
    id: "overview",
    title: "Overview",
    items: [
      { label: "Dashboard", href: "/app/dashboard", icon: LayoutDashboard },
    ],
  },
  {
    id: "sales",
    title: "Sales",
    items: [
      { label: "POS Billing", href: "/app/pos", icon: ShoppingCart, badge: "POS" },
      { label: "Orders", href: "/app/orders", icon: ReceiptText },
      { label: "Online Orders", href: "/app/integrations/online", icon: Globe, badge: "Live" },
      { label: "Tables & Floor", href: "/app/tables", icon: Table2 },
    ],
  },
  {
    id: "kitchen",
    title: "Kitchen",
    items: [
      { label: "KDS Screen", href: "/app/kitchen", icon: ChefHat, badge: "Live", shell: true },
      { label: "Token Management", href: "/app/tokens", icon: Tv2 },
    ],
  },
  {
    id: "catalog",
    title: "Catalog",
    items: [
      { label: "Products & Pricing", href: "/app/menu", icon: UtensilsCrossed },
    ],
  },
  {
    id: "inventory",
    title: "Inventory",
    items: [
      { label: "Inventory & Stock", href: "/app/inventory", icon: PackageSearch, exact: true, shell: true },
      { label: "Bulk Stock Sales", href: "/app/inventory?tab=BULK_SALES", icon: Store, badge: "Direct" },
      { label: "Suppliers & Purchases", href: "/app/inventory?tab=PURCHASES", icon: Truck },
    ],
  },
  {
    id: "finance",
    title: "Finance & Reports",
    items: [
      { label: "Reports & Analytics", href: "/app/reports", icon: BarChart3, shell: true },
      { label: "Payments & Day-End", href: "/app/payments", icon: CreditCard },
      { label: "Subscription", href: "/app/subscription", icon: MessageSquareShare },
    ],
  },
  {
    id: "people",
    title: "People",
    items: [
      { label: "Customers & CRM", href: "/app/customers", icon: Users, shell: true },
      { label: "Staff & Team", href: "/app/staff", icon: ShieldUser },
    ],
  },
  {
    id: "settings",
    title: "Settings",
    items: [
      { label: "Integrations Hub", href: "/app/integrations", icon: Layers },
      { label: "Marketplace", href: "/app/marketplace", icon: Layers, badge: "Add-ons" },
      { label: "Settings", href: "/app/settings", icon: SlidersHorizontal, shell: true },
      { label: "Audit Logs", href: "/app/audit-logs", icon: History },
    ],
  },
];

export interface AppSidebarProps {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  tenant?: any;
  outlet?: any;
  user?: any;
}

export function AppSidebar({
  collapsed,
  onToggleCollapsed,
  mobileOpen,
  onCloseMobile,
  tenant,
  outlet,
  user,
}: AppSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [activeQuery, setActiveQuery] = React.useState("");
  const [collapsedGroups, setCollapsedGroups] = React.useState<Record<string, boolean>>({});

  // The clicked page is highlighted at once, before the server answers
  const [pendingHref, setPendingHref] = React.useState<string | null>(null);
  React.useEffect(() => setPendingHref(null), [pathname]);

  React.useEffect(() => {
    setActiveQuery(typeof window !== "undefined" ? window.location.search : "");
  }, [pathname]);

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const isItemActive = (item: NavItem) => {
    const [itemPath, itemQuery] = item.href.split("?");
    if (itemQuery) {
      return pathname === itemPath && activeQuery === `?${itemQuery}`;
    }
    if (item.exact) {
      return pathname === itemPath && (!activeQuery || activeQuery === "?tab=STOCK");
    }
    return pathname === itemPath || pathname.startsWith(itemPath + "/");
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-xs lg:hidden transition-opacity"
          onClick={onCloseMobile}
        />
      )}

      {/* Sidebar Aside */}
      <aside
        data-rail
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex flex-col border-r border-white/10 bg-sidebar text-sidebar-foreground transition-[width,transform] duration-200",
          collapsed ? "w-[72px]" : "w-[260px]",
          mobileOpen ? "translate-x-0 !w-[280px]" : "-translate-x-full lg:translate-x-0"
        )}
      >
        {/* Brand & Toggle Header */}
        <div className={cn("h-[68px] px-4 flex items-center justify-between border-b border-white/10 bg-sidebar shrink-0", collapsed && !mobileOpen && "lg:justify-center")}>
          <Link
            href="/app/dashboard"
            onClick={onCloseMobile}
            className={cn("flex items-center gap-2.5 overflow-hidden", collapsed && !mobileOpen && "lg:hidden")}
          >
            <Logo size="small" variant="dark" showText={!collapsed || mobileOpen} />
          </Link>

          {/* Desktop Collapse Toggle */}
          <button
            type="button"
            onClick={onToggleCollapsed}
            className="hidden lg:flex p-1.5 rounded-xl border border-white/15 text-sidebar-foreground/75 hover:text-sidebar-foreground hover:bg-white/10 transition"
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? (
              <PanelLeft className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>

          {/* Mobile Close Button */}
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 rounded-xl border border-white/15 text-sidebar-foreground/75 hover:text-sidebar-foreground hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Outlet & Business Info Badge (When Expanded) */}
        {!collapsed && tenant && (
          <div className="p-3 border-b border-white/10 shrink-0">
            <div className="rounded-xl bg-white/8 border border-white/10 p-2.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-bold text-sidebar-foreground truncate">
                  {tenant.name}
                </span>
                <span className="rounded-full bg-accent/20 border border-accent/35 px-2 py-0.5 text-[11px] font-bold text-accent">
                  LIVE
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-sidebar-foreground/75 truncate mt-1">
                <Store className="h-3 w-3 text-accent shrink-0" />
                <span className="truncate">
                  {outlet?.name || `${tenant.outlets?.length || 1} Outlets`}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Scrollable Grouped Navigation */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4 scrollbar-thin pb-[calc(2.5rem+env(safe-area-inset-bottom))]">
          {navigationGroups.map((group) => {
            const isGroupCollapsed = Boolean(collapsedGroups[group.id]);

            return (
              <div key={group.id} className="space-y-1">
                {/* Group Heading (Hidden in icon-only collapsed mode) */}
                {!collapsed && (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    className="w-full flex items-center justify-between px-2.5 py-1 text-xs font-semibold text-sidebar-foreground/60 hover:text-sidebar-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-lg"
                  >
                    <span>{group.title}</span>
                    <span className="text-sidebar-foreground/55">
                      {isGroupCollapsed ? (
                        <ChevronRight className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                    </span>
                  </button>
                )}

                {/* Group Items */}
                {(!isGroupCollapsed || collapsed) && (
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const active = pendingHref ? pendingHref === item.href : isItemActive(item);
                      const Icon = item.icon;

                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          prefetch={item.shell ? true : undefined}
                          onMouseEnter={() => {
                            if (!item.shell) router.prefetch(item.href);
                          }}
                          onTouchStart={() => {
                            if (!item.shell) router.prefetch(item.href);
                          }}
                          onClick={(e) => {
                            const newTab = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
                            if (!newTab && item.href.split("?")[0] !== pathname) setPendingHref(item.href);
                            onCloseMobile();
                          }}
                          title={collapsed ? item.label : undefined}
                          className={cn(
                            "flex items-center rounded-xl text-[13px] font-medium transition-colors group relative min-h-[42px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                            collapsed
                              ? "justify-center p-2.5"
                              : "gap-2.5 px-3 py-2",
                            active
                              ? "bg-primary/16 text-white font-bold before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-full before:bg-primary"
                              : "text-sidebar-foreground/75 hover:bg-white/8 hover:text-foreground"
                          )}
                        >
                          <Icon
                            className={cn(
                              "h-4 w-4 shrink-0 transition-colors",
                              active
                                ? "text-primary"
                                : "text-sidebar-foreground/65 group-hover:text-foreground"
                            )}
                          />

                          {!collapsed && (
                            <>
                              <span className="truncate flex-1">{item.label}</span>
                              {item.badge && (
                                <span className="rounded-md bg-white/8 px-1.5 py-0.5 text-[11px] font-semibold text-sidebar-foreground/75">
                                  {item.badge}
                                </span>
                              )}
                            </>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {/* Platform Admin Link */}
          {user?.isPlatformAdmin && (
            <div className="pt-2 border-t border-white/10">
              <Link
                href="/platform"
                onClick={onCloseMobile}
                title={collapsed ? "Platform Admin" : undefined}
                className={cn(
                  "flex items-center rounded-xl text-xs font-semibold text-primary hover:bg-primary/15 transition",
                  collapsed ? "justify-center p-2.5" : "gap-2.5 px-3 py-2"
                )}
              >
                <ShieldCheck className="h-4 w-4 shrink-0 text-primary" />
                {!collapsed && <span>Platform Admin →</span>}
              </Link>
            </div>
          )}
        </nav>
      </aside>
    </>
  );
}
