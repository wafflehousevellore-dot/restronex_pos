"use client";

import React, { useState } from "react";
import { apiFetch } from "@/lib/api";
import { AlertTriangle, Check, Plus, RefreshCw } from "lucide-react";

interface LowStockAlertsPanelProps {
  items: any[];
  onQuickRestock: (item: any) => void;
  onRefresh: () => void;
}

export function LowStockAlertsPanel({
  items,
  onQuickRestock,
  onRefresh,
}: LowStockAlertsPanelProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [reorderInput, setReorderInput] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);

  const alertItems = items.filter((it) => it.isOutOfStock || it.isLowStock);

  const handleSaveReorderLevel = async (itemId: string) => {
    const val = parseFloat(reorderInput);
    if (!Number.isFinite(val) || val < 0) return;
    setSavingId(itemId);
    try {
      const res = await apiFetch("/api/inventory", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId, reorderLevel: val, lowStockThreshold: val }),
      });
      if (res.ok) {
        setEditingId(null);
        onRefresh();
      }
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-surface p-4 rounded-2xl border border-border">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-warning/15 text-warning flex items-center justify-center shrink-0">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-black text-foreground">
              Low-Stock &amp; Reorder Alerts ({alertItems.length})
            </h2>
            <p className="text-xs text-muted-foreground">
              Configure reorder levels per product/outlet and replenish suggested quantities.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface-elevated border border-border text-xs font-bold text-muted-foreground hover:text-foreground cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {alertItems.length === 0 ? (
        <div className="bg-surface rounded-2xl border border-border p-10 text-center">
          <p className="text-sm font-bold text-success">All stock levels are healthy</p>
          <p className="text-xs text-muted-foreground mt-1">
            No items are currently below their configured reorder level.
          </p>
        </div>
      ) : (
        <div className="bg-surface rounded-2xl border border-border overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-secondary border-b border-border text-muted-foreground uppercase text-[11px] font-black tracking-wider">
                <tr>
                  <th className="py-3 px-4">Product</th>
                  <th className="py-3 px-4">Outlet</th>
                  <th className="py-3 px-4">Current Stock</th>
                  <th className="py-3 px-4">Reorder Level</th>
                  <th className="py-3 px-4">Suggested Replenish</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {alertItems.map((it) => {
                  const threshold = it.effectiveThreshold ?? it.reorderLevel ?? it.lowStockThreshold ?? 5;
                  const suggested =
                    it.suggestedReorderQty ?? Math.max(0, Number((threshold * 2 - it.currentStock).toFixed(2)));
                  const isEditing = editingId === it.id;

                  return (
                    <tr key={it.id} className="hover:bg-surface-elevated">
                      <td className="py-3 px-4">
                        <div className="font-bold text-foreground">{it.name}</div>
                        <span
                          className={`inline-block mt-0.5 text-[11px] font-bold px-2 py-0.5 rounded-full ${
                            it.isOutOfStock
                              ? "bg-destructive/15 text-destructive"
                              : "bg-warning/15 text-warning"
                          }`}
                        >
                          {it.isOutOfStock ? "OUT OF STOCK" : "LOW STOCK"}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-muted-foreground">
                        {it.outlet?.name || "All Outlets"}
                      </td>
                      <td className="py-3 px-4 font-bold text-foreground">
                        {it.currentStock} {it.unit}
                      </td>
                      <td className="py-3 px-4">
                        {isEditing ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min="0"
                              step="0.5"
                              value={reorderInput}
                              onChange={(e) => setReorderInput(e.target.value)}
                              className="w-20 px-2 py-1 rounded-lg bg-background border border-border text-xs text-foreground"
                            />
                            <button
                              type="button"
                              disabled={savingId === it.id}
                              onClick={() => handleSaveReorderLevel(it.id)}
                              className="p-1.5 rounded-lg bg-primary text-primary-foreground cursor-pointer"
                            >
                              <Check className="h-3 w-3" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(it.id);
                              setReorderInput(String(threshold));
                            }}
                            className="text-muted-foreground hover:text-primary underline underline-offset-2 cursor-pointer"
                          >
                            {threshold} {it.unit}
                          </button>
                        )}
                      </td>
                      <td className="py-3 px-4 font-bold text-primary">
                        +{suggested} {it.unit}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onQuickRestock(it)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Stock IN</span>
                        </button>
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
