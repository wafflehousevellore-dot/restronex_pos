"use client";

import React from "react";
import { formatINR } from "@/lib/money";
import { 
  Users, 
  Utensils, 
  Clock, 
  CheckCircle2, 
  AlertCircle, 
  Sparkles,
  TrendingUp,
  Percent
} from "lucide-react";

interface TableMetricsBarProps {
  tables: any[];
}

export function TableMetricsBar({ tables }: TableMetricsBarProps) {
  const totalTables = tables.length;
  const availableTables = tables.filter((t) => t.status === "AVAILABLE").length;
  const occupiedTables = tables.filter((t) => t.status === "OCCUPIED" || t.status === "BILLING").length;
  const reservedTables = tables.filter((t) => t.status === "RESERVED").length;
  const billedTables = tables.filter((t) => t.status === "BILLED" || t.status === "BILLING").length;
  const cleaningTables = tables.filter((t) => t.status === "CLEANING").length;

  const totalSeats = tables.reduce((sum, t) => sum + (t.capacity || 4), 0);
  const occupiedSeats = tables
    .filter((t) => t.status === "OCCUPIED" || t.status === "BILLING" || t.status === "BILLED")
    .reduce((sum, t) => sum + (t.capacity || 4), 0);

  const occupancyRate = totalSeats > 0 ? Math.round((occupiedSeats / totalSeats) * 100) : 0;
  
  const activeRevenuePaise = tables.reduce((sum, t) => sum + (t.orderTotalPaise || 0), 0);

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
      {/* Total Tables */}
      <div className="bg-surface rounded-2xl p-3.5 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Total Tables</span>
          <Utensils className="h-4 w-4 text-primary" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-2xl font-black text-foreground">{totalTables}</span>
          <span className="text-xs text-muted-foreground font-medium">{totalSeats} seats</span>
        </div>
      </div>

      {/* Available */}
      <div className="bg-surface rounded-2xl p-3.5 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-success" />
            Available
          </span>
          <CheckCircle2 className="h-4 w-4 text-success" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-2xl font-black text-foreground">{availableTables}</span>
          <span className="text-xs text-muted-foreground font-medium">Ready</span>
        </div>
      </div>

      {/* Occupied */}
      <div className="bg-surface rounded-2xl p-3.5 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-info" />
            Occupied
          </span>
          <Users className="h-4 w-4 text-info" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-2xl font-black text-foreground">{occupiedTables}</span>
          <span className="text-xs text-muted-foreground font-medium">{occupiedSeats} seated</span>
        </div>
      </div>

      {/* Reserved */}
      <div className="bg-surface rounded-2xl p-3.5 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-violet" />
            Reserved
          </span>
          <Clock className="h-4 w-4 text-violet" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-2xl font-black text-foreground">{reservedTables}</span>
          <span className="text-xs text-muted-foreground font-medium">Booked</span>
        </div>
      </div>

      {/* Billed / Cleaning */}
      <div className="bg-surface rounded-2xl p-3.5 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-warning" />
            Billed / Clean
          </span>
          <Sparkles className="h-4 w-4 text-warning" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-2xl font-black text-foreground">{billedTables + cleaningTables}</span>
          <span className="text-xs text-muted-foreground font-medium">
            {billedTables} bil / {cleaningTables} cln
          </span>
        </div>
      </div>

      {/* Seating Occupancy % */}
      <div className="bg-surface rounded-2xl p-3.5 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Occupancy</span>
          <Percent className="h-4 w-4 text-primary" />
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-2xl font-black text-foreground">{occupancyRate}%</span>
          <div className="w-14 bg-surface-secondary rounded-full h-2 overflow-hidden">
            <div 
              className={`h-full rounded-full transition-all duration-500 ${
                occupancyRate > 80 ? "bg-destructive" : occupancyRate > 50 ? "bg-warning" : "bg-primary"
              }`}
              style={{ width: `${Math.min(occupancyRate, 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Active Revenue */}
      <div className="col-span-2 md:col-span-1 lg:col-span-1 bg-surface rounded-2xl p-3.5 border border-border shadow-xs flex flex-col justify-between">
        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
          <span>Active Sales</span>
          <TrendingUp className="h-4 w-4 text-success" />
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-xl font-black text-foreground">
            {formatINR(activeRevenuePaise)}
          </span>
          <span className="text-[11px] text-muted-foreground font-semibold uppercase">Live</span>
        </div>
      </div>
    </div>
  );
}
