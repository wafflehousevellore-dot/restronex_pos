"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  ShieldAlert,
  Search,
  Filter,
  Eye,
  RefreshCw,
  Clock,
  User,
  X,
  FileCode,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api";

const ACTIONS = [
  "ALL",
  "ORDER_CANCELLED",
  "ORDER_REFUND",
  "ORDER_CREATED",
  "BILL_CLOSED",
  "STOCK_ADJUSTMENT",
  "MENU_PRICE_CHANGE",
  "STAFF_ROLE_CHANGE",
  "STAFF_INVITED",
  "TAX_CONFIG_CHANGE",
  "DAY_END_CLOSED",
];

const ENTITIES = [
  "ALL",
  "Order",
  "MenuItem",
  "InventoryItem",
  "Membership",
  "StaffShift",
  "Tenant",
  "TaxConfig",
  "Outlet",
];

export function AuditLogsTab() {
  const [logs, setLogs] = useState<any[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedAction, setSelectedAction] = useState("ALL");
  const [selectedEntity, setSelectedEntity] = useState("ALL");
  const [page, setPage] = useState(0);
  const limit = 30;

  // Selected Log for Metadata Modal
  const [activeLog, setActiveLog] = useState<any | null>(null);

  const fetchLogs = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (search) params.set("search", search);
      if (selectedAction !== "ALL") params.set("action", selectedAction);
      if (selectedEntity !== "ALL") params.set("entity", selectedEntity);
      params.set("limit", String(limit));
      params.set("offset", String(page * limit));

      const res = await apiFetch(`/api/reports/audit?${params.toString()}`).then((r) => r.json());
      if (res && res.logs) {
        setLogs(res.logs);
        setTotalCount(res.totalCount || 0);
      }
    } catch (err) {
      console.error("Failed to load audit logs:", err);
    } finally {
      setLoading(false);
    }
  }, [search, selectedAction, selectedEntity, page]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  return (
    <div className="space-y-4">
      {/* 1. Header & Search Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="Search action, entity ID, or actor..."
            className="pl-9 bg-surface border-border text-xs h-9 rounded-xl text-foreground shadow-2xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Action Filter */}
          <select
            value={selectedAction}
            onChange={(e) => {
              setSelectedAction(e.target.value);
              setPage(0);
            }}
            className="bg-surface-secondary border border-border text-xs h-9 rounded-xl px-3 font-bold text-foreground shadow-2xs focus:outline-hidden"
          >
            <option value="ALL">All Actions</option>
            {ACTIONS.filter((a) => a !== "ALL").map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          {/* Entity Filter */}
          <select
            value={selectedEntity}
            onChange={(e) => {
              setSelectedEntity(e.target.value);
              setPage(0);
            }}
            className="bg-surface-secondary border border-border text-xs h-9 rounded-xl px-3 font-bold text-foreground shadow-2xs focus:outline-hidden"
          >
            <option value="ALL">All Entities</option>
            {ENTITIES.filter((en) => en !== "ALL").map((en) => (
              <option key={en} value={en}>
                {en}
              </option>
            ))}
          </select>

          <Button
            variant="outline"
            size="sm"
            onClick={fetchLogs}
            disabled={loading}
            className="h-9 w-9 p-0 rounded-xl border-border bg-surface-elevated text-xs font-bold hover:bg-surface-hover shadow-2xs"
            title="Refresh Audit Feed"
          >
            <RefreshCw className={`h-4 w-4 text-muted-foreground ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {/* 2. Audit Trail Table */}
      <div className="rounded-2xl border border-border bg-surface shadow-xs overflow-hidden">
        <div className="border-b border-border px-6 py-4 bg-surface-secondary flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-black text-foreground">
              Immutable Security & System Activity Trail ({totalCount})
            </h3>
          </div>
          <span className="text-[11px] font-bold text-muted-foreground">
            Tamper-resistant database audit records
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-secondary border-b border-border text-[11px] font-bold uppercase text-muted-foreground">
              <tr>
                <th className="py-2.5 px-4">Action Event</th>
                <th className="py-2.5 px-3">Actor / Performed By</th>
                <th className="py-2.5 px-3">Entity Target</th>
                <th className="py-2.5 px-3">Entity ID</th>
                <th className="py-2.5 px-3">Timestamp</th>
                <th className="py-2.5 px-4 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground">
              {loading && logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-14 text-center text-xs text-muted-foreground animate-pulse">
                    Loading security audit logs...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-14 text-center text-xs text-muted-foreground">
                    No audit records match the selected action and search filters.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-surface-elevated transition">
                    <td className="py-3 px-4 font-bold">
                      <span className="rounded-full bg-primary/12 border border-primary/30 text-primary px-2.5 py-0.5 text-[11px] font-mono font-black">
                        {log.action}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-bold text-foreground">{log.actor.name}</div>
                      <div className="text-[11px] text-muted-foreground font-medium">
                        {log.actor.role} • {log.actor.email}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-semibold text-foreground">{log.entity}</td>
                    <td className="py-3 px-3 font-mono text-[11px] text-muted-foreground">
                      {log.entityId ? log.entityId.slice(0, 12) : "—"}
                    </td>
                    <td className="py-3 px-3 text-[11px] text-muted-foreground">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {log.metadata ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setActiveLog(log)}
                          className="h-7 text-[11px] rounded-lg text-primary hover:bg-primary/20 font-bold gap-1 cursor-pointer"
                        >
                          <Eye className="h-3 w-3" /> View Data
                        </Button>
                      ) : (
                        <span className="text-[11px] text-muted-foreground italic">No payload</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {totalCount > limit && (
          <div className="p-3 border-t border-border bg-surface-secondary flex items-center justify-between text-xs text-muted-foreground">
            <span>
              Showing {page * limit + 1} to {Math.min((page + 1) * limit, totalCount)} of {totalCount}
            </span>
            <div className="flex gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage(Math.max(0, page - 1))}
                disabled={page === 0}
                className="h-7 text-xs rounded-lg border-border"
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage(page + 1)}
                disabled={(page + 1) * limit >= totalCount}
                className="h-7 text-xs rounded-lg border-border"
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Metadata Detail Modal */}
      {activeLog && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl bg-surface border border-border shadow-xl overflow-hidden p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <FileCode className="h-4 w-4 text-primary" />
                <h4 className="text-sm font-black text-foreground">
                  Audit Event Payload ({activeLog.action})
                </h4>
              </div>
              <button
                onClick={() => setActiveLog(null)}
                className="rounded-full p-1 text-muted-foreground hover:bg-surface-hover"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="text-xs space-y-1">
              <div>
                <b>Actor:</b> {activeLog.actor.name} ({activeLog.actor.email})
              </div>
              <div>
                <b>Timestamp:</b> {new Date(activeLog.createdAt).toLocaleString()}
              </div>
              <div>
                <b>Entity:</b> {activeLog.entity} (ID: {activeLog.entityId || "N/A"})
              </div>
            </div>

            <div className="rounded-xl bg-surface-elevated p-3 text-success font-mono text-[11px] overflow-x-auto max-h-64 scrollbar-thin">
              <pre>{JSON.stringify(activeLog.metadata, null, 2)}</pre>
            </div>

            <div className="flex justify-end pt-2 border-t border-border">
              <Button
                size="sm"
                onClick={() => setActiveLog(null)}
                className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold px-4"
              >
                Close
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
