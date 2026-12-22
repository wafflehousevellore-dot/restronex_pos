"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Bell, Store } from "lucide-react";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";
import { AccountButton } from "@/components/app/AccountButton";
import { PhoneSelect, phoneIconButton } from "./PhoneUI";
import type { DashboardClientProps } from "@/components/app/dashboard/DashboardClient";

const RANGES = [
  { id: "today", label: "Today" },
  { id: "7d", label: "Week" },
  { id: "30d", label: "Month" },
];

type PhoneHomeProps = Pick<
  DashboardClientProps,
  "userName" | "businessName" | "outlets" | "selectedOutletId" | "selectedRange" | "kpis" | "operations" | "tables"
> & {
  greeting: string;
  onOutletChange: (id: string) => void;
  onRangeChange: (range: string) => void;
};

function Stat({ title, value, delta, note, href }: { title: string; value: string; delta?: number | null; note?: string; href: string }) {
  const up = (delta ?? 0) >= 0;
  return (
    <Link href={href} className="min-w-0 rounded-2xl border border-border bg-surface p-3.5 active:scale-[0.98] transition">
      <div className="text-xs text-muted-foreground">{title}</div>
      <div className="mt-1.5 truncate text-xl font-extrabold tabular-nums text-foreground">{value}</div>
      <div className="mt-1 min-h-4 text-[11px] font-semibold">
        {delta !== null && delta !== undefined ? (
          <span className={cn("inline-flex items-center gap-0.5", up ? "text-success-text" : "text-destructive-text")}>
            {up ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
            {Math.abs(delta)}%
          </span>
        ) : (
          note && <span className="font-medium text-muted-foreground">{note}</span>
        )}
      </div>
    </Link>
  );
}

export function PhoneHome({
  userName,
  businessName,
  outlets,
  selectedOutletId,
  selectedRange,
  kpis,
  operations,
  tables,
  greeting,
  onOutletChange,
  onRangeChange,
}: PhoneHomeProps) {
  const [showAlerts, setShowAlerts] = React.useState(false);

  const alerts = [
    { n: operations.readyOrdersCount, text: "ready to serve", noun: "order", href: "/app/orders" },
    { n: operations.urgentKdsTickets, text: "waiting over 15 minutes", noun: "kitchen ticket", href: "/app/kitchen" },
    { n: operations.outOfStockCount, text: "out of stock", noun: "ingredient", href: "/app/inventory?tab=LOW_STOCK" },
    { n: operations.lowStockCount, text: "running low", noun: "ingredient", href: "/app/inventory?tab=LOW_STOCK" },
  ].filter((a) => a.n > 0);

  const outletOptions =
    outlets.length > 1 ? [{ id: "all", name: "All outlets" }, ...outlets] : outlets;

  return (
    <div className="space-y-4 md:hidden" data-testid="phone-home">
      <div className="relative flex items-center gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
          <Store className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-base font-extrabold leading-tight text-foreground">{businessName}</div>
          <PhoneSelect label="Outlet" value={selectedOutletId} options={outletOptions} onChange={onOutletChange} />
        </div>
        <button
          type="button"
          onClick={() => setShowAlerts((v) => !v)}
          aria-expanded={showAlerts}
          aria-label={alerts.length ? `Alerts (${alerts.length})` : "Alerts"}
          className={phoneIconButton}
        >
          <Bell className="h-4.5 w-4.5" />
          {alerts.length > 0 && (
            <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold text-primary-foreground">
              {alerts.length}
            </span>
          )}
        </button>
        <AccountButton />

        {showAlerts && (
          <div className="absolute inset-x-0 top-full z-30 mt-2 rounded-2xl border border-border bg-surface-elevated p-2 shadow-xl">
            {alerts.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">Nothing needs your attention right now.</p>
            ) : (
              alerts.map((a) => (
                <Link key={a.text} href={a.href} className="block rounded-xl px-3 py-3 text-sm text-foreground active:bg-surface">
                  <b>
                    {a.n} {a.noun}
                    {a.n === 1 ? "" : "s"}
                  </b>{" "}
                  {a.text}
                </Link>
              ))
            )}
          </div>
        )}
      </div>

      <div>
        <h1 className="text-xl font-extrabold text-foreground">
          {greeting}, {userName.split(" ")[0]} <span aria-hidden>👋</span>
        </h1>
        <p className="text-sm text-muted-foreground">
          {selectedRange === "today" ? "Here's what's happening today" : "Here's how you've been doing"}
        </p>
      </div>

      <div role="group" aria-label="Period" className="grid grid-cols-3 gap-1 rounded-full border border-border bg-surface p-1">
        {RANGES.map((r) => (
          <button
            key={r.id}
            type="button"
            aria-pressed={selectedRange === r.id}
            onClick={() => onRangeChange(r.id)}
            className={cn(
              "min-h-9 rounded-full text-xs font-semibold transition cursor-pointer",
              selectedRange === r.id ? "bg-primary text-primary-foreground" : "text-muted-foreground"
            )}
          >
            {r.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Stat title="Sales" value={formatINR(kpis.revenuePaise)} delta={kpis.revenueDeltaPct} href="/app/reports" />
        <Stat title="Orders" value={String(kpis.ordersCount)} delta={kpis.ordersDeltaPct} href="/app/orders" />
        <Stat title="Avg. Order" value={formatINR(kpis.aovPaise)} delta={kpis.aovDeltaPct} href="/app/reports" />
        <Stat title="Tables" value={`${tables.occupied} / ${tables.total}`} note="Occupied now" href="/app/tables" />
      </div>
    </div>
  );
}
