"use client";

import React from "react";
import { formatINR } from "@/lib/money";
import {
  ShoppingBag,
  Clock,
  CheckCircle2,
  ChefHat,
  BellRing,
  CheckCheck,
  XCircle,
  IndianRupee,
} from "lucide-react";

export interface OrderMetrics {
  total: number;
  new: number;
  accepted: number;
  preparing: number;
  ready: number;
  completed: number;
  cancelled: number;
  totalValuePaise: number;
}

interface OrderMetricsCardsProps {
  metrics: OrderMetrics;
  activeStatusFilter: string;
  onSelectStatus: (status: string) => void;
}

export function OrderMetricsCards({
  metrics,
  activeStatusFilter,
  onSelectStatus,
}: OrderMetricsCardsProps) {
  const cards = [
    {
      id: "ALL",
      label: "Total Orders",
      value: metrics.total,
      icon: ShoppingBag,
      color: "text-foreground",
      bgColor: "bg-surface",
      borderColor: "border-border",
      activeRing: "ring-2 ring-primary border-transparent",
    },
    {
      id: "NEW",
      label: "New Orders",
      value: metrics.new,
      icon: BellRing,
      color: "text-warning ",
      bgColor: "bg-surface",
      borderColor: "border-border",
      activeRing: "ring-2 ring-warning border-transparent",
      highlight: metrics.new > 0,
    },
    {
      id: "ACCEPTED",
      label: "Accepted",
      value: metrics.accepted,
      icon: Clock,
      color: "text-info ",
      bgColor: "bg-surface",
      borderColor: "border-border",
      activeRing: "ring-2 ring-info border-transparent",
    },
    {
      id: "PREPARING",
      label: "Preparing",
      value: metrics.preparing,
      icon: ChefHat,
      color: "text-violet ",
      bgColor: "bg-surface",
      borderColor: "border-border",
      activeRing: "ring-2 ring-violet border-transparent",
    },
    {
      id: "READY",
      label: "Ready for Pickup",
      value: metrics.ready,
      icon: CheckCircle2,
      color: "text-success ",
      bgColor: "bg-surface",
      borderColor: "border-border",
      activeRing: "ring-2 ring-success border-transparent",
      highlight: metrics.ready > 0,
    },
    {
      id: "COMPLETED",
      label: "Completed",
      value: metrics.completed,
      icon: CheckCheck,
      color: "text-success ",
      bgColor: "bg-surface",
      borderColor: "border-border",
      activeRing: "ring-2 ring-success border-transparent",
    },
    {
      id: "CANCELLED",
      label: "Cancelled",
      value: metrics.cancelled,
      icon: XCircle,
      color: "text-destructive ",
      bgColor: "bg-surface",
      borderColor: "border-border",
      activeRing: "ring-2 ring-destructive border-transparent",
    },
    {
      id: "REVENUE",
      label: "Total Value",
      value: formatINR(metrics.totalValuePaise),
      isText: true,
      icon: IndianRupee,
      color: "text-primary",
      bgColor: "bg-surface",
      borderColor: "border-border",
      activeRing: "",
      nonFilterable: true,
    },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
      {cards.map((card) => {
        const Icon = card.icon;
        const isSelected = !card.nonFilterable && activeStatusFilter === card.id;

        return (
          <button
            key={card.id}
            type="button"
            disabled={card.nonFilterable}
            onClick={() => {
              if (!card.nonFilterable) {
                onSelectStatus(card.id);
              }
            }}
            className={`flex flex-col justify-between p-3 rounded-xl border text-left transition relative ${
              card.bgColor
            } ${card.borderColor} ${
              isSelected
                ? card.activeRing + " shadow-sm"
                : card.nonFilterable
                ? "cursor-default"
                : "hover:bg-surface-elevated cursor-pointer"
            }`}
          >
            {card.highlight && (
              <span className="absolute top-2 right-2 flex h-2 w-2">
                <span className="relative inline-flex rounded-full h-2 w-2 bg-warning"></span>
              </span>
            )}

            <div className="flex items-center justify-between w-full">
              <span className="text-[11px] font-semibold text-muted-foreground truncate pr-1">
                {card.label}
              </span>
              <Icon className={`w-3.5 h-3.5 ${card.color} shrink-0`} />
            </div>

            <div className="mt-1.5">
              <span className={`text-base font-black tracking-tight tabular-nums ${card.highlight ? card.color : "text-foreground"}`}>
                {card.value}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
