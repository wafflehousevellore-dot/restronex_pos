"use client";

import React from "react";
import { formatINR } from "@/lib/money";
import { 
  Building2, 
  TrendingUp, 
  ShoppingBag, 
  Users, 
  Award, 
  AlertTriangle, 
  CheckCircle2, 
  Layers 
} from "lucide-react";

interface HeadOfficeMetricsCardsProps {
  analytics: {
    totalOutlets: number;
    activeOutlets: number;
    inactiveOutlets: number;
    totalRevenuePaise: number;
    totalOrders: number;
    averageOrderValuePaise: number;
    bestPerformingOutlet: { name: string; revenuePaise: number } | null;
    lowestPerformingOutlet: { name: string; revenuePaise: number } | null;
    maxOutlets: number;
    planName: string;
  };
}

export function HeadOfficeMetricsCards({ analytics }: HeadOfficeMetricsCardsProps) {
  const {
    totalOutlets,
    activeOutlets,
    inactiveOutlets,
    totalRevenuePaise,
    totalOrders,
    averageOrderValuePaise,
    bestPerformingOutlet,
    maxOutlets,
    planName,
  } = analytics;

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
      {/* Outlets & Plan Limit */}
      <div className="bg-surface rounded-2xl p-3.5 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Chain Outlets</span>
          <Building2 className="h-4 w-4 text-primary" />
        </div>
        <div className="mt-2">
          <div className="flex items-baseline justify-between">
            <span className="text-2xl font-black text-foreground">{activeOutlets}</span>
            <span className="text-xs text-muted-foreground font-bold">
              / {maxOutlets} allowed
            </span>
          </div>
          <div className="w-full bg-surface-secondary rounded-full h-1.5 mt-2 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                activeOutlets >= maxOutlets ? "bg-warning" : "bg-primary"
              }`}
              style={{ width: `${Math.min(100, (activeOutlets / maxOutlets) * 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Chain Gross Sales */}
      <div className="col-span-2 md:col-span-1 lg:col-span-1 bg-surface rounded-2xl p-3.5 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Chain Revenue</span>
          <TrendingUp className="h-4 w-4 text-success" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-xl font-black text-foreground">
            {formatINR(totalRevenuePaise)}
          </span>
          <span className="text-[11px] text-muted-foreground font-semibold uppercase">Total</span>
        </div>
      </div>

      {/* Total Orders */}
      <div className="bg-surface rounded-2xl p-3.5 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Total Orders</span>
          <ShoppingBag className="h-4 w-4 text-info" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-2xl font-black text-foreground">{totalOrders}</span>
          <span className="text-xs text-muted-foreground font-medium">Chain Orders</span>
        </div>
      </div>

      {/* Average Order Value (AOV) */}
      <div className="bg-surface rounded-2xl p-3.5 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Chain AOV</span>
          <Layers className="h-4 w-4 text-primary" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-xl font-black text-foreground">
            {formatINR(averageOrderValuePaise)}
          </span>
          <span className="text-[11px] text-muted-foreground font-medium">Per Order</span>
        </div>
      </div>

      {/* Top Performing Outlet */}
      <div className="bg-surface rounded-2xl p-3.5 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Top Branch</span>
          <Award className="h-4 w-4 text-warning" />
        </div>
        <div className="mt-2">
          <div className="text-sm font-black text-foreground">
            {bestPerformingOutlet ? bestPerformingOutlet.name : "N/A"}
          </div>
          <div className="text-xs font-extrabold text-muted-foreground mt-0.5">
            {bestPerformingOutlet ? formatINR(bestPerformingOutlet.revenuePaise) : "₹0"}
          </div>
        </div>
      </div>

      {/* Subscription Tier */}
      <div className="bg-surface rounded-2xl p-3.5 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Plan Tier</span>
          <CheckCircle2 className="h-4 w-4 text-success" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-lg font-black text-foreground uppercase tracking-wide">
            {planName}
          </span>
          <span className="text-[11px] text-success bg-success/15 px-2 py-0.5 rounded-full font-bold">
            Active
          </span>
        </div>
      </div>
    </div>
  );
}
