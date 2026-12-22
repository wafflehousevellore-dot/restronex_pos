"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  DollarSign,
  ShoppingCart,
  TrendingUp,
  Utensils,
  ShoppingBag,
  Globe,
  Store,
  Calendar,
  AlertTriangle,
  Clock,
  ChefHat,
  CheckCircle2,
  XCircle,
  PackageSearch,
  ExternalLink,
  RotateCcw,
  Sparkles,
  ChevronRight,
  ArrowRight,
} from "lucide-react";
import { formatINR } from "@/lib/money";
import { SummaryCard } from "@/components/ui/summary-card";
import { StatusBadge } from "@/components/ui/status-badge";
import dynamic from "next/dynamic";
import { DataTable, ColumnDef } from "@/components/ui/data-table";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import type { TrendPoint } from "./DashboardCharts";
import { PhoneHome } from "@/components/app/phone/PhoneHome";
import { cn } from "@/lib/utils";

const ChartSkeleton = () => (
  <div className="h-[280px] w-full flex items-center justify-center bg-background/50 rounded-2xl animate-pulse">
    <div className="text-xs text-muted-foreground font-medium">Loading trend chart...</div>
  </div>
);

const RevenueTrendChart = dynamic(
  () => import("./DashboardCharts").then((m) => m.RevenueTrendChart),
  { ssr: false, loading: ChartSkeleton }
);
const OrderVolumeChart = dynamic(
  () => import("./DashboardCharts").then((m) => m.OrderVolumeChart),
  { ssr: false, loading: ChartSkeleton }
);
const AovTrendChart = dynamic(
  () => import("./DashboardCharts").then((m) => m.AovTrendChart),
  { ssr: false, loading: ChartSkeleton }
);
const OutletComparisonBarChart = dynamic(
  () => import("./DashboardCharts").then((m) => m.OutletComparisonBarChart),
  { ssr: false, loading: ChartSkeleton }
);

export interface DashboardClientProps {
  userName: string;
  greeting: string;
  tables: { occupied: number; total: number };
  businessName: string;
  businessType: string;
  outlets: { id: string; name: string }[];
  selectedOutletId: string; // 'all' or specific id
  selectedRange: string;
  startDate?: string;
  endDate?: string;
  kpis: {
    revenuePaise: number;
    revenueDeltaPct: number | null;
    ordersCount: number;
    ordersDeltaPct: number | null;
    aovPaise: number;
    aovDeltaPct: number | null;
    dineInPaise: number;
    dineInCount: number;
    takeawayPaise: number;
    takeawayCount: number;
    onlinePaise: number;
    onlineCount: number;
    swiggyPaise: number;
    swiggyCount: number;
    zomatoPaise: number;
    zomatoCount: number;
  };
  trendData: TrendPoint[];
  channelBreakdown: {
    channel: string;
    label: string;
    revenuePaise: number;
    orderCount: number;
    percentage: number;
    color: string;
  }[];
  topSellingProducts: {
    id: string;
    name: string;
    imageUrl?: string | null;
    categoryName: string;
    quantitySold: number;
    revenuePaise: number;
    outletName?: string;
  }[];
  recentOrders: {
    id: string;
    orderNumber: string;
    source: string;
    channel?: string | null;
    customerName: string;
    customerPhone?: string | null;
    outletName: string;
    timeFormatted: string;
    totalPaise: number;
    isPaid: boolean;
    status: string;
  }[];
  operations: {
    pendingOrdersCount: number;
    preparingOrdersCount: number;
    readyOrdersCount: number;
    cancelledOrdersCount: number;
    activeKdsTickets: number;
    urgentKdsTickets: number;
    lowStockCount: number;
    outOfStockCount: number;
    criticalStockItems: {
      id: string;
      name: string;
      currentStock: number;
      lowStockThreshold: number;
      unit: string;
    }[];
  };
  outletComparison?: {
    outletId: string;
    name: string;
    revenuePaise: number;
    orders: number;
    aovPaise: number;
    sharePct: number;
    isBestPerforming?: boolean;
  }[];
  periodLabel: string;
}

export function DashboardClient({
  userName,
  greeting,
  tables,
  businessName,
  businessType,
  outlets,
  selectedOutletId,
  selectedRange,
  startDate: initialStartDate = "",
  endDate: initialEndDate = "",
  kpis,
  trendData,
  channelBreakdown,
  topSellingProducts,
  recentOrders,
  operations,
  outletComparison,
  periodLabel,
}: DashboardClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [activeChartTab, setActiveChartTab] = React.useState<"revenue" | "orders" | "aov">("revenue");
  const [customStart, setCustomStart] = React.useState(initialStartDate);
  const [customEnd, setCustomEnd] = React.useState(initialEndDate);
  const [showCustomRange, setShowCustomRange] = React.useState(selectedRange === "custom");
  const [isUpdating, setIsUpdating] = React.useState(false);

  const updateFilters = (newParams: Record<string, string | undefined>) => {
    setIsUpdating(true);
    const params = new URLSearchParams(searchParams ? searchParams.toString() : "");

    Object.entries(newParams).forEach(([k, v]) => {
      if (v) params.set(k, v);
      else params.delete(k);
    });

    router.push(`/app/dashboard?${params.toString()}`);
    setIsUpdating(false);
  };

  const handleOutletChange = (outletId: string) => {
    updateFilters({ outletId });
  };

  const handleRangeChange = (range: string) => {
    if (range === "custom") {
      setShowCustomRange(true);
      return;
    }
    setShowCustomRange(false);
    updateFilters({ range, from: undefined, to: undefined });
  };

  const handleApplyCustomDates = () => {
    if (customStart && customEnd) {
      updateFilters({ range: "custom", from: customStart, to: customEnd });
    }
  };

  // Top products table columns
  const productColumns: ColumnDef<any>[] = [
    {
      key: "name",
      header: "Product",
      sortable: true,
      render: (item) => (
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-xl bg-surface border border-border flex items-center justify-center text-xs font-bold text-primary overflow-hidden shrink-0">
            {item.imageUrl ? (
              <img src={item.imageUrl} alt={item.name} className="h-full w-full object-cover" />
            ) : (
              item.name.slice(0, 2).toUpperCase()
            )}
          </div>
          <div className="min-w-0">
            <div className="font-bold text-foreground truncate">{item.name}</div>
            <div className="text-xs text-muted-foreground truncate">{item.categoryName}</div>
          </div>
        </div>
      ),
    },
    {
      key: "quantitySold",
      header: "Quantity Sold",
      sortable: true,
      align: "center",
      render: (item) => (
        <span className="font-bold text-foreground bg-background border border-border px-2.5 py-1 rounded-lg text-xs">
          {item.quantitySold} units
        </span>
      ),
    },
    {
      key: "revenuePaise",
      header: "Total Revenue",
      sortable: true,
      align: "right",
      render: (item) => (
        <span className="font-black text-primary">{formatINR(item.revenuePaise)}</span>
      ),
    },
    {
      key: "outletName",
      header: "Outlet",
      render: (item) => (
        <span className="text-xs text-muted-foreground truncate">{item.outletName || "All Outlets"}</span>
      ),
    },
  ];

  // Recent orders table columns
  const orderColumns: ColumnDef<any>[] = [
    {
      key: "orderNumber",
      header: "Order #",
      sortable: true,
      render: (item) => (
        <Link
          href={`/app/orders?search=${encodeURIComponent(item.orderNumber)}`}
          className="font-bold text-primary hover:underline flex items-center gap-1 group"
        >
          <span>{item.orderNumber}</span>
          <ExternalLink className="h-3 w-3 opacity-0 group-hover:opacity-100 transition-opacity" />
        </Link>
      ),
    },
    {
      key: "source",
      header: "Channel",
      render: (item) => {
        const channel = (item.channel || item.source || "").toUpperCase();
        let variant: any = "neutral";
        if (channel.includes("SWIGGY")) variant = "warning";
        else if (channel.includes("ZOMATO")) variant = "destructive";
        else if (channel.includes("DINE")) variant = "success";
        else if (channel.includes("QR")) variant = "info";

        return <StatusBadge status={channel} variant={variant} size="sm" />;
      },
    },
    {
      key: "customerName",
      header: "Customer",
      render: (item) => (
        <div>
          <div className="font-semibold text-xs text-foreground truncate">{item.customerName || "Walk-in Customer"}</div>
          {item.customerPhone && <div className="text-[11px] text-muted-foreground">{item.customerPhone}</div>}
        </div>
      ),
    },
    {
      key: "outletName",
      header: "Outlet",
      render: (item) => <span className="text-xs text-muted-foreground">{item.outletName}</span>,
    },
    {
      key: "timeFormatted",
      header: "Time",
      render: (item) => <span className="text-xs text-muted-foreground">{item.timeFormatted}</span>,
    },
    {
      key: "totalPaise",
      header: "Amount",
      sortable: true,
      align: "right",
      render: (item) => (
        <span className={cn("font-bold text-sm", item.status === "CANCELLED" ? "line-through text-muted-foreground" : "text-primary")}>
          {formatINR(item.totalPaise)}
        </span>
      ),
    },
    {
      key: "isPaid",
      header: "Payment",
      align: "center",
      render: (item) => (
        <StatusBadge
          status={item.isPaid ? "PAID" : "UNPAID"}
          variant={item.isPaid ? "success" : "warning"}
          size="sm"
        />
      ),
    },
    {
      key: "status",
      header: "Order Status",
      align: "center",
      render: (item) => <StatusBadge status={item.status} size="sm" />,
    },
  ];

  return (
    <div className="flex flex-col gap-4 md:gap-6 text-foreground">
      {/* Top Header Card */}
      <div className="rounded-3xl border border-border bg-surface p-4 sm:p-6 shadow-xs flex max-md:hidden flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 rounded-full bg-primary/15 border border-primary/20 px-3 py-1 text-xs font-bold text-primary">
            <Sparkles className="h-3.5 w-3.5" />
            <span>RestroNex Owner Operations</span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-black text-foreground tracking-tight">
            {greeting}, {userName}!
          </h1>

          <p className="text-xs sm:text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">{businessName}</span> • {businessType} • Real-time operational overview ({periodLabel})
          </p>
        </div>

        {/* Global Controls: Outlet Switcher & Date Range */}
        <div className="flex flex-wrap items-center gap-2.5 min-w-0 max-w-full">
          {/* Outlet Selector Dropdown */}
          <div className="flex items-center gap-1.5 min-w-0 max-w-full rounded-2xl border border-border bg-background p-1.5 shadow-2xs">
            <Store className="h-4 w-4 text-primary ml-2 shrink-0" />
            <select
              value={selectedOutletId}
              onChange={(e) => handleOutletChange(e.target.value)}
              className="min-w-0 max-w-full flex-1 truncate bg-transparent text-xs font-bold text-foreground focus:outline-none pr-3 py-1 cursor-pointer"
            >
              <option value="all">🏢 All Outlets (Consolidated)</option>
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  📍 {o.name}
                </option>
              ))}
            </select>
          </div>

          {/* Date Range Presets */}
          <div className="flex flex-wrap items-center gap-1 max-w-full rounded-2xl border border-border bg-background p-1.5 shadow-3d-sm">
            <Calendar className="h-4 w-4 text-muted-foreground ml-2 shrink-0 hidden sm:block" />
            {[
              { id: "today", label: "Today" },
              { id: "yesterday", label: "Yesterday" },
              { id: "7d", label: "7 Days" },
              { id: "30d", label: "30 Days" },
              { id: "this_month", label: "This Month" },
              { id: "custom", label: "Custom" },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleRangeChange(p.id)}
                className={cn(
                  "rounded-xl px-2.5 py-1 text-xs font-semibold transition-all whitespace-nowrap",
                  selectedRange === p.id
                    ? "bg-primary text-primary-foreground shadow-3d-sm"
                    : "text-muted-foreground hover:text-foreground hover:bg-surface"
                )}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Quick Refresh */}
          <button
            type="button"
            onClick={() => router.refresh()}
            className="p-2.5 rounded-2xl border border-border bg-background hover:bg-surface text-muted-foreground hover:text-foreground transition shadow-2xs"
            title="Refresh Dashboard Data"
            aria-label="Refresh Dashboard Data"
          >
            <RotateCcw className={cn("h-4 w-4", isUpdating && "animate-spin")} />
          </button>
        </div>
      </div>

      <PhoneHome
        userName={userName}
        greeting={greeting}
        businessName={businessName}
        outlets={outlets}
        selectedOutletId={selectedOutletId}
        selectedRange={selectedRange}
        kpis={kpis}
        operations={operations}
        tables={tables}
        onOutletChange={handleOutletChange}
        onRangeChange={handleRangeChange}
      />

      {/* Custom Date Pickers Drawer / Expandable Bar */}
      {showCustomRange && (
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs flex flex-wrap items-center gap-3 animate-in fade-in">
          <span className="text-xs font-bold text-foreground">Custom Range:</span>
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="rounded-xl border border-border px-3 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary"
            />
            <span className="text-xs text-muted-foreground">to</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="rounded-xl border border-border px-3 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary"
            />
          </div>
          <button
            type="button"
            onClick={handleApplyCustomDates}
            className="rounded-xl bg-primary hover:bg-primary-hover text-white text-xs font-bold px-4 py-1.5 shadow-xs transition"
          >
            Apply Dates
          </button>
        </div>
      )}

      {/* 8 Main KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 max-md:order-1">
        {/* Total Revenue */}
        <SummaryCard
          className="max-md:hidden"
          title="Period Revenue"
          value={formatINR(kpis.revenuePaise)}
          change={
            kpis.revenueDeltaPct !== null
              ? { value: kpis.revenueDeltaPct, label: "vs prior period" }
              : undefined
          }
          icon={DollarSign}
          iconBg="bg-primary/15 text-primary"
          action={
            <Link
              href="/app/reports"
              className="text-xs font-bold text-primary hover:underline flex items-center justify-between"
            >
              <span>View Financial Reports</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          }
        />

        {/* Total Orders */}
        <SummaryCard
          className="max-md:hidden"
          title="Total Orders"
          value={`${kpis.ordersCount} orders`}
          change={
            kpis.ordersDeltaPct !== null
              ? { value: kpis.ordersDeltaPct, label: "order volume" }
              : undefined
          }
          icon={ShoppingCart}
          iconBg="bg-blue-500/12 text-blue-600"
          action={
            <Link
              href="/app/orders"
              className="text-xs font-bold text-blue-600 hover:underline flex items-center justify-between"
            >
              <span>Browse All Orders</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          }
        />

        {/* Average Order Value (AOV) */}
        <SummaryCard
          className="max-md:hidden"
          title="Average Order Value"
          value={formatINR(kpis.aovPaise)}
          change={
            kpis.aovDeltaPct !== null
              ? { value: kpis.aovDeltaPct, label: "avg bill size" }
              : undefined
          }
          icon={TrendingUp}
          iconBg="bg-purple-500/12 text-purple-600"
          subtitle={`${kpis.ordersCount > 0 ? "Paise-accurate" : "No orders"}`}
        />

        {/* Dine-In Sales */}
        <SummaryCard
          title="Dine-In Sales"
          value={formatINR(kpis.dineInPaise)}
          subtitle={`${kpis.dineInCount} dine-in tickets`}
          icon={Utensils}
          iconBg="bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
          action={
            <Link
              href="/app/tables"
              className="text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline flex items-center justify-between"
            >
              <span>Manage Floor & Tables</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          }
        />

        {/* Takeaway Sales */}
        <SummaryCard
          title="Takeaway Sales"
          value={formatINR(kpis.takeawayPaise)}
          subtitle={`${kpis.takeawayCount} counter pickups`}
          icon={ShoppingBag}
          iconBg="bg-amber-500/12 text-amber-600 dark:text-amber-400"
        />

        {/* Online & QR Direct */}
        <SummaryCard
          title="Direct Online & QR"
          value={formatINR(kpis.onlinePaise)}
          subtitle={`${kpis.onlineCount} contactless orders`}
          icon={Globe}
          iconBg="bg-teal-500/12 text-teal-700 dark:text-teal-300"
          action={
            <Link
              href="/app/settings/integrations"
              className="text-xs font-bold text-teal-700 dark:text-teal-300 hover:underline flex items-center justify-between"
            >
              <span>QR & WhatsApp Settings</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          }
        />

        {/* Swiggy Sales */}
        <SummaryCard
          title="Swiggy Delivery"
          value={formatINR(kpis.swiggyPaise)}
          subtitle={`${kpis.swiggyCount} Swiggy orders`}
          icon={Store}
          iconBg="bg-orange-500/12 text-orange-600"
          action={
            <Link
              href="/app/integrations/online"
              className="text-xs font-bold text-orange-600 hover:underline flex items-center justify-between"
            >
              <span>Swiggy Channel Health</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          }
        />

        {/* Zomato Sales */}
        <SummaryCard
          title="Zomato Delivery"
          value={formatINR(kpis.zomatoPaise)}
          subtitle={`${kpis.zomatoCount} Zomato orders`}
          icon={Store}
          iconBg="bg-red-500/12 text-red-600"
          action={
            <Link
              href="/app/integrations/online"
              className="text-xs font-bold text-red-600 hover:underline flex items-center justify-between"
            >
              <span>Zomato Channel Health</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          }
        />
      </div>

      {/* Analytics Charts & Channel Breakdown Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Trend Visualizer (2 Cols) */}
        <Card className="lg:col-span-2 bg-surface border-border shadow-xs">
          <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between pb-2 gap-3 max-md:p-3.5 max-md:pb-1">
            <div>
              <CardTitle className="text-base text-foreground">Operational Trends</CardTitle>
              <CardDescription className="text-xs text-muted-foreground max-md:hidden">
                Hourly / daily pacing across selected period ({periodLabel})
              </CardDescription>
            </div>

            {/* Chart Metric Selector */}
            <div className="flex items-center gap-1 bg-background border border-border p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setActiveChartTab("revenue")}
                className={cn(
                  "px-3 py-1 rounded-lg text-xs font-bold transition",
                  activeChartTab === "revenue"
                    ? "bg-primary text-white shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Revenue
              </button>
              <button
                type="button"
                onClick={() => setActiveChartTab("orders")}
                className={cn(
                  "px-3 py-1 rounded-lg text-xs font-bold transition",
                  activeChartTab === "orders"
                    ? "bg-primary text-white shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Order Volume
              </button>
              <button
                type="button"
                onClick={() => setActiveChartTab("aov")}
                className={cn(
                  "px-3 py-1 rounded-lg text-xs font-bold transition",
                  activeChartTab === "aov"
                    ? "bg-primary text-white shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                AOV
              </button>
            </div>
          </CardHeader>

          <CardContent className="pt-2 max-md:p-2">
            {activeChartTab === "revenue" && <RevenueTrendChart data={trendData} />}
            {activeChartTab === "orders" && <OrderVolumeChart data={trendData} />}
            {activeChartTab === "aov" && <AovTrendChart data={trendData} />}
          </CardContent>
        </Card>

        {/* Channel Breakdown (1 Col - Distinct, Zero Double Counting) */}
        <Card className="bg-surface border-border shadow-xs flex flex-col justify-between">
          <CardHeader className="pb-3">
            <CardTitle className="text-base text-foreground">Sales by Channel</CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Non-overlapping order channel distribution
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4 pt-1">
            {channelBreakdown.length === 0 || kpis.ordersCount === 0 ? (
              <div className="py-12 text-center text-xs text-muted-foreground border border-dashed border-border rounded-xl bg-background">
                No sales recorded for this period.
              </div>
            ) : (
              <div className="space-y-3.5">
                {channelBreakdown.map((item) => (
                  <div key={item.channel} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-foreground flex items-center gap-2">
                        <span className={cn("h-2.5 w-2.5 rounded-full shrink-0", item.color)} />
                        <span>{item.label}</span>
                      </span>
                      <span className="font-bold text-foreground">
                        {formatINR(item.revenuePaise)}{" "}
                        <span className="text-muted-foreground font-normal text-[11px]">
                          ({item.orderCount} orders)
                        </span>
                      </span>
                    </div>

                    {/* Progress Bar */}
                    <div className="h-2 w-full rounded-full bg-surface overflow-hidden">
                      <div
                        className={cn("h-full transition-all duration-500", item.color)}
                        style={{ width: `${Math.min(100, Math.max(2, item.percentage))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-3 border-t border-border/60 text-[11px] text-muted-foreground flex items-center justify-between">
              <span>Total Non-Cancelled Orders</span>
              <span className="font-bold text-foreground">{kpis.ordersCount}</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Operational Overview & Live Kitchen / Stock Health */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 max-md:order-1">
        {/* Pending & Kitchen Status */}
        <Link href="/app/kitchen" className="block group">
          <Card className="h-full bg-surface border-border group-hover:border-primary/40 shadow-xs transition">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                  Live Kitchen Tickets
                </span>
                <ChefHat className="h-4 w-4 text-primary" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-black text-foreground">
                {operations.activeKdsTickets} active
              </div>
              <div
                className={cn(
                  "text-xs font-semibold mt-1",
                  operations.urgentKdsTickets > 0 ? "text-amber-600 dark:text-amber-400" : "text-primary"
                )}
              >
                {operations.urgentKdsTickets > 0
                  ? `⚠️ ${operations.urgentKdsTickets} tickets waiting >15m`
                  : "✓ Kitchen running within SLA"}
              </div>
            </CardContent>
          </Card>
        </Link>

        {/* Order Fulfillment Pipeline */}
        <Link href="/app/orders" className="block group">
          <Card className="h-full bg-surface border-border group-hover:border-primary/40 shadow-xs transition">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                  Live Pipeline
                </span>
                <Clock className="h-4 w-4 text-blue-600" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-black text-foreground">
                {operations.preparingOrdersCount + operations.pendingOrdersCount} orders
              </div>
              <div className="text-xs text-muted-foreground mt-1">
                {operations.pendingOrdersCount} open • {operations.preparingOrdersCount} cooking • {operations.readyOrdersCount} ready
              </div>
            </CardContent>
          </Card>
        </Link>

        {/* Inventory Stock Health */}
        <Link href="/app/inventory?tab=LOW_STOCK" className="block group">
          <Card
            className={cn(
              "h-full border shadow-xs transition group-hover:border-primary/40",
              operations.lowStockCount > 0 || operations.outOfStockCount > 0
                ? "bg-rose-500/10 border-rose-500/30"
                : "bg-surface border-border"
            )}
          >
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                  Stock Alerts
                </span>
                <PackageSearch className="h-4 w-4 text-rose-400" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-black text-foreground">
                {operations.lowStockCount + operations.outOfStockCount} items
              </div>
              <div className="text-xs font-semibold text-rose-400 mt-1">
                {operations.outOfStockCount > 0
                  ? `${operations.outOfStockCount} out of stock • ${operations.lowStockCount} low`
                  : operations.lowStockCount > 0
                  ? `${operations.lowStockCount} items below threshold`
                  : "All ingredient levels healthy"}
              </div>
              {operations.criticalStockItems && operations.criticalStockItems.length > 0 && (
                <div className="mt-2.5 pt-2 border-t border-border space-y-1">
                  {operations.criticalStockItems.slice(0, 3).map((item) => (
                    <div key={item.id} className="flex items-center justify-between text-[11px]">
                      <span className="text-foreground truncate pr-2">{item.name}</span>
                      <span className="text-rose-400 font-bold whitespace-nowrap">
                        {item.currentStock} {item.unit}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </Link>

        {/* Cancellation Rate */}
        <Link href="/app/orders?status=CANCELLED" className="block group">
          <Card className="h-full bg-surface border-border group-hover:border-primary/40 shadow-xs transition">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                  Cancelled Orders
                </span>
                <XCircle className="h-4 w-4 text-muted-foreground" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-black text-foreground">
                {operations.cancelledOrdersCount} cancelled
              </div>
              <div className="text-xs text-muted-foreground mt-1">
                {kpis.ordersCount > 0
                  ? `${((operations.cancelledOrdersCount / (kpis.ordersCount + operations.cancelledOrdersCount)) * 100).toFixed(1)}% cancellation rate`
                  : "Zero cancellations"}
              </div>
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* Multi-Outlet Comparison (When > 1 Outlet Exists) */}
      {outletComparison && outletComparison.length > 1 && (
        <Card className="bg-surface border-border shadow-xs max-md:order-1">
          <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between pb-2 gap-2">
            <div>
              <CardTitle className="text-base text-foreground">Outlet Performance Comparison</CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Multi-outlet consolidated benchmark across all authorised locations
              </CardDescription>
            </div>
            <Link
              href="/app/outlets"
              className="text-xs font-bold text-primary hover:underline flex items-center gap-1"
            >
              <span>Manage Outlets</span>
              <ChevronRight className="h-3 w-3" />
            </Link>
          </CardHeader>

          <CardContent className="grid grid-cols-1 lg:grid-cols-3 gap-6 pt-2">
            <div className="lg:col-span-2">
              <OutletComparisonBarChart
                data={outletComparison.map((o) => ({
                  name: o.name,
                  revenuePaise: o.revenuePaise,
                  orders: o.orders,
                }))}
              />
            </div>

            <div className="space-y-3">
              <div className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                Location Summary
              </div>
              {outletComparison.map((item) => (
                <div
                  key={item.outletId}
                  className={cn(
                    "rounded-2xl border p-3 flex items-center justify-between transition",
                    item.isBestPerforming
                      ? "bg-primary/15/40 border-primary/30"
                      : "bg-background border-border"
                  )}
                >
                  <div>
                    <div className="text-xs font-bold text-foreground flex items-center gap-1.5">
                      <span>{item.name}</span>
                      {item.isBestPerforming && (
                        <span className="rounded-full bg-primary text-white text-[9px] font-bold px-1.5 py-0.2">
                          Best
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {item.orders} orders • AOV {formatINR(item.aovPaise)}
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-xs font-black text-primary">
                      {formatINR(item.revenuePaise)}
                    </div>
                    <div className="text-[10px] text-muted-foreground">{item.sharePct}% share</div>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Top-Selling Products Grid */}
      <Card className="bg-surface border-border shadow-xs max-md:order-1">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between pb-2 gap-2">
          <div>
            <CardTitle className="text-base text-foreground">Top-Selling Menu Items</CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Highest grossing products across all channels in {periodLabel}
            </CardDescription>
          </div>
          <Link
            href="/app/menu"
            className="text-xs font-bold text-primary hover:underline flex items-center gap-1"
          >
            <span>Universal Menu Catalog</span>
            <ChevronRight className="h-3 w-3" />
          </Link>
        </CardHeader>
        <CardContent>
          <DataTable
            data={topSellingProducts}
            columns={productColumns}
            pageSize={5}
            pageSizeOptions={[5, 10, 25]}
            searchPlaceholder="Search menu item or category..."
            exportFileName={`top-products-${selectedRange}`}
            emptyTitle="No product sales recorded"
            emptyDescription="Menu item sales will automatically rank here once POS or online orders are billed."
          />
        </CardContent>
      </Card>

      {/* Recent Orders Stream */}
      <Card className="bg-surface border-border shadow-xs max-md:order-1">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between pb-2 gap-2">
          <div>
            <CardTitle className="text-base text-foreground">Live Order Feed</CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Most recent restaurant tickets across POS, QR, Delivery & Online
            </CardDescription>
          </div>
          <Link
            href="/app/orders"
            className="text-xs font-bold text-primary hover:underline flex items-center gap-1"
          >
            <span>Full Order Management</span>
            <ChevronRight className="h-3 w-3" />
          </Link>
        </CardHeader>
        <CardContent>
          <DataTable
            data={recentOrders}
            columns={orderColumns}
            pageSize={5}
            pageSizeOptions={[5, 10, 25]}
            searchPlaceholder="Search order number or customer..."
            exportFileName={`recent-orders-${selectedRange}`}
            emptyTitle="No recent orders"
            emptyDescription="Orders placed on the POS, QR menu, Swiggy or Zomato will appear here instantly."
          />
        </CardContent>
      </Card>
    </div>
  );
}
