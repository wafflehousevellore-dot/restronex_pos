"use client";

import React, { useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  X,
  Printer,
  Copy,
  Check,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { escapeHtml } from "@/lib/html-escape";

interface TableQrModalProps {
  table: any | null;
  outletName?: string;
  tenantName?: string;
  onClose: () => void;
  /** Called with the updated table after its QR code was rotated. */
  onRotated?: (table: any) => void;
}

export function TableQrModal({
  table,
  outletName,
  tenantName,
  onClose,
  onRotated,
}: TableQrModalProps) {
  const [copied, setCopied] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [rotateError, setRotateError] = useState<string | null>(null);
  const printRef = useRef<HTMLDivElement>(null);

  if (!table) return null;

  const origin = typeof window !== "undefined" ? window.location.origin : "https://restronex.app";
  const qrUrl = `${origin}/order/table/${table.qrToken}`;

  const handleCopyLink = () => {
    navigator.clipboard.writeText(qrUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRotate = async () => {
    if (
      !window.confirm(
        `Create a new QR code for table ${table.number}? The current QR code (including any printed stickers) stops working immediately.`
      )
    ) {
      return;
    }
    setRotating(true);
    setRotateError(null);
    try {
      const res = await apiFetch("/api/tables", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tableId: table.id, action: "ROTATE_QR" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.table?.qrToken) {
        setRotateError(json?.error || "Could not rotate the QR code.");
        return;
      }
      onRotated?.(json.table);
    } catch {
      setRotateError("Could not rotate the QR code. Check your connection and try again.");
    } finally {
      setRotating(false);
    }
  };

  const handlePrintTent = () => {
    const printContent = printRef.current;
    if (!printContent) return;

    const win = window.open("", "_blank");
    if (!win) return;

    win.document.write(`
      <html>
        <head>
          <title>Table ${escapeHtml(table.number)} QR Standee - ${escapeHtml(outletName || "RestroNex")}</title>
          <style>
            @page { size: auto; margin: 10mm; }
            body { 
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
              display: flex;
              justify-content: center;
              align-items: center;
              min-height: 90vh;
              margin: 0;
              background: #fff;
              color: #111318;
            }
            .tent-card {
              width: 320px;
              border: 3px solid #111318;
              border-radius: 24px;
              padding: 24px 20px;
              text-align: center;
              box-shadow: none;
            }
            .brand {
              font-size: 14px;
              font-weight: 800;
              text-transform: uppercase;
              letter-spacing: 2px;
              color: #C2322B;
            }
            .outlet {
              font-size: 11px;
              color: #5F636B;
              margin-bottom: 16px;
            }
            .table-badge {
              display: inline-block;
              background: #111318;
              color: #fff;
              font-size: 20px;
              font-weight: 900;
              padding: 6px 20px;
              border-radius: 9999px;
              margin-bottom: 16px;
            }
            .qr-box {
              padding: 16px;
              background: #F4F4F6;
              border-radius: 18px;
              display: inline-block;
              margin-bottom: 16px;
            }
            .cta-title {
              font-size: 15px;
              font-weight: 800;
              margin-bottom: 4px;
            }
            .cta-sub {
              font-size: 12px;
              color: #5F636B;
              margin-bottom: 16px;
              line-height: 1.4;
            }
            .powered {
              font-size: 10px;
              color: #999;
              text-transform: uppercase;
              letter-spacing: 1px;
              border-top: 1px dashed #ddd;
              padding-top: 12px;
            }
          </style>
        </head>
        <body>
          <div class="tent-card">
            <div class="brand">${escapeHtml(tenantName || outletName || "RESTRONEX")}</div>
            <div class="outlet">${escapeHtml(outletName || "Dine-in")} • ${escapeHtml(table.area || "Main Hall")}</div>

            <div class="table-badge">TABLE ${escapeHtml(table.number)}</div>

            <div class="qr-box">
              ${printContent.querySelector("svg")?.outerHTML || ""}
            </div>

            <div class="cta-title">Scan to View Menu & Order</div>
            <div class="cta-sub">
              Point your smartphone camera to browse contactless menu, order dishes and pay directly.
            </div>

            <div class="powered">Powered by RestroNex</div>
          </div>
          <script>
            window.onload = function() {
              window.print();
              window.close();
            };
          </script>
        </body>
      </html>
    `);
    win.document.close();
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/70 backdrop-blur-2xs flex items-center justify-center p-4">
      <div 
        className="w-full max-w-sm bg-surface rounded-2xl shadow-2xl border border-border overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="p-3.5 border-b border-border flex items-center justify-between bg-surface-secondary">
          <span className="text-xs font-black uppercase tracking-wider text-foreground">
            Contactless Table Tent
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-full hover:bg-surface-hover text-muted-foreground hover:text-foreground transition cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Printable Standee Card View */}
        <div className="p-6 text-center space-y-4" ref={printRef}>
          {/* Restaurant & Table Info */}
          <div>
            <div className="text-xs font-extrabold uppercase tracking-widest text-primary">
              {tenantName || outletName || "RESTRO NEX"}
            </div>
            <div className="text-[11px] text-muted-foreground mt-0.5">
              {outletName || "Dining Area"} • {table.area || "Main Hall"}
            </div>
            <div className="inline-block mt-3 px-4 py-1 rounded-full bg-surface-elevated text-foreground text-base font-black">
              TABLE {table.number}
            </div>
          </div>

          {/* QR Code */}
          <div data-paper className="p-4 bg-surface-secondary rounded-2xl inline-block border border-border shadow-inner">
            <QRCodeSVG
              value={qrUrl}
              size={180}
              level="H"
              includeMargin={false}
              className="mx-auto"
            />
          </div>

          {/* Instructions */}
          <div>
            <h4 className="text-sm font-black text-foreground">Scan to View Menu & Order</h4>
            <p className="text-xs text-muted-foreground max-w-xs mx-auto mt-1">
              Point smartphone camera to explore contactless menu, order food and pay effortlessly.
            </p>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 bg-surface-secondary border-t border-border space-y-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrintTent}
              className="flex-1 py-2 bg-primary hover:bg-primary-hover text-primary-foreground rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>Print Table Tent</span>
            </button>
            <button
              type="button"
              onClick={handleCopyLink}
              className="px-3.5 py-2 bg-surface-elevated hover:bg-surface-hover text-foreground border border-border rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
              title="Copy QR Order Link"
            >
              {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleRotate()}
            disabled={rotating}
            className="w-full py-2 bg-surface hover:bg-warning/18 text-warning border border-warning/30 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            title="Replace this table's QR code (use if a sticker was lost or copied)"
          >
            <RefreshCw className={`h-4 w-4 ${rotating ? "animate-spin" : ""}`} />
            <span>{rotating ? "Rotating…" : "Rotate QR code"}</span>
          </button>
          {rotateError ? (
            <p role="alert" className="text-[11px] text-destructive text-center">
              {rotateError}
            </p>
          ) : null}

          <a
            href={qrUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-1.5 text-center text-[11px] font-semibold text-muted-foreground hover:text-primary flex items-center justify-center gap-1 transition"
          >
            <span>Preview Customer Order Screen</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>
    </div>
  );
}
