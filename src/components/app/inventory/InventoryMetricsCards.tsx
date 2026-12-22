"use client";

import React from "react";
import { formatINR } from "@/lib/money";
import { 
  Boxes, 
  AlertTriangle, 
  TrendingDown, 
  TrendingUp, 
  ShoppingBag, 
  Trash2, 
  CheckCircle2, 
  Store,
  Clock,
  Layers
} from "lucide-react";

interface InventoryMetricsCardsProps {
  metrics: {
    totalItems: number;
    totalAvailableStock?: number;
    totalStockValuePaise: number;
    lowStockCount: number;
    outOfStockCount: number;
    expiringCount?: number;
    pendingPurchaseOrders: number;
    totalPurchasesCount?: number;
    totalPurchasesValuePaise?: number;
    totalBulkSalesCount?: number;
    totalBulkSalesValuePaise?: number;
    inventoryWastagePaise?: number;
    todayConsumptionPaise: number;
    todayWastagePaise: number;
  };
}

export function InventoryMetricsCards({ metrics }: InventoryMetricsCardsProps) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3">
      {/* Total Items */}
      <div className="bg-surface rounded-2xl p-3 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Total Items</span>
          <Boxes className="h-4 w-4 text-primary" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-xl font-black text-foreground">{metrics.totalItems}</span>
          <span className="text-[11px] text-muted-foreground font-medium">Catalog</span>
        </div>
      </div>

      {/* Total Asset Valuation */}
      <div className="bg-surface rounded-2xl p-3 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Valuation</span>
          <TrendingUp className="h-4 w-4 text-success" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-base font-black text-foreground">
            {formatINR(metrics.totalStockValuePaise)}
          </span>
          <span className="text-[11px] text-muted-foreground font-bold uppercase">Assets</span>
        </div>
      </div>

      {/* Low Stock Alert */}
      <div className="bg-surface rounded-2xl p-3 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span className="flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-warning" />
            Low Stock
          </span>
          <AlertTriangle className="h-4 w-4 text-warning" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-xl font-black text-warning">{metrics.lowStockCount}</span>
          <span className="text-[11px] text-muted-foreground font-medium">Reorder</span>
        </div>
      </div>

      {/* Out of Stock Alert */}
      <div className="bg-surface rounded-2xl p-3 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span className="flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-destructive" />
            Stockout
          </span>
          <AlertTriangle className="h-4 w-4 text-destructive" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-xl font-black text-destructive">{metrics.outOfStockCount}</span>
          <span className="text-[11px] text-muted-foreground font-medium">Zero Stock</span>
        </div>
      </div>

      {/* Expiring Soon */}
      <div className="bg-surface rounded-2xl p-3 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Expiring</span>
          <Clock className="h-4 w-4 text-violet" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-xl font-black text-foreground">{metrics.expiringCount || 0}</span>
          <span className="text-[11px] text-muted-foreground font-medium">&lt;30 Days</span>
        </div>
      </div>

      {/* Bulk Sales */}
      <div className="bg-surface rounded-2xl p-3 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Bulk Sales</span>
          <Store className="h-4 w-4 text-warning" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-base font-black text-foreground">
            {formatINR(metrics.totalBulkSalesValuePaise || 0)}
          </span>
          <span className="text-[11px] text-muted-foreground font-bold uppercase">{metrics.totalBulkSalesCount || 0} Orders</span>
        </div>
      </div>

      {/* Total Purchases */}
      <div className="bg-surface rounded-2xl p-3 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Purchases</span>
          <ShoppingBag className="h-4 w-4 text-info" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-base font-black text-foreground">
            {formatINR(metrics.totalPurchasesValuePaise || 0)}
          </span>
          <span className="text-[11px] text-muted-foreground font-bold uppercase">{metrics.pendingPurchaseOrders} Inward</span>
        </div>
      </div>

      {/* Wastage */}
      <div className="bg-surface rounded-2xl p-3 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Wastage</span>
          <Trash2 className="h-4 w-4 text-destructive" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-base font-black text-foreground">
            {formatINR(metrics.inventoryWastagePaise || metrics.todayWastagePaise)}
          </span>
          <span className="text-[11px] text-muted-foreground font-bold uppercase">Loss</span>
        </div>
      </div>
    </div>
  );
}
