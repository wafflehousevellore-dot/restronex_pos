"use client";

import React, { useState } from "react";
import { KitchenTicketRecord } from "./KDSTicketCard";
import {
  X,
  History,
  RotateCcw,
  Printer,
  Search,
  CheckCircle2,
  Clock,
  Utensils,
} from "lucide-react";

interface KDSCompletedDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  completedTickets: KitchenTicketRecord[];
  onRecallTicket: (ticketId: string) => Promise<void>;
  onReprintKot: (ticket: KitchenTicketRecord) => Promise<void>;
}

export function KDSCompletedDrawer({
  isOpen,
  onClose,
  completedTickets,
  onRecallTicket,
  onReprintKot,
}: KDSCompletedDrawerProps) {
  const [search, setSearch] = useState("");
  const [recallingId, setRecallingId] = useState<string | null>(null);

  if (!isOpen) return null;

  const filtered = completedTickets.filter((t) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    const matchOrder = t.order.orderNumber.toLowerCase().includes(q);
    const matchTable = t.order.table?.number.toLowerCase().includes(q);
    return matchOrder || matchTable;
  });

  const handleRecall = async (ticketId: string) => {
    setRecallingId(ticketId);
    try {
      await onRecallTicket(ticketId);
    } finally {
      setRecallingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-black/70 backdrop-blur-2xs flex justify-end animate-in fade-in duration-200">
      <div
        className="w-full max-w-md bg-surface-elevated text-foreground h-full shadow-2xl flex flex-col border-l border-border animate-in slide-in-from-right duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 border-b border-border flex items-center justify-between shrink-0 bg-surface-elevated">
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-success" />
            <div>
              <h2 className="font-bold text-sm text-foreground">Completed Tickets Today</h2>
              <span className="text-[11px] text-muted-foreground font-mono">
                {completedTickets.length} tickets bumped
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-surface-hover transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search */}
        <div className="p-3 border-b border-border">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
            <input
              type="text"
              placeholder="Search by Order # or Table..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-surface-elevated border border-border rounded-lg text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-success"
            />
          </div>
        </div>

        {/* Tickets List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-muted-foreground">
              <CheckCircle2 className="w-8 h-8 mx-auto mb-2 opacity-40 text-success" />
              <p className="font-semibold text-muted-foreground">No completed tickets found</p>
            </div>
          ) : (
            filtered.map((t) => (
              <div
                key={t.id}
                className="bg-surface-elevated border border-border rounded-xl p-3 space-y-2 hover:border-border transition"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <span className="font-bold text-sm text-foreground">
                      {t.order.orderNumber}
                    </span>
                    <span className="text-[11px] text-muted-foreground block font-mono">
                      Completed: {new Date(t.updatedAt).toLocaleTimeString("en-IN")}
                    </span>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-success/20 text-success border border-success/30">
                    BUMPED
                  </span>
                </div>

                <div className="text-[11px] text-muted-foreground divide-y divide-border">
                  {t.order.items?.map((it) => (
                    <div key={it.id} className="py-1 flex justify-between">
                      <span>
                        {it.quantity}× {it.name}
                      </span>
                      {it.variantName && (
                        <span className="text-muted-foreground font-mono">{it.variantName}</span>
                      )}
                    </div>
                  ))}
                </div>

                <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onReprintKot(t)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-surface-elevated hover:bg-muted-foreground text-foreground text-xs font-semibold transition"
                  >
                    <Printer className="w-3 h-3 text-muted-foreground" />
                    Reprint KOT
                  </button>

                  <button
                    type="button"
                    disabled={recallingId === t.id}
                    onClick={() => handleRecall(t.id)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-warning hover:bg-warning/85 text-warning-foreground text-xs font-bold transition disabled:opacity-50"
                  >
                    <RotateCcw className="w-3 h-3" />
                    {recallingId === t.id ? "Recalling..." : "Recall to KDS"}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
