"use client";

import React, { useState } from "react";
import { formatINR } from "@/lib/money";
import { 
  Users, 
  Utensils, 
  Clock, 
  QrCode, 
  ArrowRightLeft, 
  MoreVertical, 
  ExternalLink, 
  Check, 
  Sparkles, 
  Edit2, 
  Trash2, 
  AlertTriangle,
  Receipt,
  Printer
} from "lucide-react";
import Link from "next/link";

interface VisualFloorPlanViewProps {
  tables: any[];
  onSelectTable: (table: any) => void;
  onOpenQrModal: (table: any) => void;
  onOpenShiftModal: (table: any) => void;
  onOpenEditModal: (table: any) => void;
  onUpdateStatus: (tableId: string, status: string) => Promise<void>;
  onCloseTable: (tableId: string) => Promise<void>;
  onDeleteTable: (tableId: string) => Promise<void>;
  viewMode: "MAP" | "GRID";
}

export function VisualFloorPlanView({
  tables,
  onSelectTable,
  onOpenQrModal,
  onOpenShiftModal,
  onOpenEditModal,
  onUpdateStatus,
  onCloseTable,
  onDeleteTable,
  viewMode,
}: VisualFloorPlanViewProps) {
  const [activeMenuTableId, setActiveMenuTableId] = useState<string | null>(null);

  // Helper to format dining duration
  const getElapsedDuration = (createdAt?: string | Date) => {
    if (!createdAt) return "Active";
    const start = new Date(createdAt).getTime();
    const now = Date.now();
    const diffMins = Math.floor((now - start) / (1000 * 60));
    if (diffMins < 60) return `${Math.max(diffMins, 1)}m`;
    const hours = Math.floor(diffMins / 60);
    const mins = diffMins % 60;
    return `${hours}h ${mins}m`;
  };

  // Group tables by area
  const tablesByArea: Record<string, any[]> = tables.reduce((acc: Record<string, any[]>, t) => {
    const area = t.area || "Main Hall";
    if (!acc[area]) acc[area] = [];
    acc[area].push(t);
    return acc;
  }, {});

  if (tables.length === 0) {
    return (
      <div className="bg-surface rounded-2xl p-12 text-center border border-border shadow-xs max-w-lg mx-auto">
        <Utensils className="h-12 w-12 text-muted-foreground mx-auto mb-3 opacity-40" />
        <h3 className="text-base font-bold text-foreground">No Tables Found</h3>
        <p className="text-xs text-muted-foreground mt-1">
          No dining tables match your selected area or filter. Adjust your filter or add new tables to this outlet.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {(Object.entries(tablesByArea) as [string, any[]][]).map(([areaName, areaTables]) => (
        <div key={areaName} className="space-y-3">
          {/* Area Section Title */}
          <div className="flex items-center justify-between border-b border-border pb-2">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-primary" />
              <h2 className="text-sm font-black uppercase tracking-wider text-foreground">{areaName}</h2>
              <span className="text-xs font-semibold text-muted-foreground bg-surface-secondary px-2 py-0.5 rounded-full">
                {areaTables.length} tables • {areaTables.reduce((s, t) => s + (t.capacity || 4), 0)} seats
              </span>
            </div>
            <div className="text-xs text-muted-foreground font-medium">
              {areaTables.filter((t) => t.status === "AVAILABLE").length} available
            </div>
          </div>

          {/* Tables Grid / Floor Layout */}
          <div
            className={`grid gap-4 ${
              viewMode === "GRID"
                ? "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6"
                : "grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
            }`}
          >
            {areaTables.map((table) => {
              const isOccupied = table.status === "OCCUPIED" || table.status === "BILLING";
              const isBilled = table.status === "BILLED";
              const isReserved = table.status === "RESERVED";
              const isCleaning = table.status === "CLEANING";
              const isAvailable = table.status === "AVAILABLE";

              // Visual styling per status
              let statusBorder = "border-border hover:border-primary/60";
              let statusBg = "bg-surface";
              let statusBadgeBg = "bg-success/15 text-success";
              let statusLabel = "Available";

              if (isOccupied) {
                statusBorder = "border-info/30 ring-1 ring-info/30";
                statusBg = "bg-info/6";
                statusBadgeBg = "bg-info text-info-foreground";
                statusLabel = "Occupied";
              } else if (isBilled) {
                statusBorder = "border-warning/30 ring-1 ring-warning/30";
                statusBg = "bg-warning/6";
                statusBadgeBg = "bg-warning text-warning-foreground";
                statusLabel = "Billed";
              } else if (isReserved) {
                statusBorder = "border-violet/30 ring-1 ring-violet/30";
                statusBg = "bg-violet/6";
                statusBadgeBg = "bg-violet text-violet-foreground";
                statusLabel = "Reserved";
              } else if (isCleaning) {
                statusBorder = "border-warning/30 ring-1 ring-warning/30";
                statusBg = "bg-warning/6";
                statusBadgeBg = "bg-warning text-warning-foreground";
                statusLabel = "Cleaning";
              }

              // Shape representation
              const isLarge = (table.capacity || 4) >= 7;
              const isRound = (table.capacity || 4) >= 5 && (table.capacity || 4) <= 6;

              return (
                <div
                  key={table.id}
                  className={`group relative rounded-2xl border ${statusBorder} ${statusBg} p-3.5 shadow-xs transition-all duration-200 hover:shadow-md flex flex-col justify-between ${
                    isRound ? "rounded-3xl" : ""
                  }`}
                >
                  {/* Card Header: Table Number & QR / Actions */}
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-lg font-black text-foreground tracking-tight">
                          {table.number}
                        </span>
                        <span
                          className={`text-[11px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${statusBadgeBg}`}
                        >
                          {statusLabel}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <Users className="h-3 w-3" />
                          <span>{table.capacity || 4} seats</span>
                        </span>
                        {table.waiterName && (
                          <span className="text-foreground font-semibold truncate max-w-[90px]">
                            • {table.waiterName}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Top Right Actions */}
                    <div className="flex items-center gap-1">
                      {/* QR Tent preview button */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenQrModal(table);
                        }}
                        className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-surface-hover transition cursor-pointer"
                        title="View Table QR Code"
                      >
                        <QrCode className="h-4 w-4" />
                      </button>

                      {/* Menu trigger */}
                      <div className="relative">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveMenuTableId(activeMenuTableId === table.id ? null : table.id);
                          }}
                          className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-surface-hover transition cursor-pointer"
                        >
                          <MoreVertical className="h-4 w-4" />
                        </button>

                        {/* Dropdown Menu */}
                        {activeMenuTableId === table.id && (
                          <div
                            className="absolute right-0 top-full mt-1 w-44 bg-surface rounded-xl shadow-lg border border-border py-1 z-30 text-xs font-semibold"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onOpenEditModal(table);
                                setActiveMenuTableId(null);
                              }}
                              className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-surface-hover text-foreground cursor-pointer"
                            >
                              <Edit2 className="h-3.5 w-3.5 text-muted-foreground" />
                              <span>Edit Table</span>
                            </button>

                            {isOccupied && (
                              <button
                                type="button"
                                onClick={() => {
                                  onOpenShiftModal(table);
                                  setActiveMenuTableId(null);
                                }}
                                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-surface-hover text-foreground cursor-pointer"
                              >
                                <ArrowRightLeft className="h-3.5 w-3.5 text-info" />
                                <span>Shift Table Order</span>
                              </button>
                            )}

                            {isCleaning && (
                              <button
                                type="button"
                                onClick={() => {
                                  onUpdateStatus(table.id, "AVAILABLE");
                                  setActiveMenuTableId(null);
                                }}
                                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-success/18 text-success cursor-pointer"
                              >
                                <Check className="h-3.5 w-3.5 text-success" />
                                <span>Mark Available</span>
                              </button>
                            )}

                            {!isCleaning && !isOccupied && (
                              <button
                                type="button"
                                onClick={() => {
                                  onUpdateStatus(table.id, "CLEANING");
                                  setActiveMenuTableId(null);
                                }}
                                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-warning/18 text-warning cursor-pointer"
                              >
                                <Sparkles className="h-3.5 w-3.5 text-warning" />
                                <span>Mark for Cleaning</span>
                              </button>
                            )}

                            {isOccupied && (
                              <button
                                type="button"
                                onClick={() => {
                                  onCloseTable(table.id);
                                  setActiveMenuTableId(null);
                                }}
                                className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-warning/18 text-warning cursor-pointer"
                              >
                                <Check className="h-3.5 w-3.5 text-warning" />
                                <span>Clear / Release Table</span>
                              </button>
                            )}

                            <div className="border-t border-border my-1" />

                            <button
                              type="button"
                              onClick={() => {
                                onDeleteTable(table.id);
                                setActiveMenuTableId(null);
                              }}
                              className="w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-destructive/18 text-destructive cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Delete Table</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Middle Content: Live Order Info or Seating State */}
                  <div
                    onClick={() => onSelectTable(table)}
                    className="my-3 py-2 cursor-pointer border-t border-dashed border-border"
                  >
                    {isOccupied || isBilled ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-muted-foreground flex items-center gap-1">
                            <Clock className="h-3 w-3 text-info" />
                            <span>{getElapsedDuration(table.activeOrder?.createdAt)}</span>
                          </span>
                          <span className="font-bold text-foreground">
                            {table.activeOrder?.items?.length || 0} items
                          </span>
                        </div>

                        <div className="flex items-baseline justify-between">
                          <span className="text-[11px] text-muted-foreground uppercase font-semibold">
                            Total Bill
                          </span>
                          <span className="text-base font-black text-foreground">
                            {formatINR(table.orderTotalPaise || table.activeOrder?.totalAmountPaise || 0)}
                          </span>
                        </div>
                      </div>
                    ) : isCleaning ? (
                      <div className="py-2 text-center text-xs text-warning font-semibold bg-warning/8 rounded-xl">
                        Table needs sanitizing & reset
                      </div>
                    ) : isReserved ? (
                      <div className="py-2 text-center text-xs text-violet font-semibold bg-violet/8 rounded-xl">
                        Reserved for upcoming guest
                      </div>
                    ) : (
                      <div className="py-2 text-center text-xs text-success font-semibold bg-success/6 rounded-xl hover:bg-success/11 transition">
                        Available • Ready to Seat
                      </div>
                    )}
                  </div>

                  {/* Card Footer Actions */}
                  <div className="flex items-center gap-2 pt-1 border-t border-border">
                    {isOccupied || isBilled ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onSelectTable(table)}
                          className="flex-1 py-1.5 bg-surface-elevated hover:bg-surface-hover text-foreground text-xs font-bold rounded-xl transition text-center cursor-pointer shadow-xs"
                        >
                          View Order
                        </button>
                        <Link
                          href={`/app/pos?tableId=${table.id}`}
                          className="p-1.5 bg-primary hover:bg-primary-hover text-primary-foreground rounded-xl transition cursor-pointer shadow-xs flex items-center justify-center"
                          title="Open in POS"
                        >
                          <Utensils className="h-4 w-4" />
                        </Link>
                      </>
                    ) : (
                      <>
                        <Link
                          href={`/app/pos?tableId=${table.id}`}
                          className="flex-1 py-1.5 bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold rounded-xl transition text-center cursor-pointer shadow-xs flex items-center justify-center gap-1.5"
                        >
                          <Utensils className="h-3.5 w-3.5" />
                          <span>Take Order</span>
                        </Link>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
