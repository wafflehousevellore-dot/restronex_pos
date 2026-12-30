"use client";

import { useRestaurantToday } from "@/components/app/RestaurantTimeZone";
import React, { useState } from "react";
import { apiFetch } from "@/lib/api";
import {
  Calendar,
  Clock,
  Play,
  Coffee,
  CheckCircle2,
  Building2,
  CreditCard,
  AlertTriangle,
  RotateCcw,
  Check,
  X,
  Plus,
} from "lucide-react";
import { StaffShiftItem } from "@/app/api/staff/shifts/route";

interface ShiftManagerViewProps {
  shifts: StaffShiftItem[];
  outlets: { id: string; name: string }[];
  onRefresh: () => void;
  onOpenScheduleModal: () => void;
  isOwnerOrManager: boolean;
}

export function ShiftManagerView({
  shifts,
  outlets,
  onRefresh,
  onOpenScheduleModal,
  isOwnerOrManager,
}: ShiftManagerViewProps) {
  const restaurantToday = useRestaurantToday();
  const [selectedOutlet, setSelectedOutlet] = useState("ALL");
  const [selectedShiftType, setSelectedShiftType] = useState("ALL");
  const [selectedDate, setSelectedDate] = useState(() => restaurantToday());
  const [tabFilter, setTabFilter] = useState<"ALL" | "ACTIVE" | "CASHIER" | "HISTORY">("ALL");

  // Reconcile Drawer Modal state
  const [reconcilingShift, setReconcilingShift] = useState<StaffShiftItem | null>(null);
  const [actualCountedCash, setActualCountedCash] = useState("");
  const [reconciliationNotes, setReconciliationNotes] = useState("");
  const [submittingReconcile, setSubmittingReconcile] = useState(false);
  const [figuresError, setFiguresError] = useState(false);
  const expectedCashPaise = reconcilingShift?.expectedCashPaise;
  const cashDifferencePaise =
    expectedCashPaise !== undefined && actualCountedCash
      ? Math.round(parseFloat(actualCountedCash) * 100) - expectedCashPaise
      : null;

  // Filter shifts
  const filteredShifts = shifts.filter((s) => {
    const matchesOutlet = selectedOutlet === "ALL" || s.outletId === selectedOutlet;
    const matchesType = selectedShiftType === "ALL" || s.shiftName === selectedShiftType;
    const matchesDate = !selectedDate || s.scheduledDate === selectedDate;

    let matchesTab = true;
    if (tabFilter === "ACTIVE") matchesTab = s.status === "ACTIVE";
    if (tabFilter === "CASHIER") matchesTab = !!s.cashierShiftId || s.openingPaise !== undefined;
    if (tabFilter === "HISTORY") matchesTab = s.status === "COMPLETED" || s.status === "MISSED";

    return matchesOutlet && matchesType && matchesDate && matchesTab;
  });

  async function handleStartShift(shiftId: string) {
    try {
      const res = await apiFetch("/api/staff/shifts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shiftId, status: "ACTIVE" }),
      });
      if (res.ok) onRefresh();
    } catch {
      alert("Failed to start shift");
    }
  }

  async function handleLogBreak(shiftId: string) {
    const minutes = prompt("Enter break duration in minutes:", "30");
    if (!minutes || isNaN(Number(minutes))) return;

    try {
      const res = await apiFetch("/api/staff/shifts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shiftId, breakMinutes: Number(minutes) }),
      });
      if (res.ok) onRefresh();
    } catch {
      alert("Failed to log break");
    }
  }

  async function handleEndShift(shift: StaffShiftItem) {
    if (!confirm(`End the shift of ${shift.employeeName}?`)) return;

    try {
      const res = await apiFetch("/api/staff/shifts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shiftId: shift.id, status: "COMPLETED" }),
      });
      if (res.ok) onRefresh();
      else alert("Failed to end shift");
    } catch {
      alert("Failed to end shift");
    }
  }

  // The register's takings are read fresh from the server each time the dialog opens
  async function openReconcile(shift: StaffShiftItem) {
    setFiguresError(false);
    setActualCountedCash("");
    setReconciliationNotes("");
    setReconcilingShift({ ...shift, expectedCashPaise: undefined });
    try {
      const params = new URLSearchParams({ outletId: shift.outletId, date: shift.scheduledDate });
      const res = await apiFetch(`/api/staff/shifts?${params.toString()}`);
      const j = res.ok ? await res.json() : null;
      const fresh = j?.shifts?.find((s: StaffShiftItem) => s.id === shift.id);
      if (fresh?.expectedCashPaise === undefined) throw new Error("No register figures");
      setReconcilingShift((current) => (current?.id === shift.id ? fresh : current));
    } catch {
      setFiguresError(true);
    }
  }

  async function handleCloseRegisterSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reconcilingShift || expectedCashPaise === undefined) return;

    const countedRupees = parseFloat(actualCountedCash || "0");
    const countedPaise = Math.round(countedRupees * 100);

    setSubmittingReconcile(true);

    try {
      const res = await apiFetch("/api/staff/shifts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shiftId: reconcilingShift.id,
          closingPaise: countedPaise,
          reconciliationNotes: reconciliationNotes.trim() || undefined,
          status: "COMPLETED",
        }),
      });

      if (res.ok) {
        setReconcilingShift(null);
        setActualCountedCash("");
        setReconciliationNotes("");
        onRefresh();
      } else {
        const j = await res.json();
        alert(j.error || "Failed to reconcile and close shift");
      }
    } catch {
      alert("Error submitting shift reconciliation");
    } finally {
      setSubmittingReconcile(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Header and Filter Controls */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-3.5 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {/* Tab Filter */}
          <div className="flex items-center rounded-lg border border-border bg-surface-secondary p-0.5 text-xs font-semibold">
            {(["ALL", "ACTIVE", "CASHIER", "HISTORY"] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setTabFilter(tab)}
                className={`rounded-md px-2.5 py-1 text-[11px] transition ${
                  tabFilter === tab
                    ? "bg-surface text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab === "ALL" && `All Shifts (${shifts.length})`}
                {tab === "ACTIVE" && `Active Now (${shifts.filter((s) => s.status === "ACTIVE").length})`}
                {tab === "CASHIER" && `Cash Registers (${shifts.filter((s) => s.cashierShiftId || s.openingPaise).length})`}
                {tab === "HISTORY" && "Shift History"}
              </button>
            ))}
          </div>

          {/* Date Picker */}
          <div className="flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 text-xs">
            <Calendar className="h-3.5 w-3.5 text-primary" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="text-xs font-semibold text-foreground outline-none"
            />
          </div>

          {/* Outlet Dropdown */}
          <select
            value={selectedOutlet}
            onChange={(e) => setSelectedOutlet(e.target.value)}
            className="rounded-lg border border-border bg-surface-secondary px-2.5 py-1.5 text-xs font-semibold text-foreground outline-none hover:bg-surface-elevated"
          >
            <option value="ALL">All Outlets</option>
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>

          {/* Shift Type Dropdown */}
          <select
            value={selectedShiftType}
            onChange={(e) => setSelectedShiftType(e.target.value)}
            className="rounded-lg border border-border bg-surface-secondary px-2.5 py-1.5 text-xs font-semibold text-foreground outline-none hover:bg-surface-elevated"
          >
            <option value="ALL">All Presets</option>
            <option value="Morning">Morning (09:00 - 17:00)</option>
            <option value="Evening">Evening (15:00 - 23:00)</option>
            <option value="Night">Night (23:00 - 06:00)</option>
            <option value="Full Day">Full Day (10:00 - 22:00)</option>
          </select>
        </div>

        {isOwnerOrManager && (
          <button
            onClick={onOpenScheduleModal}
            className="flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-bold text-primary-foreground shadow-xs hover:bg-primary-hover transition shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Schedule Shift</span>
          </button>
        )}
      </div>

      {/* Shifts Grid / Table */}
      <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border bg-surface-secondary text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                <th className="py-3 px-4">Employee & Role</th>
                <th className="py-3 px-4">Shift & Timing</th>
                <th className="py-3 px-4">Outlet</th>
                <th className="py-3 px-4">Status & Breaks</th>
                <th className="py-3 px-4">Cashier Float / Variance</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-xs">
              {filteredShifts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-muted-foreground">
                    No shift schedules recorded for this date and criteria.
                  </td>
                </tr>
              ) : (
                filteredShifts.map((shift) => {
                  const isCashier = !!shift.cashierShiftId || (shift.openingPaise ?? 0) > 0;
                  const isOverOrShort = shift.cashDifferencePaise && shift.cashDifferencePaise !== 0;

                  return (
                    <tr key={shift.id} className="transition hover:bg-surface-elevated">
                      {/* Employee */}
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-foreground">{shift.employeeName}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {shift.role}
                          {shift.employeeCode && ` • ID: ${shift.employeeCode}`}
                        </div>
                      </td>

                      {/* Shift Timing */}
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-foreground">{shift.shiftName} Shift</div>
                        <div className="flex items-center gap-1 text-[11px] font-mono text-muted-foreground">
                          <Clock className="h-3 w-3" />
                          {shift.startTime} – {shift.endTime}
                        </div>
                        {shift.actualStartTime && (
                          <div className="text-[11px] text-success">
                            Started: {new Date(shift.actualStartTime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </div>
                        )}
                      </td>

                      {/* Outlet */}
                      <td className="py-3.5 px-4 font-semibold text-foreground">
                        <span className="flex items-center gap-1">
                          <Building2 className="h-3.5 w-3.5 text-primary" />
                          {shift.outletName || "Main Outlet"}
                        </span>
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-4">
                        <div className="space-y-1">
                          {shift.status === "ACTIVE" && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-bold text-success">
                              <span className="h-1.5 w-1.5 rounded-full bg-success animate-pulse" />
                              Active On Duty
                            </span>
                          )}
                          {shift.status === "SCHEDULED" && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-info/10 px-2 py-0.5 text-[11px] font-bold text-info border border-info/30">
                              Scheduled
                            </span>
                          )}
                          {shift.status === "COMPLETED" && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-surface-secondary px-2 py-0.5 text-[11px] font-bold text-foreground">
                              <Check className="h-3 w-3" /> Closed
                            </span>
                          )}
                          {shift.status === "MISSED" && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-bold text-destructive border border-destructive/30">
                              Missed
                            </span>
                          )}

                          {shift.breakMinutes ? (
                            <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                              <Coffee className="h-3 w-3 text-warning" />
                              {shift.breakMinutes} mins break
                            </div>
                          ) : null}
                        </div>
                      </td>

                      {/* Cashier Float / Variance */}
                      <td className="py-3.5 px-4">
                        {isCashier ? (
                          <div className="space-y-0.5 font-mono text-xs">
                            <div className="text-foreground">
                              Float: ₹{((shift.openingPaise || 0) / 100).toLocaleString("en-IN")}
                            </div>
                            {shift.closingPaise !== undefined && shift.closingPaise !== null ? (
                              <div>
                                <span className="text-muted-foreground text-[11px]">Close Count: </span>
                                <span className="font-bold text-foreground">
                                  ₹{(shift.closingPaise / 100).toLocaleString("en-IN")}
                                </span>
                                {isOverOrShort && (
                                  <div
                                    className={`text-[10px] font-bold ${
                                      shift.cashDifferencePaise! > 0
                                        ? "text-success"
                                        : "text-destructive"
                                    }`}
                                  >
                                    {shift.cashDifferencePaise! > 0 ? "Overage: +" : "Shortage: "}
                                    ₹{Math.abs(shift.cashDifferencePaise! / 100).toLocaleString("en-IN")}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-[11px] text-warning font-semibold">
                                Register Open
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-muted-foreground italic">General Shift</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {shift.status === "SCHEDULED" && (
                            <button
                              onClick={() => handleStartShift(shift.id)}
                              className="flex items-center gap-1 rounded bg-primary px-2 py-1 text-[11px] font-bold text-primary-foreground hover:bg-primary-hover"
                            >
                              <Play className="h-3 w-3" />
                              <span>Start</span>
                            </button>
                          )}

                          {shift.status === "ACTIVE" && (
                            <>
                              <button
                                onClick={() => handleLogBreak(shift.id)}
                                className="flex items-center gap-1 rounded border border-border bg-surface-elevated px-2 py-1 text-[11px] font-semibold text-foreground hover:bg-surface-hover"
                                title="Log Break"
                              >
                                <Coffee className="h-3 w-3 text-warning" />
                                <span>Break</span>
                              </button>

                              <button
                                onClick={() => (shift.cashierShiftId ? openReconcile(shift) : handleEndShift(shift))}
                                className="flex items-center gap-1 rounded bg-warning px-2 py-1 text-[11px] font-bold text-warning-foreground hover:bg-warning/85 shadow-xs"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                <span>{shift.cashierShiftId ? "Close & Reconcile" : "End Shift"}</span>
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Reconcile & Close Cashier Register Modal */}
      {reconcilingShift && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="relative flex w-full max-w-md flex-col rounded-2xl border border-border bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-6 py-4">
              <div className="flex items-center gap-2">
                <CreditCard className="h-5 w-5 text-primary" />
                <h2 className="text-base font-bold text-foreground">
                  Close Cashier Shift & Cash Count
                </h2>
              </div>
              <button
                onClick={() => setReconcilingShift(null)}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCloseRegisterSubmit} className="p-6 space-y-4 text-xs">
              <div className="rounded-xl border border-border bg-surface-secondary p-3 space-y-2">
                <div className="font-semibold text-foreground text-sm">
                  {reconcilingShift.employeeName} ({reconcilingShift.role})
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <span className="text-muted-foreground">Opening Float:</span>{" "}
                    <span className="font-mono font-bold text-foreground">
                      ₹{((reconcilingShift.openingPaise || 0) / 100).toLocaleString("en-IN")}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Outlet:</span>{" "}
                    <span className="font-semibold text-foreground">{reconcilingShift.outletName}</span>
                  </div>
                </div>
                {expectedCashPaise !== undefined ? (
                  <div className="grid grid-cols-2 gap-2 border-t border-border pt-2 text-[11px]">
                    {(
                      [
                        ["Cash Sales", reconcilingShift.cashSalesPaise],
                        ["Card Sales", reconcilingShift.cardSalesPaise],
                        ["UPI Sales", reconcilingShift.upiSalesPaise],
                        ["Expected Cash", expectedCashPaise],
                      ] as const
                    ).map(([label, paise]) => (
                      <div key={label}>
                        <span className="text-muted-foreground">{label}:</span>{" "}
                        <span className="font-mono font-bold text-foreground">
                          ₹{((paise || 0) / 100).toLocaleString("en-IN")}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className={`text-[11px] ${figuresError ? "text-destructive" : "text-muted-foreground"}`}>
                    {figuresError
                      ? "The register's sales could not be loaded. Close this window and try again."
                      : "Loading the register's sales..."}
                  </div>
                )}
              </div>

              {/* Counted Cash Input */}
              <div className="space-y-1">
                <label className="font-semibold text-foreground">
                  Physical Cash Count in Drawer (₹) <span className="text-destructive">*</span>
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  placeholder="e.g. 17450"
                  value={actualCountedCash}
                  onChange={(e) => setActualCountedCash(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface-secondary p-3 font-mono text-base font-bold text-foreground outline-none focus:border-primary"
                />
                <span className="text-[11px] text-muted-foreground">
                  Physically count all currency notes and coins before entering
                </span>
              </div>

              {/* Variance Live Feedback */}
              {cashDifferencePaise !== null && (
                <div className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-[11px] text-warning space-y-1">
                  <div className="font-bold flex items-center gap-1">
                    <AlertTriangle className="h-3.5 w-3.5 text-warning" />
                    Register Settlement Calculation
                  </div>
                  <div className="font-mono">
                    {cashDifferencePaise === 0
                      ? "Count matches the expected cash"
                      : `${cashDifferencePaise > 0 ? "Overage: +" : "Shortage: "}₹${Math.abs(cashDifferencePaise / 100).toLocaleString("en-IN")}`}
                  </div>
                  <div className="text-[11px] text-warning">
                    Calculated variance will be stamped in permanent audit records.
                  </div>
                </div>
              )}

              {/* Notes */}
              <div className="space-y-1">
                <label className="font-semibold text-foreground">Handover / Variance Notes</label>
                <textarea
                  rows={2}
                  placeholder="Explain any petty cash payments or currency notes discrepancy..."
                  value={reconciliationNotes}
                  onChange={(e) => setReconciliationNotes(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface-secondary p-2.5 outline-none focus:border-primary"
                />
              </div>

              {/* Actions */}
              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={submittingReconcile || expectedCashPaise === undefined}
                  className="flex-1 flex items-center justify-center gap-2 rounded-lg bg-primary py-2.5 text-xs font-bold text-primary-foreground shadow-xs hover:bg-primary-hover disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>{submittingReconcile ? "Closing Register..." : "Confirm & Close Register"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setReconcilingShift(null)}
                  className="rounded-lg border border-border bg-surface-elevated px-4 py-2.5 font-semibold text-foreground hover:bg-surface-hover"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
