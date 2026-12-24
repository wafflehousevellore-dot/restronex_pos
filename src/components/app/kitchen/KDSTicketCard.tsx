"use client";

import React, { useState } from "react";
import {
  Clock,
  Printer,
  CheckCircle2,
  AlertTriangle,
  Play,
  Check,
  Utensils,
  Bike,
  Smartphone,
  Globe,
  Receipt,
  Flame,
  Zap,
} from "lucide-react";

export interface KitchenTicketItem {
  id: string;
  name: string;
  quantity: number;
  variantName?: string | null;
  notes?: string | null;
  addons?: Array<{
    id: string;
    optionNameSnapshot: string;
    groupNameSnapshot: string;
  }>;
}

export interface KitchenTicketRecord {
  id: string;
  orderId: string;
  tenantId: string;
  outletId: string;
  station: string;
  status: "RECEIVED" | "ACCEPTED" | "PREPARING" | "READY" | "COMPLETED" | "CANCELLED";
  priority: number;
  reprintCount: number;
  acknowledgedAt?: string | null;
  acknowledgedBy?: string | null;
  createdAt: string;
  updatedAt: string;
  order: {
    id: string;
    orderNumber: string;
    status?: string;
    type: string;
    serviceMode?: string;
    customerName?: string | null;
    notes?: string | null;
    channel?: string | null;
    aggregatorOrderId?: string | null;
    table?: { id: string; number: string; area?: string | null } | null;
    items: KitchenTicketItem[];
  };
}

interface KDSTicketCardProps {
  ticket: KitchenTicketRecord;
  cardIndex: number;
  onUpdateStatus: (ticketId: string, nextStatus: string) => Promise<void>;
  onReprintKot: (ticket: KitchenTicketRecord) => Promise<void>;
  onTogglePriority: (ticket: KitchenTicketRecord) => Promise<void>;
}

export function KDSTicketCard({
  ticket,
  cardIndex,
  onUpdateStatus,
  onReprintKot,
  onTogglePriority,
}: KDSTicketCardProps) {
  const [completedItemIds, setCompletedItemIds] = useState<Set<string>>(new Set());
  const [isUpdating, setIsUpdating] = useState(false);

  // Compute elapsed time and target warning
  const elapsedMinutes = Math.max(
    0,
    Math.floor((Date.now() - new Date(ticket.createdAt).getTime()) / 60000)
  );
  const elapsedSeconds = Math.max(
    0,
    Math.floor((Date.now() - new Date(ticket.createdAt).getTime()) / 1000) % 60
  );

  const targetMinutes = 15; // Standard kitchen prep threshold
  const isDelayed = elapsedMinutes >= targetMinutes && ticket.status !== "COMPLETED";
  const isWarning = elapsedMinutes >= 10 && elapsedMinutes < targetMinutes;

  const toggleItemCompleted = (itemId: string) => {
    setCompletedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  const handleStatusProgression = async () => {
    let nextStatus = "ACCEPTED";
    if (ticket.status === "RECEIVED") nextStatus = "ACCEPTED";
    else if (ticket.status === "ACCEPTED") nextStatus = "PREPARING";
    else if (ticket.status === "PREPARING") nextStatus = "READY";
    else if (ticket.status === "READY") nextStatus = "COMPLETED";

    setIsUpdating(true);
    try {
      await onUpdateStatus(ticket.id, nextStatus);
    } finally {
      setIsUpdating(false);
    }
  };

  // Channel badge
  const getSourceBadge = () => {
    const raw = (ticket.order.channel || ticket.order.type || "").toUpperCase();
    if (raw.includes("SWIGGY") || ticket.order.aggregatorOrderId?.startsWith("SWG")) {
      return (
        <span className="px-2 py-0.5 rounded text-[11px] font-black uppercase bg-warning text-warning-foreground flex items-center gap-1 shadow-2xs">
          <Utensils className="w-2.5 h-2.5" />
          SWIGGY
        </span>
      );
    }
    if (raw.includes("ZOMATO") || ticket.order.aggregatorOrderId?.startsWith("ZOM")) {
      return (
        <span className="px-2 py-0.5 rounded text-[11px] font-black uppercase bg-destructive text-destructive-foreground flex items-center gap-1 shadow-2xs">
          <Utensils className="w-2.5 h-2.5" />
          ZOMATO
        </span>
      );
    }
    if (raw.includes("QR") || ticket.order.type === "QR") {
      return (
        <span className="px-2 py-0.5 rounded text-[11px] font-black uppercase bg-info text-info-foreground flex items-center gap-1 shadow-2xs">
          <Smartphone className="w-2.5 h-2.5" />
          QR ORDER
        </span>
      );
    }
    if (raw.includes("ONLINE") || raw.includes("WEBSITE")) {
      return (
        <span className="px-2 py-0.5 rounded text-[11px] font-black uppercase bg-info text-info-foreground flex items-center gap-1 shadow-2xs">
          <Globe className="w-2.5 h-2.5" />
          WEBSITE
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded text-[11px] font-black uppercase bg-surface-elevated text-foreground flex items-center gap-1">
        <Receipt className="w-2.5 h-2.5" />
        POS
      </span>
    );
  };

  const isRush = ticket.priority > 0;

  return (
    <div
      className={`bg-surface rounded-2xl border-2 flex flex-col justify-between overflow-hidden shadow-sm transition relative select-none ${
        isRush
          ? "border-destructive ring-2 ring-destructive/30"
          : isDelayed
          ? "border-destructive bg-destructive/12"
          : ticket.status === "READY"
          ? "border-success"
          : "border-border"
      }`}
    >
      {/* 1. Header with Status, Order Number, Table & Timer */}
      <div
        className={`p-3 text-foreground flex items-start justify-between gap-2 border-b transition ${
          isDelayed
            ? "bg-destructive/22 border-destructive/50"
            : isWarning
            ? "bg-warning/20 border-warning/45"
            : ticket.status === "READY"
            ? "bg-success/20 border-success/45"
            : ticket.status === "PREPARING"
            ? "bg-violet/28 border-violet/50"
            : "bg-surface-elevated border-border"
        }`}
      >
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-black tracking-wider font-mono">
              #{cardIndex}
            </span>
            <span className="text-sm font-black tracking-tight">
              {ticket.order.orderNumber}
            </span>
            {getSourceBadge()}
            {isRush && (
              <span className="px-1.5 py-0.2 rounded text-[11px] font-black uppercase bg-destructive text-destructive-foreground flex items-center gap-0.5">
                <Flame className="w-2.5 h-2.5" />
                RUSH
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-foreground">
            {ticket.order.table ? (
              <span className="px-2 py-0.5 rounded bg-background/60 font-bold whitespace-nowrap">
                Table {ticket.order.table.number}
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded bg-background/60 font-bold whitespace-nowrap uppercase">
                {ticket.order.type}
              </span>
            )}
            <span className="text-[11px] text-foreground/80">
              Station: {ticket.station}
            </span>
          </div>
        </div>

        {/* Live Preparation Timer */}
        <div className="text-right shrink-0">
          <div
            className={`flex items-center gap-1 font-mono font-black text-base tabular-nums whitespace-nowrap px-2 py-0.5 rounded-lg ${
              isDelayed ? "bg-destructive text-destructive-foreground" : isWarning ? "bg-warning text-warning-foreground" : "bg-background/70 text-foreground"
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>
              {elapsedMinutes > 99
                ? `${Math.floor(elapsedMinutes / 60)}h ${elapsedMinutes % 60}m`
                : `${String(elapsedMinutes).padStart(2, "0")}:${String(elapsedSeconds).padStart(2, "0")}`}
            </span>
          </div>
          <span className="text-[11px] text-foreground/80 block mt-0.5">
            {isDelayed ? "OVERDUE" : `Target: ${targetMinutes}m`}
          </span>
        </div>
      </div>

      {/* 2. Items List */}
      <div className="p-3.5 space-y-2 flex-1 overflow-y-auto max-h-[340px]">
        {ticket.order.items?.map((item) => {
          const isDone = completedItemIds.has(item.id);

          return (
            <div
              key={item.id}
              onClick={() => toggleItemCompleted(item.id)}
              className={`p-2 rounded-xl border transition cursor-pointer flex items-start gap-2.5 ${
                isDone
                  ? "bg-surface-secondary/80 border-border opacity-60 line-through text-muted-foreground"
                  : "bg-surface-secondary border-border hover:border-border text-foreground"
              }`}
            >
              <input
                type="checkbox"
                checked={isDone}
                onClick={(e) => e.stopPropagation()}
                onChange={() => toggleItemCompleted(item.id)}
                className="accent-primary w-4 h-4 rounded mt-0.5 cursor-pointer shrink-0"
              />

              <div className="flex-1 space-y-0.5">
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="w-6 h-6 rounded-md bg-surface-elevated text-foreground font-black text-xs flex items-center justify-center shrink-0">
                      {item.quantity}×
                    </span>
                    <span className="font-bold text-base leading-tight text-foreground">
                      {item.name}
                    </span>
                    {item.variantName && (
                      <span className="px-1.5 py-0.2 rounded text-[11px] font-bold bg-surface-secondary text-foreground">
                        {item.variantName}
                      </span>
                    )}
                  </div>
                </div>

                {/* Modifiers & Addons */}
                {item.addons && item.addons.length > 0 && (
                  <div className="text-[11px] font-semibold text-muted-foreground pl-4 border-l-2 border-border space-y-0.5 mt-1">
                    {item.addons.map((a) => (
                      <p key={a.id} className="text-primary">
                        + {a.optionNameSnapshot}
                      </p>
                    ))}
                  </div>
                )}

                {/* Item-level special note */}
                {item.notes && (
                  <p className="text-[11px] font-bold text-warning bg-warning/12 px-2 py-0.5 rounded border border-warning/25 mt-1">
                    Special: {item.notes}
                  </p>
                )}
              </div>
            </div>
          );
        })}

        {/* Global Order Special Instructions */}
        {ticket.order.notes && (
          <div className="p-2.5 bg-warning/11 border border-warning/30 rounded-xl text-warning font-bold text-xs">
            <span className="block text-[11px] uppercase tracking-wider text-warning ">
              Kitchen Instructions:
            </span>
            <p>{ticket.order.notes}</p>
          </div>
        )}
      </div>

      {/* 3. Ticket Actions Footer */}
      <div className="p-2.5 bg-surface-secondary border-t border-border flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1">
          {/* Reprint KOT */}
          <button
            type="button"
            onClick={() => onReprintKot(ticket)}
            className="p-2 rounded-lg border border-border bg-surface hover:bg-surface-hover text-foreground transition"
            title={`Reprint KOT (Reprinted ${ticket.reprintCount} times)`}
          >
            <Printer className="w-4 h-4 text-muted-foreground" />
          </button>

          {/* Toggle Rush Priority */}
          <button
            type="button"
            onClick={() => onTogglePriority(ticket)}
            className={`p-2 rounded-lg border transition ${
              isRush
                ? "bg-destructive border-destructive text-destructive-foreground"
                : "bg-surface border-border text-muted-foreground hover:text-destructive hover:bg-destructive/12"
            }`}
            title="Toggle Rush Priority"
          >
            <Flame className="w-4 h-4" />
          </button>
        </div>

        {/* Big Bump / Status Action Button */}
        <button
          type="button"
          disabled={isUpdating}
          onClick={handleStatusProgression}
          className={`flex-1 min-h-11 px-3 rounded-xl text-sm font-bold text-primary-foreground shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 bg-primary hover:bg-primary-hover`}
        >
          {ticket.status === "RECEIVED" && (
            <>
              <Check className="w-4 h-4" />
              Accept KOT
            </>
          )}
          {ticket.status === "ACCEPTED" && (
            <>
              <Play className="w-4 h-4 fill-current" />
              Start Cooking
            </>
          )}
          {ticket.status === "PREPARING" && (
            <>
              <CheckCircle2 className="w-4 h-4" />
              Mark Ready
            </>
          )}
          {ticket.status === "READY" && (
            <>
              <Check className="w-4 h-4 stroke-[3]" />
              Bump Ticket
            </>
          )}
        </button>
      </div>
    </div>
  );
}
