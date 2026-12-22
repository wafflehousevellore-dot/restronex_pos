"use client";

import React from "react";
import { 
  Layers, 
  Search, 
  Plus, 
  Map, 
  LayoutGrid, 
  Check, 
  Users, 
  Clock, 
  Sparkles,
  Filter
} from "lucide-react";

interface FloorAreaTabsProps {
  areas: string[];
  selectedArea: string;
  onSelectArea: (area: string) => void;
  statusFilter: string;
  onSelectStatus: (status: string) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  viewMode: "MAP" | "GRID";
  onViewModeChange: (mode: "MAP" | "GRID") => void;
  onOpenAddTable: () => void;
  areaCounts: Record<string, number>;
}

export function FloorAreaTabs({
  areas,
  selectedArea,
  onSelectArea,
  statusFilter,
  onSelectStatus,
  searchQuery,
  onSearchChange,
  viewMode,
  onViewModeChange,
  onOpenAddTable,
  areaCounts,
}: FloorAreaTabsProps) {
  const statusOptions = [
    { id: "ALL", label: "All Tables" },
    { id: "AVAILABLE", label: "Available", color: "bg-success" },
    { id: "OCCUPIED", label: "Occupied", color: "bg-info" },
    { id: "BILLED", label: "Billed", color: "bg-warning" },
    { id: "RESERVED", label: "Reserved", color: "bg-violet" },
    { id: "CLEANING", label: "Cleaning", color: "bg-muted-foreground" },
  ];

  return (
    <div className="space-y-3">
      {/* Area Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-surface p-2 rounded-2xl border border-border shadow-xs">
        {/* Horizontal scroll of area pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
          <button
            type="button"
            onClick={() => onSelectArea("ALL")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
              selectedArea === "ALL"
                ? "bg-surface-elevated text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground hover:bg-surface-elevated"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>All Areas</span>
            <span
              className={`ml-1 text-[11px] px-1.5 py-0.2 rounded-full ${
                selectedArea === "ALL" ? "bg-surface-hover text-foreground" : "bg-surface-elevated text-foreground"
              }`}
            >
              {areaCounts["ALL"] || 0}
            </span>
          </button>

          {areas.map((area) => (
            <button
              key={area}
              type="button"
              onClick={() => onSelectArea(area)}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                selectedArea === area
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground hover:bg-surface-elevated"
              }`}
            >
              <span>{area}</span>
              <span
                className={`ml-1 text-[11px] px-1.5 py-0.2 rounded-full ${
                  selectedArea === area ? "bg-white/30 text-primary-foreground" : "bg-surface-elevated text-foreground"
                }`}
              >
                {areaCounts[area] || 0}
              </span>
            </button>
          ))}
        </div>

        {/* Right side: View mode toggle & Add Table */}
        <div className="flex items-center gap-2">
          {/* View switcher */}
          <div className="flex items-center bg-surface-secondary p-0.5 rounded-xl text-xs font-bold">
            <button
              type="button"
              onClick={() => onViewModeChange("MAP")}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg transition cursor-pointer ${
                viewMode === "MAP"
                  ? "bg-surface text-foreground shadow-2xs font-extrabold"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Map className="h-3.5 w-3.5" />
              <span>Floor Map</span>
            </button>
            <button
              type="button"
              onClick={() => onViewModeChange("GRID")}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg transition cursor-pointer ${
                viewMode === "GRID"
                  ? "bg-surface text-foreground shadow-2xs font-extrabold"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>Grid</span>
            </button>
          </div>

          {/* New Table button */}
          <button
            type="button"
            onClick={onOpenAddTable}
            className="flex items-center gap-1.5 bg-primary hover:bg-primary-hover text-primary-foreground px-3.5 py-1.5 rounded-xl text-xs font-bold shadow-xs transition cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Add Table</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Status filters */}
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5">
          {statusOptions.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => onSelectStatus(st.id)}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-semibold transition cursor-pointer ${
                statusFilter === st.id
                  ? "bg-surface border-2 border-primary text-foreground font-bold shadow-xs"
                  : "bg-surface border border-border text-muted-foreground hover:text-foreground hover:border-border"
              }`}
            >
              {st.color && <span className={`h-2 w-2 rounded-full ${st.color}`} />}
              <span>{st.label}</span>
            </button>
          ))}
        </div>

        {/* Search input */}
        <div className="relative min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search table # or waiter..."
            className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl bg-surface-secondary border border-border text-foreground placeholder-muted-foreground focus:outline-none focus:border-primary transition shadow-xs"
          />
        </div>
      </div>
    </div>
  );
}
