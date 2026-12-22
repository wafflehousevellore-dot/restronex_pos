"use client";

import React from "react";
import {
  ChefHat,
  Bell,
  Clock,
  CheckCircle2,
  AlertTriangle,
  History,
  Timer,
} from "lucide-react";

export interface KdsMetrics {
  totalActive: number;
  newCount: number;
  preparingCount: number;
  readyCount: number;
  delayedCount: number;
  completedCount: number;
  avgPrepMinutes: number;
}

interface KDSMetricsSummaryProps {
  metrics: KdsMetrics;
  activeStatusFilter: string;
  onSelectStatusFilter: (status: string) => void;
  onOpenCompletedDrawer: () => void;
}

export function KDSMetricsSummary({
  metrics,
  activeStatusFilter,
  onSelectStatusFilter,
  onOpenCompletedDrawer,
}: KDSMetricsSummaryProps) {
  const buckets = [
    {
      id: "ALL",
      label: "Active Tickets",
      value: metrics.totalActive,
      icon: ChefHat,
      color: "text-foreground",
      bgColor: "bg-surface-secondary",
      borderColor: "border-border",
      activeRing: "ring-2 ring-border",
    },
    {
      id: "RECEIVED",
      label: "New KOTs",
      value: metrics.newCount,
      icon: Bell,
      color: "text-warning",
      bgColor: "bg-warning/10",
      borderColor: "border-warning/30",
      activeRing: "ring-2 ring-warning",
      pulse: metrics.newCount > 0,
    },
    {
      id: "PREPARING",
      label: "Cooking Now",
      value: metrics.preparingCount,
      icon: Clock,
      color: "text-violet",
      bgColor: "bg-violet/10",
      borderColor: "border-violet/30",
      activeRing: "ring-2 ring-violet",
    },
    {
      id: "READY",
      label: "Ready for Pickup",
      value: metrics.readyCount,
      icon: CheckCircle2,
      color: "text-success",
      bgColor: "bg-success/10",
      borderColor: "border-success/30",
      activeRing: "ring-2 ring-success",
      pulse: metrics.readyCount > 0,
    },
    {
      id: "DELAYED",
      label: "Delayed (>15m)",
      value: metrics.delayedCount,
      icon: AlertTriangle,
      color: "text-destructive",
      bgColor: "bg-destructive/10",
      borderColor: "border-destructive/30",
      activeRing: "ring-2 ring-destructive",
      blink: metrics.delayedCount > 0,
    },
  ];

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-elevated text-foreground p-2.5 rounded-xl border border-border shadow-md">
      {/* Metric Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2 flex-1">
        {buckets.map((b) => {
          const Icon = b.icon;
          const isSelected = activeStatusFilter === b.id;

          return (
            <button
              key={b.id}
              type="button"
              onClick={() => onSelectStatusFilter(b.id)}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold transition cursor-pointer relative ${
                isSelected
                  ? "bg-surface-hover text-foreground border-foreground/60"
                  : "bg-surface-elevated border-border text-muted-foreground hover:bg-surface-hover hover:text-foreground"
              }`}
            >
              {b.pulse && (
                <span className="flex h-2 w-2 relative">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-warning opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-warning"></span>
                </span>
              )}

              {b.blink && (
                <span className="flex h-2 w-2 relative">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-destructive opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-destructive"></span>
                </span>
              )}

              <Icon className="w-3.5 h-3.5 opacity-80" />
              <span>{b.label}</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[11px] font-black ${
                  isSelected ? "bg-surface-elevated text-foreground" : "bg-surface-elevated text-foreground"
                }`}
              >
                {b.value}
              </span>
            </button>
          );
        })}
      </div>

      {/* Right: Avg Prep Time & History Drawer Trigger */}
      <div className="flex items-center gap-3 shrink-0 self-end sm:self-auto text-xs">
        <div className="hidden md:flex items-center gap-1.5 text-muted-foreground font-semibold px-2">
          <Timer className="w-3.5 h-3.5 text-muted-foreground" />
          <span>Avg Prep: {metrics.avgPrepMinutes}m</span>
        </div>

        <button
          type="button"
          onClick={onOpenCompletedDrawer}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-elevated border border-border hover:bg-surface-hover text-foreground text-xs font-bold transition shadow-xs"
        >
          <History className="w-3.5 h-3.5 text-muted-foreground" />
          <span>Completed ({metrics.completedCount})</span>
        </button>
      </div>
    </div>
  );
}
