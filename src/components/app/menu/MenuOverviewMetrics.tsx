"use client";

import React from "react";
import {
  Utensils,
  CheckCircle2,
  XCircle,
  FolderTree,
  AlertTriangle,
  Layers,
  Leaf,
  Beef,
} from "lucide-react";

export interface MenuMetricsData {
  totalProducts: number;
  activeProducts: number;
  inactiveProducts: number;
  outOfStockProducts: number;
  productsWithModifiers: number;
  categoriesCount: number;
  vegCount: number;
  nonVegCount: number;
}

interface MenuOverviewMetricsProps {
  metrics: MenuMetricsData;
  activeFilter: string;
  onFilterSelect: (filter: string) => void;
}

export function MenuOverviewMetrics({
  metrics,
  activeFilter,
  onFilterSelect,
}: MenuOverviewMetricsProps) {
  const cards = [
    {
      id: "ALL",
      label: "Total Products",
      value: metrics.totalProducts,
      icon: Utensils,
      color: "text-foreground",
      bgColor: "bg-surface",
      borderColor: "border-border",
      ring: "ring-2 ring-border",
    },
    {
      id: "ACTIVE",
      label: "Active Products",
      value: metrics.activeProducts,
      icon: CheckCircle2,
      color: "text-success ",
      bgColor: "bg-surface",
      borderColor: "border-border",
      ring: "ring-2 ring-success",
    },
    {
      id: "OUT_OF_STOCK",
      label: "Out of Stock",
      value: metrics.outOfStockProducts,
      icon: AlertTriangle,
      color: "text-destructive ",
      bgColor: "bg-surface",
      borderColor: "border-border",
      ring: "ring-2 ring-destructive",
      highlight: metrics.outOfStockProducts > 0,
    },
    {
      id: "CATEGORIES",
      label: "Categories",
      value: metrics.categoriesCount,
      icon: FolderTree,
      color: "text-info ",
      bgColor: "bg-surface",
      borderColor: "border-border",
      ring: "ring-2 ring-info",
      nonFilterable: true,
    },
    {
      id: "WITH_MODIFIERS",
      label: "With Modifiers",
      value: metrics.productsWithModifiers,
      icon: Layers,
      color: "text-violet ",
      bgColor: "bg-surface",
      borderColor: "border-border",
      ring: "ring-2 ring-violet",
    },
    {
      id: "VEG",
      label: "Pure Veg Items",
      value: metrics.vegCount,
      icon: Leaf,
      color: "text-success ",
      bgColor: "bg-surface",
      borderColor: "border-border",
      ring: "ring-2 ring-success",
    },
    {
      id: "NON_VEG",
      label: "Non-Veg Items",
      value: metrics.nonVegCount,
      icon: Beef,
      color: "text-destructive ",
      bgColor: "bg-surface",
      borderColor: "border-border",
      ring: "ring-2 ring-destructive",
    },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
      {cards.map((card) => {
        const Icon = card.icon;
        const isSelected = !card.nonFilterable && activeFilter === card.id;

        return (
          <button
            key={card.id}
            type="button"
            disabled={card.nonFilterable}
            onClick={() => {
              if (!card.nonFilterable) {
                onFilterSelect(card.id);
              }
            }}
            className={`flex flex-col justify-between p-3 rounded-xl border text-left transition relative ${
              card.bgColor
            } ${card.borderColor} ${
              isSelected
                ? card.ring + " shadow-sm border-transparent"
                : card.nonFilterable
                ? "cursor-default"
                : "hover:bg-surface-elevated cursor-pointer"
            }`}
          >
            {card.highlight && (
              <span className="absolute top-2 right-2 flex h-2 w-2">
                <span className="relative inline-flex rounded-full h-2 w-2 bg-destructive"></span>
              </span>
            )}

            <div className="flex items-center justify-between w-full">
              <span className="text-[11px] font-semibold text-muted-foreground truncate pr-1">
                {card.label}
              </span>
              <Icon className={`w-3.5 h-3.5 ${card.color} shrink-0`} />
            </div>

            <div className="mt-1.5">
              <span className={`text-lg font-black tracking-tight tabular-nums ${card.highlight ? card.color : "text-foreground"}`}>
                {card.value}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
