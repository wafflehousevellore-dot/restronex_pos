"use client";

import { useRestaurantToday } from "@/components/app/RestaurantTimeZone";
import React, { useState, useMemo } from "react";
import { formatINR } from "@/lib/money";
import { 
  History, 
  Search, 
  Filter, 
  ArrowUpRight, 
  ArrowDownLeft, 
  Trash2, 
  ShoppingBag, 
  RotateCcw, 
  SlidersHorizontal, 
  TrendingUp,
  FileSpreadsheet
} from "lucide-react";

interface InventoryReportsViewProps {
  movements: any[];
  items: any[];
}

export function InventoryReportsView({ movements, items }: InventoryReportsViewProps) {
  const restaurantToday = useRestaurantToday();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");

  // Map item names by id
  const itemMap = useMemo(() => {
    const map = new Map<string, any>();
    items.forEach((it) => map.set(it.id, it));
    return map;
  }, [items]);

  // Filtered movements
  const filteredMovements = useMemo(() => {
    return movements.filter((m) => {
      const item = itemMap.get(m.inventoryItemId);
      const itemName = item?.name || "";

      if (search.trim()) {
        const q = search.toLowerCase().trim();
        const matchName = itemName.toLowerCase().includes(q);
        const matchRef = (m.reference || "").toLowerCase().includes(q);
        if (!matchName && !matchRef) return false;
      }

      if (typeFilter !== "ALL") {
        if (typeFilter === "WASTE" && m.type !== "WASTE" && m.type !== "DAMAGE" && m.type !== "EXPIRY") {
          return false;
        } else if (typeFilter !== "WASTE" && m.type !== typeFilter) {
          return false;
        }
      }

      return true;
    });
  }, [movements, itemMap, search, typeFilter]);

  // Export CSV
  const handleExportCsv = () => {
    const headers = ["Timestamp", "Item Name", "Type", "Quantity", "Unit", "Reference", "Outlet"];
    const rows = filteredMovements.map((m) => {
      const it = itemMap.get(m.inventoryItemId);
      return [
        new Date(m.createdAt).toLocaleString(),
        `"${it?.name || "Item"}"`,
        m.type,
        m.quantity,
        it?.unit || "",
        `"${(m.reference || "").replace(/"/g, '""')}"`,
        `"${m.outlet?.name || "Main"}"`,
      ];
    });

    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `inventory_audit_movements_${restaurantToday()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-4">
      {/* Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-surface p-3 rounded-2xl border border-border shadow-xs">
        {/* Type Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {[
            { id: "ALL", label: "All Movements" },
            { id: "RECIPE_CONSUMPTION", label: "POS / Recipe Deductions" },
            { id: "PURCHASE", label: "Inward Purchases" },
            { id: "BULK_SALE", label: "Bulk Sales" },
            { id: "WASTE", label: "Wastage / Spoilage" },
            { id: "CUSTOMER_RETURN", label: "Customer Returns" },
            { id: "SUPPLIER_RETURN", label: "Supplier Returns" },
            { id: "AUDIT_ADJUSTMENT", label: "Audit Corrections" },
            { id: "TRANSFER_OUT", label: "Transfers Out" },
            { id: "TRANSFER_IN", label: "Transfers In" },
          ].map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setTypeFilter(st.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                typeFilter === st.id
                  ? "bg-surface-elevated text-foreground shadow-xs"
                  : "bg-surface-secondary text-muted-foreground hover:text-foreground hover:bg-surface-hover"
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>

        {/* Search & Export */}
        <div className="flex items-center gap-2">
          <div className="relative min-w-[220px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search reference or item..."
              className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl bg-surface-secondary border border-border text-foreground placeholder-muted-foreground focus:outline-none focus:border-primary"
            />
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-surface border border-border hover:border-border rounded-xl text-xs font-bold text-foreground shadow-2xs transition cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-primary" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Movements Audit Log */}
      {filteredMovements.length === 0 ? (
        <div className="bg-surface rounded-2xl p-12 text-center border border-border shadow-xs max-w-md mx-auto">
          <History className="h-10 w-10 text-muted-foreground opacity-30 mx-auto mb-2" />
          <h3 className="text-sm font-bold text-foreground">No Movements Logged</h3>
          <p className="text-xs text-muted-foreground mt-1">
            No stock movements match your criteria. Stock deductions and receipts will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="bg-surface rounded-2xl border border-border overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-secondary border-b border-border text-muted-foreground uppercase text-[11px] font-black tracking-wider">
                <tr>
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Ingredient Material</th>
                  <th className="py-3 px-4">Movement Type</th>
                  <th className="py-3 px-4">Quantity Change</th>
                  <th className="py-3 px-4">Reason / Reference</th>
                  <th className="py-3 px-4 text-right">Branch Outlet</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredMovements.map((m) => {
                  const it = itemMap.get(m.inventoryItemId);
                  const isPositive = m.quantity > 0;
                  const absQty = Math.abs(m.quantity);

                  let badgeColor = "bg-surface-secondary text-foreground";
                  if (m.type === "SALE_CONSUMPTION") badgeColor = "bg-info/15 text-info";
                  else if (m.type === "PURCHASE" || m.type === "OPENING_STOCK") badgeColor = "bg-success/15 text-success";
                  else if (m.type === "WASTE" || m.type === "DAMAGE" || m.type === "EXPIRY") badgeColor = "bg-destructive/15 text-destructive";
                  else if (m.type === "RETURN") badgeColor = "bg-violet/15 text-violet";

                  return (
                    <tr key={m.id} className="hover:bg-surface-elevated transition">
                      <td className="py-3 px-4 text-muted-foreground">
                        <div className="font-semibold text-foreground">
                          {new Date(m.createdAt).toLocaleDateString()}
                        </div>
                        <div className="text-[11px]">
                          {new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-extrabold text-foreground text-sm">
                          {it?.name || "Raw Material"}
                        </div>
                        <div className="text-[11px] text-muted-foreground">Unit: {it?.unit || "KG"}</div>
                      </td>

                      <td className="py-3 px-4">
                        <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase tracking-wider ${badgeColor}`}>
                          {m.type.replace(/_/g, " ")}
                        </span>
                      </td>

                      <td className="py-3 px-4">
                        <span
                          className={`font-black text-sm ${
                            isPositive ? "text-primary" : "text-destructive"
                          }`}
                        >
                          {isPositive ? `+${absQty}` : `-${absQty}`} {it?.unit || ""}
                        </span>
                      </td>

                      <td className="py-3 px-4 max-w-sm">
                        <div className="text-xs text-foreground font-semibold truncate">
                          {m.reference || "Operational inventory update"}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-right">
                        <span className="font-semibold text-muted-foreground">
                          {m.outlet?.name || "Main Outlet"}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
