"use client";

import React, { useState } from "react";
import { 
  X, 
  SlidersHorizontal, 
  Check, 
  AlertCircle, 
  Plus, 
  Minus, 
  Trash2, 
  AlertTriangle 
} from "lucide-react";

type StockAdjustmentAction =
  | "RESTOCK"
  | "SUPPLIER_DELIVERY"
  | "CUSTOMER_RETURN"
  | "WASTE"
  | "DAMAGE"
  | "EXPIRY"
  | "ADJUST";

interface StockAdjustmentModalProps {
  initialItem: any | null;
  allItems: any[];
  initialAction?: StockAdjustmentAction;
  onClose: () => void;
  onSave: (payload: {
    itemId: string;
    action: StockAdjustmentAction;
    quantity: number;
    notes: string;
  }) => Promise<boolean>;
}

export function StockAdjustmentModal({
  initialItem,
  allItems,
  initialAction = "RESTOCK",
  onClose,
  onSave,
}: StockAdjustmentModalProps) {
  const [selectedItemId, setSelectedItemId] = useState(
    initialItem?.id || allItems[0]?.id || ""
  );
  const [action, setAction] = useState<StockAdjustmentAction>(
    initialAction
  );
  const [quantity, setQuantity] = useState("");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedItem = allItems.find((i) => i.id === selectedItemId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItemId) {
      setError("Please select an inventory ingredient.");
      return;
    }
    const qtyNum = parseFloat(quantity);
    if (isNaN(qtyNum) || (action === "ADJUST" ? qtyNum < 0 : qtyNum <= 0)) {
      setError("Please specify a valid adjustment quantity.");
      return;
    }
    if (!notes.trim()) {
      setError("Reason / reference notes are required for audit trail.");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const ok = await onSave({
        itemId: selectedItemId,
        action,
        quantity: qtyNum,
        notes: notes.trim(),
      });
      if (ok) onClose();
    } catch (err: any) {
      setError(err?.message || "Adjustment failed.");
    } finally {
      setLoading(false);
    }
  };

  const actionOptions = [
    { id: "RESTOCK", label: "Inward Restock (+)", desc: "Add stock received from purchase" },
    { id: "SUPPLIER_DELIVERY", label: "Supplier Delivery (+)", desc: "Receive stock from supplier invoice" },
    { id: "CUSTOMER_RETURN", label: "Customer Return (+)", desc: "Returnable stock added back to inventory" },
    { id: "WASTE", label: "Kitchen Wastage (-)", desc: "Record preparation spoilage" },
    { id: "DAMAGE", label: "Damaged Stock (-)", desc: "Broken, spilled or compromised" },
    { id: "EXPIRY", label: "Expired Stock (-)", desc: "Materials passed expiration date" },
    { id: "ADJUST", label: "Physical Count (=)", desc: "Set exact stock from audit count" },
  ];

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/70 backdrop-blur-2xs flex items-center justify-center p-4">
      <div 
        className="w-full max-w-md bg-surface rounded-2xl shadow-2xl border border-border overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 border-b border-border flex items-center justify-between bg-surface-secondary">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-warning/10 text-warning">
              <SlidersHorizontal className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-black text-foreground">Record Stock Adjustment</h3>
              <p className="text-xs text-muted-foreground">Update inventory with immutable audit movement</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-surface-hover text-muted-foreground cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 bg-destructive/10 border border-destructive/30 rounded-xl flex items-center gap-2 text-xs font-semibold text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Action Type */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-foreground">Adjustment Reason / Type</label>
            <select
              value={action}
              onChange={(e) => setAction(e.target.value as any)}
              className="w-full px-3 py-2 bg-surface-secondary border border-border rounded-xl text-xs font-semibold text-foreground"
            >
              {actionOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label} — {opt.desc}
                </option>
              ))}
            </select>
          </div>

          {/* Material Select */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-foreground">Select Raw Material</label>
            <select
              value={selectedItemId}
              onChange={(e) => setSelectedItemId(e.target.value)}
              className="w-full px-3 py-2 bg-surface-secondary border border-border rounded-xl text-xs font-semibold text-foreground"
            >
              {allItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} (Current: {item.currentStock} {item.unit})
                </option>
              ))}
            </select>
          </div>

          {/* Current Stock Snapshot */}
          {selectedItem && (
            <div className="bg-surface-secondary p-3 rounded-2xl border border-border flex items-center justify-between">
              <div>
                <span className="text-[11px] uppercase font-bold text-muted-foreground">Current In-Stock</span>
                <div className="text-sm font-black text-foreground">
                  {selectedItem.currentStock} {selectedItem.unit}
                </div>
              </div>
              <div className="text-right">
                <span className="text-[11px] uppercase font-bold text-muted-foreground">Unit Cost</span>
                <div className="text-sm font-black text-foreground">
                  ₹{(selectedItem.costPerUnitPaise / 100).toFixed(2)} / {selectedItem.unit}
                </div>
              </div>
            </div>
          )}

          {/* Quantity */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-foreground">
              {action === "ADJUST" ? "New Exact Stock Count" : "Quantity to Adjust"}{" "}
              <span className="text-destructive">*</span>
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                step="any"
                min={action === "ADJUST" ? "0" : "0.001"}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="0"
                className="flex-1 px-3.5 py-2 bg-surface-secondary border border-border rounded-xl text-xs font-bold text-foreground"
                required
              />
              <span className="text-xs font-black text-muted-foreground px-2">
                {selectedItem?.unit || "Units"}
              </span>
            </div>
          </div>

          {/* Reason / Notes */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-foreground">
              Mandatory Reason / Audit Notes <span className="text-destructive">*</span>
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Broken packaging during morning prep, or weekly count"
              className="w-full px-3.5 py-2 bg-surface-secondary border border-border rounded-xl text-xs font-semibold text-foreground"
              required
            />
          </div>

          {/* Footer Actions */}
          <div className="flex items-center gap-2 pt-2 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="flex-1 py-2.5 bg-surface-secondary hover:bg-surface-hover text-foreground rounded-xl text-xs font-bold transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 py-2.5 bg-primary hover:bg-primary-hover text-primary-foreground rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
            >
              {loading ? "Recording..." : "Apply Adjustment"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
