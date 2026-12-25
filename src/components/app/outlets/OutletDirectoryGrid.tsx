"use client";

import React, { useState } from "react";
import { formatINR } from "@/lib/money";
import { 
  Building2, 
  MapPin, 
  Phone, 
  Clock, 
  Users, 
  Utensils, 
  Edit2, 
  ExternalLink, 
  Check, 
  Power, 
  Search, 
  ChevronRight,
  TrendingUp,
  ShoppingBag
} from "lucide-react";

interface OutletDirectoryGridProps {
  outlets: any[];
  onSelectOutlet: (outletId: string) => void;
  onEditOutlet: (outlet: any) => void;
  onToggleStatus: (outletId: string, currentStatus: string) => Promise<void>;
  onDeleteOutlet: (outletId: string) => Promise<void>;
}

export function OutletDirectoryGrid({
  outlets,
  onSelectOutlet,
  onEditOutlet,
  onToggleStatus,
  onDeleteOutlet,
}: OutletDirectoryGridProps) {
  const [search, setSearch] = useState("");
  const [cityFilter, setCityFilter] = useState("ALL");

  const cities = Array.from(new Set(outlets.map((o) => o.city || "Bengaluru")));

  const filteredOutlets = outlets.filter((o) => {
    if (search.trim()) {
      const q = search.toLowerCase().trim();
      const matchName = o.name.toLowerCase().includes(q);
      const matchCity = (o.city || "").toLowerCase().includes(q);
      const matchAddress = (o.address || "").toLowerCase().includes(q);
      if (!matchName && !matchCity && !matchAddress) return false;
    }
    if (cityFilter !== "ALL" && (o.city || "Bengaluru") !== cityFilter) {
      return false;
    }
    return true;
  });

  return (
    <div className="space-y-4">
      {/* Search & City Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-surface p-3 rounded-2xl border border-border shadow-xs">
        {/* City Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setCityFilter("ALL")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
              cityFilter === "ALL"
                ? "bg-surface-elevated text-foreground shadow-xs"
                : "bg-surface-secondary text-muted-foreground hover:text-foreground hover:bg-surface-elevated"
            }`}
          >
            All Locations ({outlets.length})
          </button>
          {cities.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCityFilter(c)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                cityFilter === c
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "bg-surface-secondary text-muted-foreground hover:text-foreground hover:bg-surface-elevated"
              }`}
            >
              {c}
            </button>
          ))}
        </div>

        {/* Search */}
        <div className="relative min-w-[240px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search branch name, address, or city..."
            className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl bg-surface-secondary border border-border text-foreground placeholder-muted-foreground focus:outline-none focus:border-primary"
          />
        </div>
      </div>

      {/* Grid of Outlets */}
      {filteredOutlets.length === 0 ? (
        <div className="bg-surface rounded-2xl p-12 text-center border border-border shadow-xs max-w-md mx-auto">
          <Building2 className="h-10 w-10 text-muted-foreground opacity-30 mx-auto mb-2" />
          <h3 className="text-sm font-bold text-foreground">No Outlets Found</h3>
          <p className="text-xs text-muted-foreground mt-1">
            No branch locations match your search or filter. Click &quot;+ Add New Outlet&quot; to expand your chain.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredOutlets.map((outlet) => {
            const isActive = outlet.status === "ACTIVE";
            const serviceList = (outlet.serviceModes || "DINE_IN,TAKEAWAY,DELIVERY").split(",");

            return (
              <div
                key={outlet.id}
                className={`bg-surface rounded-2xl p-5 border shadow-xs transition hover:shadow-md flex flex-col justify-between ${
                  isActive ? "border-border hover:border-primary/60" : "border-border bg-surface-secondary opacity-75"
                }`}
              >
                <div>
                  {/* Card Header */}
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-black text-foreground tracking-tight">
                          {outlet.name}
                        </h3>
                        <span
                          className={`text-[11px] font-extrabold uppercase px-2 py-0.5 rounded-full ${
                            isActive
                              ? "bg-success/15 text-success"
                              : "bg-surface-elevated text-foreground"
                          }`}
                        >
                          {outlet.status}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-muted-foreground mt-0.5 flex items-center gap-1">
                        <MapPin className="h-3 w-3 text-primary" />
                        <span>{outlet.city || "City not set"}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onEditOutlet(outlet)}
                        className="p-1.5 hover:bg-surface-hover text-muted-foreground hover:text-foreground rounded-xl transition cursor-pointer"
                        title="Edit Branch Settings"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onToggleStatus(outlet.id, outlet.status)}
                        className={`p-1.5 rounded-xl transition cursor-pointer ${
                          isActive
                            ? "hover:bg-destructive/18 text-muted-foreground hover:text-destructive"
                            : "hover:bg-success/18 text-success"
                        }`}
                        title={isActive ? "Deactivate Branch" : "Activate Branch"}
                      >
                        <Power className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Address & Hours */}
                  <div className="mt-3 space-y-1 text-xs text-muted-foreground">
                    {outlet.address && (
                      <div className="truncate">
                        {outlet.address}
                      </div>
                    )}
                    {outlet.phone && (
                      <div className="flex items-center gap-1.5">
                        <Phone className="h-3 w-3 text-primary" />
                        <span>{outlet.phone}</span>
                      </div>
                    )}
                    {outlet.openingHours && (
                      <div className="flex items-center gap-1.5">
                        <Clock className="h-3 w-3 text-primary" />
                        <span>{outlet.openingHours}</span>
                      </div>
                    )}
                  </div>

                  {/* Service Modes */}
                  <div className="mt-3 flex flex-wrap gap-1">
                    {serviceList.map((mode: string) => (
                      <span
                        key={mode}
                        className="text-[11px] font-bold uppercase tracking-wider bg-surface-secondary text-foreground px-2 py-0.5 rounded-md"
                      >
                        {mode.trim()}
                      </span>
                    ))}
                  </div>

                  {/* Performance Metrics */}
                  <div className="mt-4 grid grid-cols-2 gap-2 bg-surface-secondary p-3 rounded-2xl border border-border">
                    <div>
                      <span className="text-[11px] uppercase font-bold text-muted-foreground flex items-center gap-1">
                        <TrendingUp className="h-3 w-3 text-success" />
                        Revenue
                      </span>
                      <div className="text-sm font-black text-foreground mt-0.5">
                        {formatINR(outlet.revenuePaise || 0)}
                      </div>
                    </div>

                    <div>
                      <span className="text-[11px] uppercase font-bold text-muted-foreground flex items-center gap-1">
                        <ShoppingBag className="h-3 w-3 text-info" />
                        Orders
                      </span>
                      <div className="text-sm font-black text-foreground mt-0.5">
                        {outlet.orderCount || 0}
                      </div>
                    </div>

                    <div className="pt-1 border-t border-border">
                      <span className="text-[11px] uppercase font-bold text-muted-foreground">Tables</span>
                      <div className="text-xs font-black text-foreground mt-0.5">
                        {outlet.tableCount || 0} dining tables
                      </div>
                    </div>

                    <div className="pt-1 border-t border-border">
                      <span className="text-[11px] uppercase font-bold text-muted-foreground">Staff</span>
                      <div className="text-xs font-black text-foreground mt-0.5">
                        {outlet.staffCount || 0} members
                      </div>
                    </div>
                  </div>
                </div>

                {/* Card Footer: Switch to Branch */}
                <div className="mt-4 pt-3 border-t border-border">
                  <button
                    type="button"
                    onClick={() => onSelectOutlet(outlet.id)}
                    className="w-full py-2 bg-surface-elevated hover:bg-surface-hover text-foreground text-xs font-bold rounded-xl transition text-center cursor-pointer shadow-xs flex items-center justify-center gap-1.5"
                  >
                    <span>Manage Branch Workspace</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
