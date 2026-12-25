"use client";

import React, { useState } from "react";
import { formatINR } from "@/lib/money";
import { buildWhatsAppBillLink } from "@/lib/whatsapp-share";
import { useRestaurantName } from "@/components/app/RestaurantTimeZone";
import { OrderRecord } from "./OrderTable";
import {
  X,
  Clock,
  Printer,
  FileText,
  MessageSquare,
  Utensils,
  Smartphone,
  Globe,
  Receipt,
  User,
  Phone,
  MapPin,
  Check,
  Play,
  CheckCircle2,
  AlertTriangle,
  Ban,
  ArrowRight,
  ExternalLink,
  ChevronDown,
  ChevronUp,
} from "lucide-react";

interface OrderDetailsDrawerProps {
  order: OrderRecord | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdateStatus: (orderId: string, nextStatus: string) => Promise<void>;
  onTakePayment: (order: OrderRecord, method: "CASH" | "UPI" | "CARD") => Promise<void>;
  onRequestCancel: (order: OrderRecord) => void;
  onReprintBill: (order: OrderRecord) => Promise<void>;
  onPrintKot: (order: OrderRecord) => Promise<void>;
}

export function OrderDetailsDrawer({
  order,
  isOpen,
  onClose,
  onUpdateStatus,
  onTakePayment,
  onRequestCancel,
  onReprintBill,
  onPrintKot,
}: OrderDetailsDrawerProps) {
  const restaurantName = useRestaurantName();
  const [isUpdating, setIsUpdating] = useState(false);
  const [activeAction, setActiveAction] = useState<string | null>(null);

  if (!isOpen || !order) return null;

  const handleStatusClick = async (nextStatus: string) => {
    setIsUpdating(true);
    setActiveAction(nextStatus);
    try {
      await onUpdateStatus(order.id, nextStatus);
    } finally {
      setIsUpdating(false);
      setActiveAction(null);
    }
  };

  const isAggregator = Boolean(
    order.channel === "SWIGGY" ||
    order.channel === "ZOMATO" ||
    order.aggregatorOrderId
  );

  const refundedPaise = (order.payments || []).reduce((sum, p) => sum + (p.refundedPaise || 0), 0);
  const needsPayment = !order.isPaid && !isAggregator && !["CANCELLED", "REJECTED", "DRAFT"].includes(order.status);
  // Earlier statuses have their own Cancel button; money already taken has to be refunded first
  const canCancelUnpaid =
    needsPayment &&
    ["READY", "SERVED", "BILL_REQUESTED", "BILLED"].includes(order.status) &&
    !(order.payments || []).some((p) => ["COMPLETED", "PARTIALLY_REFUNDED"].includes(p.status));

  const handleTakePayment = async (method: "CASH" | "UPI" | "CARD") => {
    setIsUpdating(true);
    try {
      await onTakePayment(order, method);
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-black/70 backdrop-blur-2xs flex justify-end animate-in fade-in duration-200">
      <div
        className="w-full max-w-xl bg-surface h-full shadow-2xl flex flex-col border-l border-border animate-in slide-in-from-right duration-250"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 1. Header */}
        <div className="p-4 border-b border-border bg-surface-secondary flex items-start justify-between gap-3 shrink-0">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-base font-black text-foreground">
                {order.orderNumber}
              </span>
              {order.aggregatorReference?.displayOrderId && (
                <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-warning/15 text-warning border border-warning/30">
                  {order.aggregatorReference.provider} #{order.aggregatorReference.displayOrderId}
                </span>
              )}
              <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-surface-elevated text-foreground">
                {order.type}
              </span>
            </div>
            <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2">
              <span>{order.outlet?.name || "Main Outlet"}</span>
              <span>•</span>
              <span>
                {new Date(order.createdAt).toLocaleString("en-IN", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-surface-hover transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 2. Context-Aware Status Action Bar */}
        <div className="px-4 py-2.5 bg-surface-secondary border-b border-border flex items-center justify-between gap-2 shrink-0 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-muted-foreground">Status:</span>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-black uppercase bg-surface-elevated text-foreground tracking-wider">
              {order.status}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {(order.status === "OPEN" || order.status === "PLACED") && (
              <>
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => handleStatusClick("ACCEPTED")}
                  className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold shadow-xs transition flex items-center gap-1 disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5" />
                  Accept Order
                </button>
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => onRequestCancel(order)}
                  className="px-3 py-1.5 rounded-lg border border-destructive/30 text-destructive hover:bg-destructive/18 text-xs font-bold transition flex items-center gap-1"
                >
                  <Ban className="w-3.5 h-3.5" />
                  Reject
                </button>
              </>
            )}

            {order.status === "ACCEPTED" && (
              <>
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => handleStatusClick("PREPARING")}
                  className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold shadow-xs transition flex items-center gap-1 disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Start Preparing
                </button>
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => onRequestCancel(order)}
                  className="px-2.5 py-1.5 rounded-lg border border-border text-muted-foreground hover:bg-surface-hover text-xs font-medium transition"
                >
                  Cancel
                </button>
              </>
            )}

            {(order.status === "PREPARING" || order.status === "IN_PROGRESS") && (
              <>
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => handleStatusClick("READY")}
                  className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold shadow-xs transition flex items-center gap-1 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Food Ready
                </button>
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => onRequestCancel(order)}
                  className="px-2.5 py-1.5 rounded-lg border border-border text-muted-foreground hover:bg-surface-hover text-xs font-medium transition"
                >
                  Cancel
                </button>
              </>
            )}

            {(order.status === "READY" || order.status === "SERVED") && !needsPayment && (
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => handleStatusClick("BILLED")}
                className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold shadow-xs transition flex items-center gap-1 disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                Complete / Settle Bill
              </button>
            )}

            {canCancelUnpaid && (
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => onRequestCancel(order)}
                className="px-2.5 py-1.5 rounded-lg border border-border text-muted-foreground hover:bg-surface-hover text-xs font-medium transition"
              >
                Cancel
              </button>
            )}

            {order.status === "CANCELLED" && (
              <span className="text-xs text-destructive font-semibold italic">
                Cancelled: {order.cancelReason || "No reason specified"}
              </span>
            )}
          </div>
        </div>

        {/* 3. Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Aggregator & Rider Details if external */}
          {order.aggregatorReference && (
            <div className="p-3 rounded-xl border border-warning/30 bg-warning/6 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-warning flex items-center gap-1.5">
                  <Utensils className="w-3.5 h-3.5" />
                  {order.aggregatorReference.provider} Delivery Details
                </span>
                <span className="text-[11px] font-mono font-semibold text-warning">
                  ID: {order.aggregatorReference.providerOrderId}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-foreground pt-1 border-t border-warning/30">
                <div>
                  <span className="text-[11px] text-muted-foreground block">Rider Name:</span>
                  <span className="font-semibold">{order.aggregatorReference.riderName || "Searching for rider..."}</span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">Rider Status:</span>
                  <span className="font-semibold text-warning">{order.aggregatorReference.riderStatus || "PENDING"}</span>
                </div>
                {order.aggregatorReference.riderPhone && (
                  <div className="col-span-2">
                    <span className="text-[11px] text-muted-foreground block">Rider Phone:</span>
                    <a href={`tel:${order.aggregatorReference.riderPhone}`} className="font-semibold text-info underline">
                      {order.aggregatorReference.riderPhone}
                    </a>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Customer & Location */}
          <div className="p-3 rounded-xl border border-border bg-surface-secondary space-y-1.5">
            <span className="font-bold text-foreground block text-[11px] uppercase tracking-wider">
              Customer & Dining
            </span>
            <div className="grid grid-cols-2 gap-2 text-foreground">
              <div>
                <span className="text-[11px] text-muted-foreground block">Name</span>
                <span className="font-semibold">{order.customerName || "Walk-in Guest"}</span>
              </div>
              <div>
                <span className="text-[11px] text-muted-foreground block">Phone</span>
                <span className="font-semibold font-mono">{order.customerPhone || "—"}</span>
              </div>
              {order.table && (
                <div>
                  <span className="text-[11px] text-muted-foreground block">Table</span>
                  <span className="font-semibold text-info">
                    Table {order.table.number} {order.table.area ? `(${order.table.area})` : ""}
                  </span>
                </div>
              )}
              {order.notes && (
                <div className="col-span-2 mt-1 p-2 bg-warning/10 rounded-lg border border-warning/30 text-warning">
                  <span className="font-bold block text-[11px]">Order Note / Instructions:</span>
                  <span>{order.notes}</span>
                </div>
              )}
            </div>
          </div>

          {/* Ordered Items List */}
          <div className="space-y-2">
            <span className="font-bold text-foreground block text-[11px] uppercase tracking-wider">
              Ordered Items ({order.items?.length || 0})
            </span>

            <div className="divide-y divide-border border border-border rounded-xl overflow-hidden bg-surface">
              {order.items?.map((item) => {
                return (
                  <div key={item.id} className="p-3 flex items-start justify-between gap-2">
                    <div className="space-y-0.5 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-foreground">
                          {item.quantity}× {item.name}
                        </span>
                        {item.variantName && (
                          <span className="px-1.5 py-0.2 rounded text-[11px] font-semibold bg-surface-secondary text-foreground border border-border">
                            {item.variantName}
                          </span>
                        )}
                      </div>

                      {/* Add-ons & Modifiers */}
                      {item.addons && item.addons.length > 0 && (
                        <div className="text-[11px] text-muted-foreground pl-4 border-l-2 border-border space-y-0.5 mt-1">
                          {item.addons.map((a) => (
                            <div key={a.id} className="flex items-center justify-between">
                              <span>+ {a.optionNameSnapshot}</span>
                              <span className="font-medium text-foreground">
                                {formatINR(a.pricePaiseSnapshot)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Special cooking notes */}
                      {item.notes && (
                        <p className="text-[11px] text-warning italic mt-0.5">
                          Note: &ldquo;{item.notes}&rdquo;
                        </p>
                      )}
                    </div>

                    <div className="text-right whitespace-nowrap pl-2">
                      <span className="font-bold text-foreground">
                        {formatINR(item.totalPaise)}
                      </span>
                      <span className="block text-[11px] text-muted-foreground">
                        {formatINR(item.unitPricePaise)} each
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Bill Breakdown & Taxes */}
          <div className="p-3.5 rounded-xl border border-border bg-surface-secondary space-y-2">
            <span className="font-bold text-foreground block text-[11px] uppercase tracking-wider">
              Bill Breakdown
            </span>

            <div className="space-y-1.5 text-muted-foreground">
              <div className="flex items-center justify-between">
                <span>Subtotal</span>
                <span className="font-medium text-foreground">{formatINR(order.subtotalPaise)}</span>
              </div>

              {order.discountPaise > 0 && (
                <div className="flex items-center justify-between text-success">
                  <span>Discount</span>
                  <span className="font-medium">- {formatINR(order.discountPaise)}</span>
                </div>
              )}

              <div className="flex items-center justify-between">
                <span>Taxes & GST (CGST + SGST)</span>
                <span className="font-medium text-foreground">{formatINR(order.taxPaise)}</span>
              </div>

              {(order.serviceChargePaise || 0) > 0 && (
                <div className="flex items-center justify-between">
                  <span>Service / Packaging Charge</span>
                  <span className="font-medium text-foreground">
                    {formatINR(order.serviceChargePaise || 0)}
                  </span>
                </div>
              )}

              <div className="border-t border-border pt-2 flex items-center justify-between text-sm font-black text-foreground">
                <span>Grand Total</span>
                <span className="text-base text-foreground">{formatINR(order.totalPaise)}</span>
              </div>
              {refundedPaise > 0 && (
                <>
                  <div className="flex items-center justify-between text-destructive">
                    <span>Refunded</span>
                    <span className="font-medium">- {formatINR(refundedPaise)}</span>
                  </div>
                  <div className="flex items-center justify-between font-bold text-foreground">
                    <span>Kept after refund</span>
                    <span>{formatINR(Math.max(0, order.totalPaise - refundedPaise))}</span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Payment Information */}
          <div className="p-3 rounded-xl border border-border bg-surface space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-foreground text-[11px] uppercase tracking-wider">
                Payment Info
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                  order.isPaid && refundedPaise === 0 ? "bg-success/15 text-success" : "bg-warning/15 text-warning"
                }`}
              >
                {refundedPaise > 0
                  ? refundedPaise >= order.totalPaise
                    ? "REFUNDED"
                    : "PART REFUNDED"
                  : order.isPaid
                    ? "PAID"
                    : "UNPAID"}
              </span>
            </div>

            {order.payments && order.payments.length > 0 ? (
              <div className="divide-y divide-border text-xs">
                {order.payments.map((p) => (
                  <div key={p.id} className="py-1.5 flex items-center justify-between">
                    <div>
                      <span className="font-bold text-foreground">{p.method}</span>
                      {p.reference && (
                        <span className="text-[11px] text-muted-foreground block font-mono">
                          Ref: {p.reference}
                        </span>
                      )}
                      {(p.refundedPaise || 0) > 0 && (
                        <span className="text-[11px] text-destructive block">
                          {formatINR(p.refundedPaise || 0)} refunded
                        </span>
                      )}
                    </div>
                    <span className="font-semibold text-foreground">
                      {formatINR(p.amountPaise)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground text-xs">No payment records logged yet.</p>
            )}

            {needsPayment && (
              <div className="border-t border-border pt-2 space-y-2">
                <p className="text-xs text-muted-foreground">
                  {`After the customer has paid ${formatINR(order.totalPaise)}, record how:`}
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(["CASH", "UPI", "CARD"] as const).map((method) => (
                    <button
                      key={method}
                      type="button"
                      disabled={isUpdating}
                      onClick={() => handleTakePayment(method)}
                      className="min-h-11 rounded-lg border border-border bg-surface-elevated hover:bg-surface-hover text-foreground text-xs font-bold transition disabled:opacity-50"
                    >
                      {method === "CASH" ? "Paid in cash" : method === "UPI" ? "Paid by UPI" : "Paid by card"}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Audit Timeline */}
          {order.timeline && order.timeline.length > 0 && (
            <div className="p-3 rounded-xl border border-border bg-surface space-y-2">
              <span className="font-bold text-foreground block text-[11px] uppercase tracking-wider">
                Audit Timeline
              </span>
              <div className="relative pl-4 border-l-2 border-border space-y-3 my-2">
                {order.timeline.map((event) => {
                  let meta: any = {};
                  try {
                    meta = event.metadataJson ? JSON.parse(event.metadataJson) : {};
                  } catch {}

                  return (
                    <div key={event.id} className="relative">
                      <span className="absolute -left-[21px] top-1 w-2.5 h-2.5 rounded-full bg-muted-foreground border-2 border-surface" />
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-foreground">{event.action}</span>
                        <span className="text-[11px] text-muted-foreground font-mono">
                          {new Date(event.createdAt).toLocaleTimeString("en-IN", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                      {meta.from && meta.to && (
                        <p className="text-[11px] text-muted-foreground">
                          Transitioned: {meta.from} → {meta.to}
                        </p>
                      )}
                      {meta.cancelReason && (
                        <p className="text-[11px] text-destructive italic">
                          Reason: {meta.cancelReason}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* 4. Footer Actions (Reprint, KOT, PDF, WhatsApp) */}
        <div className="p-3 bg-surface-secondary border-t border-border flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => onReprintBill(order)}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-border bg-surface-elevated hover:bg-surface-hover text-foreground text-xs font-semibold shadow-2xs transition"
              title="Print Customer Bill"
            >
              <Printer className="w-3.5 h-3.5 text-muted-foreground" />
              Reprint Bill
            </button>

            <button
              type="button"
              onClick={() => onPrintKot(order)}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-border bg-surface-elevated hover:bg-surface-hover text-foreground text-xs font-semibold shadow-2xs transition"
              title="Print Kitchen Order Ticket"
            >
              <Utensils className="w-3.5 h-3.5 text-muted-foreground" />
              Print KOT
            </button>

            <a
              href={`/api/invoices/${encodeURIComponent(order.invoice?.invoiceNumber || order.orderNumber)}/pdf`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-border bg-surface-elevated hover:bg-surface-hover text-foreground text-xs font-semibold shadow-2xs transition"
            >
              <FileText className="w-3.5 h-3.5 text-muted-foreground" />
              Invoice PDF
            </a>
          </div>

          {order.invoice?.publicToken && order.status !== "CANCELLED" && (
            <a
              href={buildWhatsAppBillLink({
                phone: order.customerPhone,
                customerName: order.customerName,
                restaurantName: restaurantName || order.outlet?.name,
                invoiceNumber: order.invoice.invoiceNumber,
                totalPaise: order.totalPaise,
                payment: order.isPaid ? "Paid" : "Due",
                publicToken: order.invoice.publicToken,
                origin: window.location.origin,
              })}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold shadow-2xs transition"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Send on WhatsApp
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
