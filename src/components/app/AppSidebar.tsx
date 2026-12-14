"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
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
      { label: "KDS Screen", href: "/app/kitchen", icon: ChefHat, badge: "Live" },
      { label: "Token Management", href: "/app/tokens", icon: Tv2 },
    ],
  },
  {
    id: "menu",
    title: "Menu",
    items: [
      { label: "Products & Pricing", href: "/app/menu", icon: UtensilsCrossed },
    ],
  },
  {
    id: "channels",
    title: "Channels",
    items: [
      { label: "Swiggy & Zomato", href: "/app/integrations/online", icon: Globe },
      { label: "QR & Invoices", href: "/app/settings/integrations", icon: MessageSquareShare },
      { label: "Integrations Hub", href: "/app/integrations", icon: Layers },
    ],
  },
  {
    id: "operations",
    title: "Operations",
    items: [
      { label: "Inventory & Stock", href: "/app/inventory", icon: PackageSearch, exact: true },
      { label: "Bulk Stock Sales", href: "/app/inventory?tab=BULK_SALES", icon: Store, badge: "Direct" },
      { label: "Suppliers & Purchases", href: "/app/inventory?tab=PURCHASES", icon: Truck },
      { label: "Customers & CRM", href: "/app/customers", icon: Users },
      { label: "Staff & Team", href: "/app/staff", icon: ShieldUser },
    ],
  },
  {
    id: "business",
    title: "Business",
    items: [
      { label: "Reports & Analytics", href: "/app/reports", icon: BarChart3 },
      { label: "Marketplace", href: "/app/marketplace", icon: Layers, badge: "Add-ons" },
      { label: "Settings", href: "/app/settings", icon: SlidersHorizontal },
      { label: "Subscription", href: "/app/subscription", icon: CreditCard },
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
  const [activeQuery, setActiveQuery] = React.useState("");
  const [collapsedGroups, setCollapsedGroups] = React.useState<Record<string, boolean>>({});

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
          className="fixed inset-0 z-40 bg-black/40 backdrop-blur-xs lg:hidden transition-opacity"
          onClick={onCloseMobile}
        />
      )}

      {/* Sidebar Aside */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex flex-col border-r border-[#292E3A] bg-[#12141C] transition-all duration-300 shadow-xs",
          collapsed ? "w-[72px]" : "w-[260px]",
          mobileOpen ? "translate-x-0 !w-[280px]" : "-translate-x-full lg:translate-x-0"
        )}
      >
        {/* Brand & Toggle Header */}
        <div className="h-[68px] px-4 flex items-center justify-between border-b border-[#292E3A] bg-[#12141C] shrink-0">
          <Link
            href="/app/dashboard"
            onClick={onCloseMobile}
            className="flex items-center gap-2.5 overflow-hidden"
          >
            <Logo size="small" showText={!collapsed || mobileOpen} />
          </Link>

          {/* Desktop Collapse Toggle */}
          <button
            type="button"
            onClick={onToggleCollapsed}
            className="hidden lg:flex p-1.5 rounded-xl border border-[#292E3A] text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#090A0F] transition"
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
            className="lg:hidden p-1.5 rounded-xl border border-[#292E3A] text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#090A0F]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Outlet & Business Info Badge (When Expanded) */}
        {!collapsed && tenant && (
          <div className="p-3 border-b border-[#292E3A] bg-[#090A0F]/50 shrink-0">
            <div className="rounded-xl bg-[#12141C] border border-[#292E3A] p-2.5 shadow-2xs">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-bold text-[#F3F4F6] truncate">
                  {tenant.name}
                </span>
                <span className="rounded-full bg-[#F97316]/15 border border-[#F97316]/20 px-2 py-0.5 text-[9px] font-bold text-[#F97316]">
                  LIVE
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-[#9CA3AF] truncate mt-1">
                <Store className="h-3 w-3 text-[#F97316] shrink-0" />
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
                    className="w-full flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold tracking-normal text-[#9CA3AF] hover:text-[#F3F4F6] transition"
                  >
                    <span>{group.title}</span>
                    <span className="text-[#A0ACA5]">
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
                      const active = isItemActive(item);
                      const Icon = item.icon;

                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={onCloseMobile}
                          title={collapsed ? item.label : undefined}
                          className={cn(
                            "flex items-center rounded-xl text-xs font-semibold transition-all group relative min-h-[44px]",
                            collapsed
                              ? "justify-center p-2.5"
                              : "gap-2.5 px-3 py-2",
                            active
                              ? "bg-[#F97316]/15 text-[#F97316] font-bold shadow-2xs"
                              : "text-[#9CA3AF] hover:bg-[#090A0F] hover:text-[#F3F4F6]"
                          )}
                        >
                          <Icon
                            className={cn(
                              "h-4 w-4 shrink-0 transition-colors",
                              active
                                ? "text-[#F97316]"
                                : "text-[#9CA3AF] group-hover:text-[#F3F4F6]"
                            )}
                          />

                          {!collapsed && (
                            <>
                              <span className="truncate flex-1">{item.label}</span>
                              {item.badge && (
                                <span className="rounded-full bg-[#F97316]/15 border border-[#F97316]/20 px-1.5 py-0.5 text-[9px] font-bold text-[#F97316]">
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
            <div className="pt-2 border-t border-[#292E3A]">
              <Link
                href="/platform"
                onClick={onCloseMobile}
                title={collapsed ? "Platform Admin" : undefined}
                className={cn(
                  "flex items-center rounded-xl text-xs font-semibold text-[#F97316] hover:bg-[#F97316]/15 transition",
                  collapsed ? "justify-center p-2.5" : "gap-2.5 px-3 py-2"
                )}
              >
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#F97316]" />
                {!collapsed && <span>Platform Admin →</span>}
              </Link>
            </div>
          )}
        </nav>
      </aside>
    </>
  );
}
