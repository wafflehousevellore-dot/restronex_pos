"use client";

import * as React from "react";
import { X, Banknote, QrCode, CreditCard } from "lucide-react";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";

export interface SplitPaymentResult {
  cashPaise: number;
  upiPaise: number;
  cardPaise: number;
}

export interface POSSplitPaymentModalProps {
  open: boolean;
  onClose: () => void;
  totalPaise: number;
  onConfirmSplit: (split: SplitPaymentResult) => void;
}

function formatPaiseForInput(paise: number): string {
  if (paise <= 0) return "";
  if (paise % 100 === 0) return String(paise / 100);
  return (paise / 100).toFixed(2);
}

function parseRupeesInputToPaise(raw: string): { valid: boolean; paise: number } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true, paise: 0 };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { valid: false, paise: 0 };
  }
  return { valid: true, paise: Math.round(parsed * 100) };
}

export function POSSplitPaymentModal({
  open,
  onClose,
  totalPaise,
  onConfirmSplit,
}: POSSplitPaymentModalProps) {
  const [cashInput, setCashInput] = React.useState<string>("");
  const [upiInput, setUpiInput] = React.useState<string>("");
  const [cardInput, setCardInput] = React.useState<string>("");

  React.useEffect(() => {
    if (open) {
      // Exact minor-unit 50/50 split: remainder 1 paisa allocated deterministically to UPI
      const halfPaise = Math.floor(totalPaise / 2);
      const remainderPaise = totalPaise - halfPaise;
      setCashInput(formatPaiseForInput(halfPaise));
      setUpiInput(formatPaiseForInput(remainderPaise));
      setCardInput("");
    }
  }, [open, totalPaise]);

  if (!open) return null;

  const cashParsed = parseRupeesInputToPaise(cashInput);
  const upiParsed = parseRupeesInputToPaise(upiInput);
  const cardParsed = parseRupeesInputToPaise(cardInput);

  const hasInvalid = !cashParsed.valid || !upiParsed.valid || !cardParsed.valid;
  const totalPaidPaise = cashParsed.paise + upiParsed.paise + cardParsed.paise;
  const remainingPaise = totalPaise - totalPaidPaise;
  const isExact = !hasInvalid && totalPaise > 0 && remainingPaise === 0;

  const handleFillRemaining = (method: "cash" | "upi" | "card") => {
    const othersPaise =
      method === "cash"
        ? upiParsed.paise + cardParsed.paise
        : method === "upi"
        ? cashParsed.paise + cardParsed.paise
        : cashParsed.paise + upiParsed.paise;

    const remainingForMethod = Math.max(0, totalPaise - othersPaise);
    const formatted = formatPaiseForInput(remainingForMethod);

    if (method === "cash") setCashInput(formatted);
    else if (method === "upi") setUpiInput(formatted);
    else if (method === "card") setCardInput(formatted);
  };

  const handleConfirm = () => {
    if (!isExact) return;
    onConfirmSplit({
      cashPaise: cashParsed.paise,
      upiPaise: upiParsed.paise,
      cardPaise: cardParsed.paise,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-xs transition-opacity animate-in fade-in"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        className="relative z-50 w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-2xl flex flex-col space-y-5 animate-in zoom-in-95 duration-150"
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-border">
          <div>
            <h2 className="text-base font-bold text-foreground">Split Bill Payment</h2>
            <div className="text-xs text-muted-foreground">
              Total Payable: <span className="font-bold text-foreground">{formatINR(totalPaise)}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl border border-border text-muted-foreground hover:text-foreground hover:bg-surface-hover transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Inputs */}
        <div className="space-y-3.5">
          {/* Cash */}
          <div className="rounded-2xl border border-border p-3.5 bg-surface-secondary space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Banknote className="h-4 w-4 text-success" />
                <span>Cash Portion (₹)</span>
              </span>
              <button
                type="button"
                onClick={() => handleFillRemaining("cash")}
                className="text-[11px] font-bold text-primary hover:underline"
              >
                Fill Remaining
              </button>
            </div>
            <input
              type="number"
              min="0"
              step="0.01"
              value={cashInput}
              onChange={(e) => setCashInput(e.target.value)}
              placeholder="0.00"
              className="w-full h-10 rounded-xl border border-border bg-surface-secondary px-3 font-bold text-base text-foreground focus:outline-none focus:border-primary"
            />
          </div>

          {/* UPI */}
          <div className="rounded-2xl border border-border p-3.5 bg-surface-secondary space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <QrCode className="h-4 w-4 text-violet" />
                <span>UPI / QR Portion (₹)</span>
              </span>
              <button
                type="button"
                onClick={() => handleFillRemaining("upi")}
                className="text-[11px] font-bold text-primary hover:underline"
              >
                Fill Remaining
              </button>
            </div>
            <input
              type="number"
              min="0"
              step="0.01"
              value={upiInput}
              onChange={(e) => setUpiInput(e.target.value)}
              placeholder="0.00"
              className="w-full h-10 rounded-xl border border-border bg-surface-secondary px-3 font-bold text-base text-foreground focus:outline-none focus:border-primary"
            />
          </div>

          {/* Card */}
          <div className="rounded-2xl border border-border p-3.5 bg-surface-secondary space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <CreditCard className="h-4 w-4 text-info" />
                <span>Card Swipe Portion (₹)</span>
              </span>
              <button
                type="button"
                onClick={() => handleFillRemaining("card")}
                className="text-[11px] font-bold text-primary hover:underline"
              >
                Fill Remaining
              </button>
            </div>
            <input
              type="number"
              min="0"
              step="0.01"
              value={cardInput}
              onChange={(e) => setCardInput(e.target.value)}
              placeholder="0.00"
              className="w-full h-10 rounded-xl border border-border bg-surface-secondary px-3 font-bold text-base text-foreground focus:outline-none focus:border-primary"
            />
          </div>
        </div>

        {/* Balance Remaining Bar */}
        <div
          className={cn(
            "p-3 rounded-2xl border flex items-center justify-between text-xs font-bold",
            isExact
              ? "bg-success/12 border-success/30 text-success"
              : remainingPaise > 0
              ? "bg-warning/10 border-warning/30 text-warning"
              : "bg-destructive/10 border-destructive/30 text-destructive"
          )}
        >
          <span>{isExact ? "✓ Split Exact" : remainingPaise > 0 ? "Remaining Balance" : "Overpaid Amount"}</span>
          <span className="text-sm font-black">{formatINR(Math.abs(remainingPaise))}</span>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-border bg-surface-elevated px-4 py-2 text-xs font-semibold text-foreground hover:bg-surface-hover transition"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!isExact}
            onClick={handleConfirm}
            className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground px-5 py-2 text-xs font-bold shadow-xs transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Confirm Split &amp; Pay
          </button>
        </div>
      </div>
    </div>
  );
}
