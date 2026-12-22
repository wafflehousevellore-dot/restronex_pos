"use client";

import React, { useState } from "react";
import {
  CheckSquare,
  AlertTriangle,
  FolderTree,
  DollarSign,
  X,
  CheckCircle2,
  Percent,
} from "lucide-react";
import { CategoryData } from "./MenuCategorySidebar";

interface BulkOperationsBarProps {
  selectedCount: number;
  categories: CategoryData[];
  onMarkStock: (isSoldOut: boolean) => Promise<void>;
  onMarkActive: (isActive: boolean) => Promise<void>;
  onBulkCategory: (categoryId: string) => Promise<void>;
  onBulkPrice: (pct: number, flatPaise: number) => Promise<void>;
  onClearSelection: () => void;
}

export function BulkOperationsBar({
  selectedCount,
  categories,
  onMarkStock,
  onMarkActive,
  onBulkCategory,
  onBulkPrice,
  onClearSelection,
}: BulkOperationsBarProps) {
  const [selectedCatId, setSelectedCatId] = useState("");
  const [priceAdjustType, setPriceAdjustType] = useState<"PERCENT" | "FLAT">("PERCENT");
  const [priceAdjustValue, setPriceAdjustValue] = useState("");
  const [showPriceModal, setShowPriceModal] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  if (selectedCount === 0) return null;

  const handleApplyCategory = async () => {
    if (!selectedCatId) return;
    setIsProcessing(true);
    try {
      await onBulkCategory(selectedCatId);
      setSelectedCatId("");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleApplyPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseFloat(priceAdjustValue);
    if (isNaN(val)) return;

    setIsProcessing(true);
    try {
      if (priceAdjustType === "PERCENT") {
        await onBulkPrice(val, 0);
      } else {
        await onBulkPrice(0, Math.round(val * 100)); // convert rupees to paise
      }
      setShowPriceModal(false);
      setPriceAdjustValue("");
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <>
      <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-surface-elevated text-foreground px-4 py-2.5 rounded-2xl shadow-2xl border border-border flex flex-wrap items-center gap-3 animate-in slide-in-from-bottom-5 duration-200">
        <div className="flex items-center gap-2 pr-2 border-r border-border">
          <CheckSquare className="w-4 h-4 text-primary" />
          <span className="text-xs font-bold whitespace-nowrap">
            {selectedCount} {selectedCount === 1 ? "item" : "items"} selected
          </span>
        </div>

        {/* Quick Stock Actions */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={isProcessing}
            onClick={() => onMarkStock(false)}
            className="px-2.5 py-1 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold transition flex items-center gap-1"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            In-Stock
          </button>
          <button
            type="button"
            disabled={isProcessing}
            onClick={() => onMarkStock(true)}
            className="px-2.5 py-1 rounded-lg bg-destructive hover:bg-destructive/85 text-destructive-foreground text-xs font-bold transition flex items-center gap-1"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Out-of-Stock
          </button>
        </div>

        {/* Category Reassign Dropdown */}
        <div className="flex items-center gap-1.5 border-l border-border pl-2">
          <select
            value={selectedCatId}
            onChange={(e) => setSelectedCatId(e.target.value)}
            className="px-2 py-1 text-xs bg-surface-elevated border border-border rounded-lg text-foreground font-medium focus:outline-none"
          >
            <option value="">Move Category...</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {selectedCatId && (
            <button
              type="button"
              disabled={isProcessing}
              onClick={handleApplyCategory}
              className="px-2 py-1 rounded bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold transition"
            >
              Apply
            </button>
          )}
        </div>

        {/* Price Adjustment Trigger */}
        <button
          type="button"
          onClick={() => setShowPriceModal(true)}
          className="px-2.5 py-1 rounded-lg bg-surface-elevated hover:bg-surface-hover border border-border text-foreground text-xs font-bold transition flex items-center gap-1"
        >
          <DollarSign className="w-3.5 h-3.5" />
          Adjust Prices
        </button>

        {/* Deselect All */}
        <button
          type="button"
          onClick={onClearSelection}
          className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-surface-hover transition ml-1"
          title="Clear Selection"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Price Adjustment Modal */}
      {showPriceModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-2xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-surface rounded-2xl shadow-xl border border-border overflow-hidden">
            <div className="p-4 border-b border-border flex items-center justify-between">
              <span className="font-bold text-sm text-foreground">
                Adjust Prices for {selectedCount} Products
              </span>
              <button
                type="button"
                onClick={() => setShowPriceModal(false)}
                className="p-1 rounded text-muted-foreground hover:text-muted-foreground"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleApplyPrice} className="p-4 space-y-3 text-xs">
              <div className="flex rounded-lg border border-border p-0.5 bg-surface-secondary">
                <button
                  type="button"
                  onClick={() => setPriceAdjustType("PERCENT")}
                  className={`flex-1 py-1 font-bold rounded-md transition ${
                    priceAdjustType === "PERCENT"
                      ? "bg-surface text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Percentage (%)
                </button>
                <button
                  type="button"
                  onClick={() => setPriceAdjustType("FLAT")}
                  className={`flex-1 py-1 font-bold rounded-md transition ${
                    priceAdjustType === "FLAT"
                      ? "bg-surface text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Flat Rupee (₹)
                </button>
              </div>

              <div>
                <label className="font-bold text-foreground block mb-1">
                  {priceAdjustType === "PERCENT"
                    ? "Percentage Adjustment (e.g. +10 or -5)"
                    : "Rupee Adjustment (e.g. +20 or -15)"}
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  placeholder={priceAdjustType === "PERCENT" ? "10 for +10%" : "20 for +₹20"}
                  value={priceAdjustValue}
                  onChange={(e) => setPriceAdjustValue(e.target.value)}
                  className="w-full p-2 border border-border rounded-lg text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setShowPriceModal(false)}
                  className="px-3 py-1.5 rounded-lg border border-border text-muted-foreground font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isProcessing}
                  className="px-4 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground font-bold"
                >
                  {isProcessing ? "Updating..." : "Update Prices"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
