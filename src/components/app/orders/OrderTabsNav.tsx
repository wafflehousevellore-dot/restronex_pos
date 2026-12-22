"use client";

import React from "react";
import { OrderMetrics } from "./OrderMetricsCards";

interface OrderTabsNavProps {
  activeTab: string;
  onTabChange: (tab: string) => void;
  metrics: OrderMetrics;
  heldOrdersCount: number;
}

export function OrderTabsNav({
  activeTab,
  onTabChange,
  metrics,
  heldOrdersCount,
}: OrderTabsNavProps) {
  const tabs = [
    { id: "ALL", label: "All Orders", count: metrics.total },
    { id: "NEW", label: "New", count: metrics.new, badgeColor: "bg-warning/15 text-warning" },
    { id: "ACCEPTED", label: "Accepted", count: metrics.accepted, badgeColor: "bg-info/15 text-info" },
    { id: "PREPARING", label: "Preparing", count: metrics.preparing, badgeColor: "bg-violet/15 text-violet" },
    { id: "READY", label: "Ready", count: metrics.ready, badgeColor: "bg-success/15 text-success" },
    { id: "COMPLETED", label: "Completed", count: metrics.completed, badgeColor: "bg-surface-secondary text-foreground" },
    { id: "CANCELLED", label: "Cancelled", count: metrics.cancelled, badgeColor: "bg-destructive/15 text-destructive" },
    { id: "HELD", label: "Held Orders", count: heldOrdersCount, badgeColor: "bg-warning/15 text-warning border border-warning/30" },
  ];

  return (
    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-border pb-2">
      {tabs.map((tab) => {
        const isActive = activeTab === tab.id;

        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onTabChange(tab.id)}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
              isActive
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground hover:bg-surface-elevated"
            }`}
          >
            <span>{tab.label}</span>
            <span
              className={`text-[11px] font-bold px-1.5 py-0.2 rounded-full ${
                isActive
                  ? "bg-white/30 text-primary-foreground"
                  : tab.badgeColor || "bg-surface-elevated text-foreground"
              }`}
            >
              {tab.count}
            </span>
          </button>
        );
      })}
    </div>
  );
}
