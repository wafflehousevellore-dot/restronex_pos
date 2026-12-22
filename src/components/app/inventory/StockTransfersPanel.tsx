"use client";

import React, { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import {
  ArrowRightLeft,
  CheckCircle2,
  PackageCheck,
  Send,
  XCircle,
  Plus,
  RefreshCw,
} from "lucide-react";

interface StockTransfersPanelProps {
  outlets: any[];
  selectedOutlet: string;
  onOpenNewTransfer: () => void;
  onStockUpdated: () => void;
}

const STATUS_BADGE: Record<string, string> = {
  PENDING: "bg-warning/15 text-warning border-warning/30",
  DISPATCHED: "bg-info/15 text-info border-info/30",
  PARTIALLY_RECEIVED: "bg-violet/15 text-violet border-violet/30",
  RECEIVED: "bg-success/15 text-success border-success/30",
  CANCELLED: "bg-destructive/15 text-destructive border-destructive/30",
  REJECTED: "bg-destructive/15 text-destructive border-destructive/30",
};

export function StockTransfersPanel({
  selectedOutlet,
  onOpenNewTransfer,
  onStockUpdated,
}: StockTransfersPanelProps) {
  const [transfers, setTransfers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [receivingTransfer, setReceivingTransfer] = useState<any | null>(null);
  const [receiveQtyMap, setReceiveQtyMap] = useState<Record<string, string>>({});

  const loadTransfers = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const q = new URLSearchParams();
      if (selectedOutlet && selectedOutlet !== "ALL") q.set("outletId", selectedOutlet);
      if (statusFilter !== "ALL") q.set("status", statusFilter);
      const res = await apiFetch(`/api/inventory/transfers?${q.toString()}`);
      const data = await res.json();
      setTransfers(Array.isArray(data) ? data : []);
    } catch {
      setErrorMsg("Failed to load stock transfers");
    } finally {
      setLoading(false);
    }
  }, [selectedOutlet, statusFilter]);

  useEffect(() => {
    loadTransfers();
  }, [loadTransfers]);

  const handleAction = async (transferId: string, action: "DISPATCH" | "CANCEL" | "REJECT") => {
    setBusyId(transferId);
    setErrorMsg(null);
    try {
      const res = await apiFetch("/api/inventory/transfers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transferId, action }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json?.error || `Failed to ${action.toLowerCase()} transfer`);
      } else {
        await loadTransfers();
        onStockUpdated();
      }
    } catch {
      setErrorMsg("Network error updating transfer");
    } finally {
      setBusyId(null);
    }
  };

  const openReceiveModal = (transfer: any) => {
    const initial: Record<string, string> = {};
    for (const it of transfer.items || []) {
      const remaining = Math.max(0, Number(it.quantity || 0) - Number(it.receivedQty || 0));
      initial[it.id] = String(remaining);
    }
    setReceiveQtyMap(initial);
    setReceivingTransfer(transfer);
  };

  const handleConfirmReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receivingTransfer) return;
    setBusyId(receivingTransfer.id);
    setErrorMsg(null);
    try {
      const receivedItems = (receivingTransfer.items || []).map((it: any) => ({
        id: it.id,
        inventoryItemId: it.inventoryItemId,
        receivedQty: Math.max(0, parseFloat(receiveQtyMap[it.id] || "0") || 0),
      }));
      const res = await apiFetch("/api/inventory/transfers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transferId: receivingTransfer.id,
          action: "RECEIVE",
          receivedItems,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json?.error || "Failed to receive transfer");
      } else {
        setReceivingTransfer(null);
        await loadTransfers();
        onStockUpdated();
      }
    } catch {
      setErrorMsg("Network error receiving transfer");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-surface p-3.5 rounded-2xl border border-border">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {["ALL", "PENDING", "DISPATCHED", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELLED"].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                statusFilter === st
                  ? "bg-primary text-primary-foreground"
                  : "bg-surface-secondary text-muted-foreground hover:text-foreground hover:bg-surface-hover"
              }`}
            >
              {st === "ALL" ? "All Transfers" : st.replace(/_/g, " ")}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadTransfers}
            className="p-2 rounded-xl bg-surface-elevated border border-border text-muted-foreground hover:text-foreground transition cursor-pointer"
            title="Refresh transfers"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={onOpenNewTransfer}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground px-4 py-2 text-xs font-bold transition cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Transfer</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-destructive/10 border border-destructive/30 px-4 py-2.5 text-xs font-semibold text-destructive">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="bg-surface rounded-2xl border border-border p-8 text-center text-xs text-muted-foreground">
          Loading outlet transfers...
        </div>
      ) : transfers.length === 0 ? (
        <div className="bg-surface rounded-2xl border border-border p-10 text-center space-y-3">
          <div className="h-12 w-12 rounded-2xl bg-primary/15 text-primary mx-auto flex items-center justify-center shrink-0">
            <ArrowRightLeft className="h-6 w-6" />
          </div>
          <h3 className="text-base font-black text-foreground">No Outlet Transfers</h3>
          <p className="text-xs text-muted-foreground max-w-md mx-auto">
            Create an inter-outlet stock transfer to dispatch and receive inventory across your branches with full audit tracking.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {transfers.map((tr) => {
            const badge = STATUS_BADGE[tr.status] || "bg-surface-secondary text-muted-foreground border-border";
            const isBusy = busyId === tr.id;
            return (
              <div
                key={tr.id}
                className="bg-surface rounded-2xl border border-border p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-black text-foreground">{tr.transferNumber}</span>
                      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${badge}`}>
                        {tr.status.replace(/_/g, " ")}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      <span className="font-semibold text-foreground">{tr.fromOutlet?.name || "Source"}</span>
                      {" -> "}
                      <span className="font-semibold text-foreground">{tr.toOutlet?.name || "Destination"}</span>
                    </p>
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    {new Date(tr.createdAt).toLocaleDateString()}
                  </span>
                </div>

                <div className="bg-surface-secondary rounded-xl p-2.5 space-y-1.5 border border-border">
                  {(tr.items || []).map((it: any) => (
                    <div key={it.id} className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-foreground truncate pr-2">
                        {it.inventoryItem?.name || it.inventoryItemId}
                      </span>
                      <span className="text-muted-foreground whitespace-nowrap">
                        {Number(it.receivedQty || 0) > 0
                          ? `${it.receivedQty}/${it.quantity} ${it.unit} rcvd`
                          : `${it.quantity} ${it.unit}`}
                      </span>
                    </div>
                  ))}
                </div>

                {tr.notes && <p className="text-[11px] text-muted-foreground italic">{tr.notes}</p>}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  {tr.status === "PENDING" && (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleAction(tr.id, "CANCEL")}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-destructive/30 text-destructive hover:bg-destructive/10 text-xs font-bold transition cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Cancel</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleAction(tr.id, "DISPATCH")}
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold transition cursor-pointer disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>Dispatch Stock</span>
                      </button>
                    </>
                  )}
                  {(tr.status === "DISPATCHED" || tr.status === "PARTIALLY_RECEIVED") && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openReceiveModal(tr)}
                      className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold transition cursor-pointer disabled:opacity-50"
                    >
                      <PackageCheck className="h-3.5 w-3.5" />
                      <span>Receive Stock</span>
                    </button>
                  )}
                  {tr.status === "RECEIVED" && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-success">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Completed</span>
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {receivingTransfer && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-surface border border-border rounded-2xl w-full max-w-md p-5 space-y-4">
            <h3 className="text-base font-black text-foreground">
              Receive Transfer {receivingTransfer.transferNumber}
            </h3>
            <p className="text-xs text-muted-foreground">
              Enter received quantities (supports partial receiving into{" "}
              <span className="text-foreground font-semibold">
                {receivingTransfer.toOutlet?.name}
              </span>
              ).
            </p>
            <form onSubmit={handleConfirmReceive} className="space-y-3">
              {(receivingTransfer.items || []).map((it: any) => {
                const remaining = Math.max(
                  0,
                  Number(it.quantity || 0) - Number(it.receivedQty || 0)
                );
                return (
                  <div
                    key={it.id}
                    className="flex items-center justify-between gap-3 bg-surface-secondary p-3 rounded-xl border border-border"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-foreground truncate">
                        {it.inventoryItem?.name}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Remaining: {remaining} {it.unit}
                      </div>
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max={remaining}
                      value={receiveQtyMap[it.id] ?? String(remaining)}
                      onChange={(e) =>
                        setReceiveQtyMap((prev) => ({ ...prev, [it.id]: e.target.value }))
                      }
                      className="w-24 px-2.5 py-1.5 rounded-lg bg-background border border-border text-xs font-bold text-foreground text-right focus:outline-none focus:border-primary"
                    />
                  </div>
                );
              })}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReceivingTransfer(null)}
                  className="px-4 py-2 rounded-xl border border-border text-xs font-bold text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === receivingTransfer.id}
                  className="px-4 py-2 rounded-xl bg-primary hover:bg-primary-hover text-xs font-bold text-primary-foreground cursor-pointer disabled:opacity-50"
                >
                  {busyId === receivingTransfer.id ? "Receiving..." : "Confirm Receipt"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
