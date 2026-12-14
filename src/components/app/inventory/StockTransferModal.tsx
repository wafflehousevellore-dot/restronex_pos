"use client";

import React, { useState } from "react";
import { 
  X, 
  ArrowRightLeft, 
  Check, 
  AlertCircle 
} from "lucide-react";

interface StockTransferModalProps {
  outlets: any[];
  currentOutletId: string;
  allItems: any[];
  onClose: () => void;
  onSave: (payload: {
    itemId: string;
    fromOutletId: string;
    outletId: string;
    toOutletId: string;
    targetOutletId: string;
    quantity: number;
    notes: string;
  }) => Promise<boolean>;
}

export function StockTransferModal({
  outlets,
  currentOutletId,
  allItems,
  onClose,
  onSave,
}: StockTransferModalProps) {
  const initialSource =
    currentOutletId && currentOutletId !== "ALL" ? currentOutletId : "";
  const [sourceOutletId, setSourceOutletId] = useState(initialSource);
  const [targetOutletId, setTargetOutletId] = useState(
    initialSource ? outlets.find((o) => o.id !== initialSource)?.id || "" : ""
  );
  const [selectedItemId, setSelectedItemId] = useState(allItems[0]?.id || "");
  const [quantity, setQuantity] = useState("");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedItem = allItems.find((i) => i.id === selectedItemId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceOutletId || sourceOutletId === "ALL" || !targetOutletId || targetOutletId === "ALL") {
      setError("Please select both source and destination outlets.");
      return;
    }
    if (sourceOutletId === targetOutletId) {
      setError("Source and destination outlets must be different.");
      return;
    }
    const qty = parseFloat(quantity);
    if (isNaN(qty) || qty <= 0) {
      setError("Please specify a valid transfer quantity.");
      return;
    }
    if (selectedItem && selectedItem.currentStock < qty) {
      setError(`Insufficient stock. Available: ${selectedItem.currentStock} ${selectedItem.unit}`);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const ok = await onSave({
        itemId: selectedItemId,
        fromOutletId: sourceOutletId,
        outletId: sourceOutletId,
        toOutletId: targetOutletId,
        targetOutletId,
        quantity: qty,
        notes: notes.trim(),
      });
      if (ok) onClose();
    } catch (err: any) {
      setError(err?.message || "Transfer failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 backdrop-blur-2xs flex items-center justify-center p-4">
      <div 
        className="w-full max-w-md bg-[#12141C] rounded-3xl shadow-2xl border border-[#292E3A] overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 border-b border-[#292E3A] flex items-center justify-between bg-[#191D27]">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-blue-50 text-blue-600">
              <ArrowRightLeft className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-black text-[#F3F4F6]">Inter-Branch Stock Transfer</h3>
              <p className="text-xs text-[#9CA3AF]">Transfer raw materials between outlet locations</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-[#292E3A] text-[#9CA3AF] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl flex items-center gap-2 text-xs font-semibold text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Outlets Selection */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#F3F4F6]">From Outlet</label>
              <select
                value={sourceOutletId}
                onChange={(e) => setSourceOutletId(e.target.value)}
                className="w-full px-3 py-2 bg-[#12141C] border border-[#292E3A] rounded-xl text-xs font-semibold text-[#F3F4F6]"
              >
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-[#F3F4F6]">To Outlet</label>
              <select
                value={targetOutletId}
                onChange={(e) => setTargetOutletId(e.target.value)}
                className="w-full px-3 py-2 bg-[#12141C] border border-[#292E3A] rounded-xl text-xs font-semibold text-[#F3F4F6]"
              >
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Material Select */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-[#F3F4F6]">Raw Material to Transfer</label>
            <select
              value={selectedItemId}
              onChange={(e) => setSelectedItemId(e.target.value)}
              className="w-full px-3 py-2 bg-[#12141C] border border-[#292E3A] rounded-xl text-xs font-semibold text-[#F3F4F6]"
            >
              {allItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.currentStock} {item.unit} available)
                </option>
              ))}
            </select>
          </div>

          {/* Quantity */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-[#F3F4F6]">Transfer Quantity</label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                step="any"
                min="0.1"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="0"
                className="flex-1 px-3.5 py-2 bg-[#12141C] border border-[#292E3A] rounded-xl text-xs font-bold text-[#F3F4F6]"
                required
              />
              <span className="text-xs font-black text-[#9CA3AF] px-2">
                {selectedItem?.unit || "Units"}
              </span>
            </div>
          </div>

          {/* Notes */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-[#F3F4F6]">Transfer Reason / Dispatch Notes</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Replenishing weekend stock for rooftop kitchen"
              className="w-full px-3.5 py-2 bg-[#12141C] border border-[#292E3A] rounded-xl text-xs font-semibold text-[#F3F4F6]"
            />
          </div>

          {/* Footer Actions */}
          <div className="flex items-center gap-2 pt-2 border-t border-[#292E3A]">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="flex-1 py-2.5 bg-[#191D27] hover:bg-[#292E3A] text-[#F3F4F6] rounded-xl text-xs font-bold transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 py-2.5 bg-[#F97316] hover:bg-[#EA580C] text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
            >
              {loading ? "Processing..." : "Confirm Transfer"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
