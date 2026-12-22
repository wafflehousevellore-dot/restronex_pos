"use client";

import React, { useState } from "react";
import { OrderRecord } from "./OrderTable";
import { AlertTriangle, X, Ban } from "lucide-react";

interface OrderCancelModalProps {
  order: OrderRecord | null;
  isOpen: boolean;
  onClose: () => void;
  onConfirmCancel: (orderId: string, reason: string) => Promise<void>;
}

const COMMON_REASONS = [
  "Customer requested cancellation",
  "Item out of stock / ingredient unavailable",
  "Kitchen overloaded / high wait time",
  "Duplicate order created by mistake",
  "Customer unreachable / rejected delivery",
  "Payment failed or declined",
  "Other reason",
];

export function OrderCancelModal({
  order,
  isOpen,
  onClose,
  onConfirmCancel,
}: OrderCancelModalProps) {
  const [selectedReason, setSelectedReason] = useState(COMMON_REASONS[0]);
  const [customReason, setCustomReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isOpen || !order) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalReason = selectedReason === "Other reason" ? customReason.trim() : selectedReason;
    if (!finalReason) return;

    setIsSubmitting(true);
    try {
      await onConfirmCancel(order.id, finalReason);
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-60 overflow-y-auto bg-black/70 backdrop-blur-2xs flex items-center justify-center p-4 animate-in fade-in duration-200">
      <div
        className="w-full max-w-md bg-surface rounded-2xl shadow-xl border border-border overflow-hidden animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <span className="font-black text-sm">Cancel Order #{order.orderNumber}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-muted-foreground hover:text-muted-foreground hover:bg-surface-hover"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-4 space-y-4 text-xs">
          <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/30 text-destructive space-y-1">
            <span className="font-bold block">Important Notice:</span>
            <p>
              Cancelling this order will mark it as <strong>CANCELLED</strong> in audit history.
              Any recipe inventory deductions will be automatically restored, and assigned dining
              tables will be set back to <strong>AVAILABLE</strong>.
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="font-bold text-foreground block">
              Reason for Cancellation <span className="text-destructive">*</span>
            </label>
            <div className="space-y-1.5">
              {COMMON_REASONS.map((reason) => (
                <label
                  key={reason}
                  className={`flex items-center gap-2 p-2 rounded-lg border cursor-pointer transition ${
                    selectedReason === reason
                      ? "border-destructive bg-destructive/6 text-destructive font-semibold"
                      : "border-border hover:bg-surface-elevated text-foreground"
                  }`}
                >
                  <input
                    type="radio"
                    name="cancel_reason"
                    value={reason}
                    checked={selectedReason === reason}
                    onChange={() => setSelectedReason(reason)}
                    className="accent-destructive"
                  />
                  <span>{reason}</span>
                </label>
              ))}
            </div>
          </div>

          {selectedReason === "Other reason" && (
            <div className="space-y-1">
              <label className="font-bold text-foreground block">
                Specify Reason Details <span className="text-destructive">*</span>
              </label>
              <textarea
                required
                rows={2}
                placeholder="Explain why this order is being cancelled..."
                value={customReason}
                onChange={(e) => setCustomReason(e.target.value)}
                className="w-full p-2 border border-border rounded-lg text-xs focus:ring-1 focus:ring-destructive focus:border-destructive focus:outline-none"
              />
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-border">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg border border-border font-semibold text-foreground hover:bg-surface-hover transition"
            >
              Keep Order
            </button>
            <button
              type="submit"
              disabled={isSubmitting || (selectedReason === "Other reason" && !customReason.trim())}
              className="px-4 py-1.5 rounded-lg bg-destructive hover:bg-destructive/85 text-destructive-foreground font-bold transition flex items-center gap-1.5 disabled:opacity-50"
            >
              <Ban className="w-3.5 h-3.5" />
              {isSubmitting ? "Cancelling..." : "Confirm Cancellation"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
