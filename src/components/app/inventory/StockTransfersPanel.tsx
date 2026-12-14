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
  PENDING: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  DISPATCHED: "bg-sky-500/15 text-sky-400 border-sky-500/30",
  PARTIALLY_RECEIVED: "bg-purple-500/15 text-purple-400 border-purple-500/30",
  RECEIVED: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  CANCELLED: "bg-rose-500/15 text-rose-400 border-rose-500/30",
  REJECTED: "bg-rose-500/15 text-rose-400 border-rose-500/30",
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
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#12141C] p-3.5 rounded-2xl border border-[#292E3A]">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {["ALL", "PENDING", "DISPATCHED", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELLED"].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                statusFilter === st
                  ? "bg-[#F97316] text-white"
                  : "bg-[#191D27] text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#232836]"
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
            className="p-2 rounded-xl bg-[#191D27] border border-[#292E3A] text-[#9CA3AF] hover:text-[#F3F4F6] transition cursor-pointer"
            title="Refresh transfers"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={onOpenNewTransfer}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white px-4 py-2 text-xs font-bold transition cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Transfer</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs font-semibold text-rose-400">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="bg-[#12141C] rounded-2xl border border-[#292E3A] p-8 text-center text-xs text-[#9CA3AF]">
          Loading outlet transfers...
        </div>
      ) : transfers.length === 0 ? (
        <div className="bg-[#12141C] rounded-3xl border border-[#292E3A] p-10 text-center space-y-3">
          <div className="h-12 w-12 rounded-2xl bg-[#F97316]/15 text-[#F97316] mx-auto flex items-center justify-center">
            <ArrowRightLeft className="h-6 w-6" />
          </div>
          <h3 className="text-base font-black text-[#F3F4F6]">No Outlet Transfers</h3>
          <p className="text-xs text-[#9CA3AF] max-w-md mx-auto">
            Create an inter-outlet stock transfer to dispatch and receive inventory across your branches with full audit tracking.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {transfers.map((tr) => {
            const badge = STATUS_BADGE[tr.status] || "bg-[#191D27] text-[#9CA3AF] border-[#292E3A]";
            const isBusy = busyId === tr.id;
            return (
              <div
                key={tr.id}
                className="bg-[#12141C] rounded-2xl border border-[#292E3A] p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-black text-[#F3F4F6]">{tr.transferNumber}</span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${badge}`}>
                        {tr.status.replace(/_/g, " ")}
                      </span>
                    </div>
                    <p className="text-xs text-[#9CA3AF] mt-1">
                      <span className="font-semibold text-[#F3F4F6]">{tr.fromOutlet?.name || "Source"}</span>
                      {" -> "}
                      <span className="font-semibold text-[#F3F4F6]">{tr.toOutlet?.name || "Destination"}</span>
                    </p>
                  </div>
                  <span className="text-[11px] text-[#9CA3AF]">
                    {new Date(tr.createdAt).toLocaleDateString()}
                  </span>
                </div>

                <div className="bg-[#191D27] rounded-xl p-2.5 space-y-1.5 border border-[#292E3A]">
                  {(tr.items || []).map((it: any) => (
                    <div key={it.id} className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#F3F4F6] truncate pr-2">
                        {it.inventoryItem?.name || it.inventoryItemId}
                      </span>
                      <span className="text-[#9CA3AF] whitespace-nowrap">
                        {Number(it.receivedQty || 0) > 0
                          ? `${it.receivedQty}/${it.quantity} ${it.unit} rcvd`
                          : `${it.quantity} ${it.unit}`}
                      </span>
                    </div>
                  ))}
                </div>

                {tr.notes && <p className="text-[11px] text-[#9CA3AF] italic">{tr.notes}</p>}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  {tr.status === "PENDING" && (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleAction(tr.id, "CANCEL")}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-rose-500/30 text-rose-400 hover:bg-rose-500/10 text-xs font-bold transition cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Cancel</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleAction(tr.id, "DISPATCH")}
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50"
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
                      className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50"
                    >
                      <PackageCheck className="h-3.5 w-3.5" />
                      <span>Receive Stock</span>
                    </button>
                  )}
                  {tr.status === "RECEIVED" && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-400">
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
          <div className="bg-[#12141C] border border-[#292E3A] rounded-2xl w-full max-w-md p-5 space-y-4">
            <h3 className="text-base font-black text-[#F3F4F6]">
              Receive Transfer {receivingTransfer.transferNumber}
            </h3>
            <p className="text-xs text-[#9CA3AF]">
              Enter received quantities (supports partial receiving into{" "}
              <span className="text-[#F3F4F6] font-semibold">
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
                    className="flex items-center justify-between gap-3 bg-[#191D27] p-3 rounded-xl border border-[#292E3A]"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#F3F4F6] truncate">
                        {it.inventoryItem?.name}
                      </div>
                      <div className="text-[11px] text-[#9CA3AF]">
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
                      className="w-24 px-2.5 py-1.5 rounded-lg bg-[#090A0F] border border-[#292E3A] text-xs font-bold text-[#F3F4F6] text-right focus:outline-none focus:border-[#F97316]"
                    />
                  </div>
                );
              })}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReceivingTransfer(null)}
                  className="px-4 py-2 rounded-xl border border-[#292E3A] text-xs font-bold text-[#9CA3AF] hover:text-[#F3F4F6] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === receivingTransfer.id}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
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
