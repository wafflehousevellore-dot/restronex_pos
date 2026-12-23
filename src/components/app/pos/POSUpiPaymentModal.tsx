"use client";

import { QRCodeSVG } from "qrcode.react";
import { X } from "lucide-react";
import { formatINR } from "@/lib/money";
import { buildUpiDeepLink } from "@/lib/upi";

interface POSUpiPaymentModalProps {
  open: boolean;
  upiId: string | null;
  merchantName: string | null;
  amountPaise: number;
  onClose: () => void;
  onReceived: () => void;
}

/** Shows the bill's QR. The bill is only recorded once staff say the money has arrived. */
export function POSUpiPaymentModal({
  open,
  upiId,
  merchantName,
  amountPaise,
  onClose,
  onReceived,
}: POSUpiPaymentModalProps) {
  if (!open) return null;
  const link = buildUpiDeepLink({ upiId, merchantName, amountPaise });

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/70 backdrop-blur-xs" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="UPI payment"
        className="relative max-h-full w-full max-w-sm space-y-4 overflow-y-auto rounded-2xl border border-border bg-surface p-5 text-center shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-foreground">UPI payment</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close UPI payment"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-border text-muted-foreground hover:bg-surface-hover hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="text-3xl font-black tabular-nums text-foreground">{formatINR(amountPaise)}</div>

        {link ? (
          <>
            <div data-paper className="mx-auto w-fit rounded-2xl bg-white p-4">
              <QRCodeSVG value={link} size={208} title={`UPI QR for ${formatINR(amountPaise)}`} />
            </div>
            <p className="break-all text-xs text-muted-foreground">Pays {upiId}</p>
          </>
        ) : (
          <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs text-warning">
            No UPI ID is saved, so no QR can be shown here. The customer can pay on your own printed QR. To show one
            here, the owner can add the UPI ID on the Payments page.
          </p>
        )}

        <p className="text-xs text-muted-foreground">Check that the money has arrived in your UPI app first.</p>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-xl border border-border bg-surface-elevated text-sm font-bold text-foreground hover:bg-surface-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onReceived}
            className="min-h-11 rounded-xl bg-primary text-sm font-bold text-primary-foreground hover:bg-primary-hover"
          >
            Payment received
          </button>
        </div>
      </div>
    </div>
  );
}
