"use client";

import React, { useState, useMemo } from "react";
import { formatINR } from "@/lib/money";
import { 
  Search, 
  Filter, 
  AlertTriangle, 
  CheckCircle2, 
  Plus, 
  Minus, 
  Edit2, 
  Trash2, 
  MoreVertical, 
  UtensilsCrossed,
  Boxes
} from "lucide-react";

interface IngredientsTableProps {
  items: any[];
  onQuickRestock: (item: any) => void;
  onQuickWaste: (item: any) => void;
  onEditItem: (item: any) => void;
  onDeleteItem: (itemId: string) => Promise<void>;
}

export function IngredientsTable({
  items,
  onQuickRestock,
  onQuickWaste,
  onEditItem,
  onDeleteItem,
}: IngredientsTableProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "HEALTHY" | "LOW" | "OUT">("ALL");

  const filteredItems = useMemo(() => {
    return items.filter((it) => {
      // Search match
      if (search.trim()) {
        const q = search.toLowerCase().trim();
        if (!it.name.toLowerCase().includes(q) && !(it.unit || "").toLowerCase().includes(q)) {
          return false;
        }
      }
      // Status match
      if (statusFilter === "LOW") return it.isLowStock;
      if (statusFilter === "OUT") return it.isOutOfStock;
      if (statusFilter === "HEALTHY") return !it.isLowStock && !it.isOutOfStock;
      return true;
    });
  }, [items, search, statusFilter]);

  return (
    <div className="space-y-4">
      {/* Search & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-surface p-3 rounded-2xl border border-border shadow-xs">
        {/* Status Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {[
            { id: "ALL", label: "All Items", count: items.length },
            { id: "HEALTHY", label: "Healthy Stock", count: items.filter((i) => !i.isLowStock && !i.isOutOfStock).length },
            { id: "LOW", label: "Low Stock Alert", count: items.filter((i) => i.isLowStock).length, color: "text-amber-600 dark:text-amber-400 bg-amber-500/12" },
            { id: "OUT", label: "Out of Stock", count: items.filter((i) => i.isOutOfStock).length, color: "text-red-600 dark:text-red-400 bg-red-500/12" },
          ].map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setStatusFilter(st.id as any)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                statusFilter === st.id
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "bg-surface-secondary text-muted-foreground hover:text-foreground hover:bg-surface-elevated"
              }`}
            >
              <span>{st.label}</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                  statusFilter === st.id ? "bg-surface/20 text-white" : st.color || "bg-surface-secondary text-foreground"
                }`}
              >
                {st.count}
              </span>
            </button>
          ))}
        </div>

        {/* Search Input */}
        <div className="relative min-w-[240px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search raw material or unit..."
            className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl bg-surface-secondary border border-border text-foreground placeholder-[#718078] focus:outline-none focus:border-primary transition"
          />
        </div>
      </div>

      {/* Table */}
      {filteredItems.length === 0 ? (
        <div className="bg-surface rounded-3xl p-12 text-center border border-border shadow-xs max-w-md mx-auto">
          <Boxes className="h-10 w-10 text-muted-foreground opacity-30 mx-auto mb-2" />
          <h3 className="text-sm font-bold text-foreground">No Ingredients Found</h3>
          <p className="text-xs text-muted-foreground mt-1">
            No stock items match your search or filter. Click &quot;+ New Ingredient&quot; to add raw materials.
          </p>
        </div>
      ) : (
        <div className="bg-surface rounded-2xl border border-border overflow-hidden shadow-xs">
          {/* Mobile Card View (<md) */}
          <div className="md:hidden divide-y divide-[#E5EBE7]">
            {filteredItems.map((item) => {
              const stock = item.currentStock;
              const threshold = item.lowStockThreshold || 5;
              const isOut = item.isOutOfStock;
              const isLow = item.isLowStock;
              const assetValue = item.stockValuePaise || 0;
              const pct = Math.min(100, Math.round((stock / (threshold * 2)) * 100));

              return (
                <div key={item.id} className="p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-extrabold text-foreground text-sm">{item.name}</div>
                      <div className="text-[11px] text-muted-foreground font-medium">
                        Unit: {item.unit} • {formatINR(item.costPerUnitPaise || 0)} / {item.unit}
                      </div>
                    </div>
                    {isOut ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase text-[var(--destructive-text)] bg-destructive/12 border border-destructive/25 px-2.5 py-0.5 rounded-full">
                        Out of Stock
                      </span>
                    ) : isLow ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase text-[var(--warning-text)] bg-warning/14 border border-warning/30 px-2.5 py-0.5 rounded-full">
                        Low Stock
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase text-[var(--success-text)] bg-success/12 border border-success/25 px-2.5 py-0.5 rounded-full">
                        Optimal
                      </span>
                    )}
                  </div>

                  {/* Stock progress bar */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-bold text-foreground">
                        Stock: {stock} {item.unit}
                      </span>
                      <span className="font-semibold text-primary">
                        Value: {formatINR(assetValue)}
                      </span>
                    </div>
                    <div className="w-full bg-surface-secondary rounded-full h-1.5 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isOut ? "bg-red-500" : isLow ? "bg-amber-500" : "bg-primary"
                        }`}
                        style={{ width: `${Math.max(5, pct)}%` }}
                      />
                    </div>
                  </div>

                  {/* Quick Action buttons */}
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] text-muted-foreground">
                      Reorder: {threshold} {item.unit}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onQuickRestock(item)}
                        className="px-2.5 py-1 text-xs font-bold rounded-lg bg-success/12 text-[var(--success-text)] hover:bg-success/20 border border-success/25 transition shadow-2xs"
                      >
                        + Restock
                      </button>
                      <button
                        type="button"
                        onClick={() => onQuickWaste(item)}
                        className="px-2.5 py-1 text-xs font-bold rounded-lg bg-amber-500/12 text-amber-600 dark:text-amber-400 hover:bg-amber-100 transition shadow-2xs"
                      >
                        Waste
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditItem(item)}
                        className="p-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-surface-secondary transition shadow-2xs"
                        title="Edit Ingredient"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table View */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-secondary border-b border-border text-muted-foreground uppercase text-[10px] font-black tracking-wider">
                <tr>
                  <th className="py-3 px-4">Raw Ingredient</th>
                  <th className="py-3 px-4">Stock Level</th>
                  <th className="py-3 px-4">Health Status</th>
                  <th className="py-3 px-4">Reorder Level</th>
                  <th className="py-3 px-4">Cost / Unit</th>
                  <th className="py-3 px-4">Asset Value</th>
                  <th className="py-3 px-4">Recipes</th>
                  <th className="py-3 px-4 text-right">Quick Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EBE7]">
                {filteredItems.map((item) => {
                  const stock = item.currentStock;
                  const threshold = item.lowStockThreshold || 5;
                  const isOut = item.isOutOfStock;
                  const isLow = item.isLowStock;
                  const assetValue = item.stockValuePaise || 0;

                  // Progress percentage against 2x threshold
                  const pct = Math.min(100, Math.round((stock / (threshold * 2)) * 100));

                  return (
                    <tr key={item.id} className="hover:bg-surface-secondary/70 transition">
                      <td className="py-3.5 px-4">
                        <div className="font-extrabold text-foreground text-sm">{item.name}</div>
                        <div className="text-[11px] text-muted-foreground uppercase font-semibold">
                          Unit: {item.unit}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 min-w-[140px]">
                        <div className="flex items-baseline justify-between mb-1">
                          <span className="font-black text-foreground text-sm">
                            {stock} {item.unit}
                          </span>
                        </div>
                        <div className="w-full bg-surface-secondary rounded-full h-1.5 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              isOut ? "bg-red-500" : isLow ? "bg-amber-500" : "bg-primary"
                            }`}
                            style={{ width: `${Math.max(5, pct)}%` }}
                          />
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        {isOut ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-red-600 dark:text-red-400 bg-red-100 px-2.5 py-0.5 rounded-full">
                            <span className="h-1.5 w-1.5 rounded-full bg-red-600" />
                            Out of Stock
                          </span>
                        ) : isLow ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-amber-600 dark:text-amber-400 bg-amber-100 px-2.5 py-0.5 rounded-full">
                            <span className="h-1.5 w-1.5 rounded-full bg-amber-600 animate-pulse" />
                            Low Stock
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-emerald-800 dark:text-emerald-300 bg-emerald-100 px-2.5 py-0.5 rounded-full">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                            Optimal
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="font-bold text-muted-foreground">
                          {threshold} {item.unit}
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="font-bold text-foreground">
                          {formatINR(item.costPerUnitPaise || 0)} / {item.unit}
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="font-black text-primary">{formatINR(assetValue)}</span>
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="inline-flex items-center gap-1 font-semibold text-muted-foreground bg-surface-secondary px-2 py-0.5 rounded-lg text-xs">
                          <UtensilsCrossed className="h-3 w-3 text-primary" />
                          <span>{item.recipesCount || 0} dishes</span>
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {/* Quick Restock */}
                          <button
                            type="button"
                            onClick={() => onQuickRestock(item)}
                            className="p-1.5 bg-success/12 hover:bg-success/20 text-[var(--success-text)] border border-success/25 rounded-lg transition cursor-pointer"
                            title="Quick Inward / Restock"
                          >
                            <Plus className="h-4 w-4" />
                          </button>

                          {/* Quick Spoilage */}
                          <button
                            type="button"
                            onClick={() => onQuickWaste(item)}
                            className="p-1.5 bg-destructive/12 hover:bg-destructive/20 text-[var(--destructive-text)] border border-destructive/25 rounded-lg transition cursor-pointer"
                            title="Record Spoilage / Wastage"
                          >
                            <Minus className="h-4 w-4" />
                          </button>

                          {/* Edit Item */}
                          <button
                            type="button"
                            onClick={() => onEditItem(item)}
                            className="p-1.5 hover:bg-surface-elevated text-muted-foreground hover:text-foreground rounded-lg transition cursor-pointer"
                            title="Edit Ingredient"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>

                          {/* Delete Item */}
                          <button
                            type="button"
                            onClick={() => onDeleteItem(item.id)}
                            className="p-1.5 hover:bg-red-500/12 text-gray-400 hover:text-red-600 rounded-lg transition cursor-pointer"
                            title="Delete Ingredient"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
