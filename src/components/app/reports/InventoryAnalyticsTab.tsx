"use client";

import React from "react";
import {
  Package,
  AlertTriangle,
  Boxes,
  Truck,
  ArrowDownLeft,
  ArrowUpRight,
  TrendingDown,
} from "lucide-react";
import { EnterpriseReportingPayload } from "@/lib/enterprise-reporting";

interface InventoryAnalyticsTabProps {
  data: EnterpriseReportingPayload;
}

export function InventoryAnalyticsTab({ data }: InventoryAnalyticsTabProps) {
  const ia = data.inventoryAnalytics;

  return (
    <div className="space-y-6">
      {/* 1. Inventory KPIs Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-success/30 bg-success/6 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-success uppercase">Total Inventory Valuation</div>
          <div className="text-2xl font-black text-success mt-1">
            ₹{Math.round(ia.totalValuationPaise / 100).toLocaleString()}
          </div>
          <p className="text-[11px] text-success mt-0.5">{ia.totalItemsCount} raw ingredient items</p>
        </div>

        <div className="rounded-2xl border border-warning/30 bg-warning/6 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-warning uppercase">Low Stock Warnings</div>
          <div className="text-2xl font-black text-warning mt-1">{ia.lowStockCount}</div>
          <p className="text-[11px] text-warning mt-0.5">Below reorder threshold</p>
        </div>

        <div className="rounded-2xl border border-destructive/30 bg-destructive/6 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-destructive uppercase">Out of Stock Items</div>
          <div className="text-2xl font-black text-destructive mt-1">{ia.outOfStockCount}</div>
          <p className="text-[11px] text-destructive mt-0.5">Zero stock on hand</p>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
          <div className="text-[11px] font-bold text-muted-foreground uppercase">Procurement Spend</div>
          <div className="text-2xl font-black text-foreground mt-1">
            ₹{Math.round(ia.purchasesTotalPaise / 100).toLocaleString()}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">Across purchase orders</p>
        </div>
      </div>

      {/* 2. Low Stock Alerts & Reorder Table */}
      <div className="rounded-2xl border border-warning/30 bg-surface shadow-xs overflow-hidden">
        <div className="border-b border-warning/30 px-6 py-4 bg-warning/6 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-warning" />
            <h3 className="text-sm font-black text-warning">
              Low Stock & Reorder Requirement Alerts ({ia.lowStockAlerts.length})
            </h3>
          </div>
          <span className="text-[11px] font-bold text-warning">
            Immediate purchase requisition recommended
          </span>
        </div>

        <div className="overflow-x-auto max-h-[300px] scrollbar-thin">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-secondary text-[11px] font-bold uppercase text-muted-foreground sticky top-0">
              <tr>
                <th className="py-2.5 px-4">Ingredient Item</th>
                <th className="py-2.5 px-3">Unit</th>
                <th className="py-2.5 px-3 text-right">Current Stock</th>
                <th className="py-2.5 px-3 text-right">Threshold</th>
                <th className="py-2.5 px-3 text-right">Unit Cost</th>
                <th className="py-2.5 px-4 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground">
              {ia.lowStockAlerts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-xs text-muted-foreground">
                    All stock levels healthy. No items below threshold.
                  </td>
                </tr>
              ) : (
                ia.lowStockAlerts.map((item) => (
                  <tr key={item.id} className="hover:bg-surface-elevated transition">
                    <td className="py-2.5 px-4 font-bold">{item.name}</td>
                    <td className="py-2.5 px-3 text-[11px] text-muted-foreground">{item.unit}</td>
                    <td className="py-2.5 px-3 text-right font-black text-warning">
                      {item.currentStock}
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold text-muted-foreground">
                      {item.threshold}
                    </td>
                    <td className="py-2.5 px-3 text-right text-muted-foreground">
                      ₹{(item.costPerUnitPaise / 100).toFixed(2)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-black uppercase ${
                          item.currentStock <= 0
                            ? "bg-destructive/15 text-destructive border border-destructive/30"
                            : "bg-warning/15 text-warning border border-warning/30"
                        }`}
                      >
                        {item.currentStock <= 0 ? "OUT_OF_STOCK" : "LOW_STOCK"}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. Movements & Supplier Procurement Grid */}
      <div className="grid md:grid-cols-2 gap-4">
        {/* Stock Movements */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <h3 className="text-xs font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
              <Boxes className="h-4 w-4 text-primary" /> Stock Movements Ledger
            </h3>
          </div>

          <div className="divide-y divide-border">
            {ia.stockMovements.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                No stock movements logged in this period.
              </div>
            ) : (
              ia.stockMovements.map((sm) => (
                <div key={sm.type} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-bold text-foreground">{sm.type}</div>
                    <div className="text-[11px] text-muted-foreground">{sm.count} movement transactions</div>
                  </div>
                  <div className="font-black text-foreground">
                    {sm.totalQty} units
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Supplier Breakdown */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <h3 className="text-xs font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
              <Truck className="h-4 w-4 text-primary" /> Supplier Purchase Analysis
            </h3>
          </div>

          <div className="divide-y divide-border">
            {ia.suppliersBreakdown.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                No purchase orders raised in this period.
              </div>
            ) : (
              ia.suppliersBreakdown.map((s) => (
                <div key={s.supplierName} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-bold text-foreground">{s.supplierName}</div>
                    <div className="text-[11px] text-muted-foreground">{s.poCount} purchase orders</div>
                  </div>
                  <div className="font-black text-foreground">
                    ₹{Math.round(s.totalPaise / 100).toLocaleString()}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
