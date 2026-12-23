"use client";

import { useRestaurantToday } from "@/components/app/RestaurantTimeZone";
import React, { useMemo } from "react";
import { formatINR } from "@/lib/money";
import { 
  BarChart3, 
  TrendingUp, 
  Award, 
  ShoppingBag, 
  Users, 
  Utensils, 
  FileSpreadsheet,
  Layers
} from "lucide-react";

interface OutletComparisonViewProps {
  outlets: any[];
  totalRevenuePaise: number;
  totalOrders: number;
}

export function OutletComparisonView({
  outlets,
  totalRevenuePaise,
  totalOrders,
}: OutletComparisonViewProps) {
  const restaurantToday = useRestaurantToday();
  // Sort outlets by revenue descending
  const sortedOutlets = useMemo(() => {
    return [...outlets].sort((a, b) => (b.revenuePaise || 0) - (a.revenuePaise || 0));
  }, [outlets]);

  // Export CSV
  const handleExportCsv = () => {
    const headers = [
      "Rank",
      "Branch Name",
      "City",
      "Status",
      "Revenue (INR)",
      "Revenue Share %",
      "Total Orders",
      "AOV (INR)",
      "Tables",
      "Staff",
    ];

    const rows = sortedOutlets.map((o, idx) => {
      const sharePct = totalRevenuePaise > 0 ? ((o.revenuePaise || 0) / totalRevenuePaise * 100).toFixed(1) : "0.0";
      return [
        idx + 1,
        `"${o.name}"`,
        `"${o.city || "Bengaluru"}"`,
        o.status,
        ((o.revenuePaise || 0) / 100).toFixed(2),
        `${sharePct}%`,
        o.orderCount || 0,
        ((o.aovPaise || 0) / 100).toFixed(2),
        o.tableCount || 0,
        o.staffCount || 0,
      ];
    });

    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `chain_outlet_performance_${restaurantToday()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {/* Visual Revenue Share Bars */}
      <div className="bg-surface p-5 rounded-2xl border border-border shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-black text-foreground flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-primary" />
              <span>Chain Revenue Contribution by Branch</span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Live gross revenue split across {outlets.length} locations
            </p>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-surface-elevated hover:bg-surface-hover border border-border rounded-xl text-xs font-bold text-foreground transition cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-primary" />
            <span>Export Table CSV</span>
          </button>
        </div>

        {/* Stacked segmented bar */}
        <div className="w-full bg-surface-secondary rounded-full h-3 overflow-hidden flex">
          {sortedOutlets.map((o, idx) => {
            const share = totalRevenuePaise > 0 ? (o.revenuePaise / totalRevenuePaise) * 100 : 0;
            const colors = [
              "bg-primary",
              "bg-success",
              "bg-success",
              "bg-info",
              "bg-info",
              "bg-violet",
            ];
            const color = colors[idx % colors.length];

            return (
              <div
                key={o.id}
                className={`${color} h-full transition-all duration-500`}
                style={{ width: `${Math.max(1, share)}%` }}
                title={`${o.name}: ${share.toFixed(1)}%`}
              />
            );
          })}
        </div>

        {/* Legend */}
        <div className="flex flex-wrap items-center gap-3 pt-2">
          {sortedOutlets.slice(0, 6).map((o, idx) => {
            const share = totalRevenuePaise > 0 ? ((o.revenuePaise / totalRevenuePaise) * 100).toFixed(1) : "0.0";
            const colors = [
              "bg-primary",
              "bg-success",
              "bg-success",
              "bg-info",
              "bg-info",
              "bg-violet",
            ];
            const color = colors[idx % colors.length];

            return (
              <div key={o.id} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className={`h-2.5 w-2.5 rounded-full ${color}`} />
                <span className="font-semibold text-foreground">{o.name}</span>
                <span className="font-bold text-primary">({share}%)</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Comparative Performance Table */}
      <div className="bg-surface rounded-2xl border border-border overflow-hidden shadow-xs">
        <div className="p-4 border-b border-border bg-surface-secondary">
          <h3 className="text-sm font-black text-foreground">
            Branch Benchmark Comparison Matrix
          </h3>
          <p className="text-xs text-muted-foreground">
            Side-by-side revenue, order volume, check average and staffing efficiency
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-secondary border-b border-border text-muted-foreground uppercase text-[11px] font-black tracking-wider">
              <tr>
                <th className="py-3 px-4">Rank</th>
                <th className="py-3 px-4">Branch Outlet</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Gross Revenue</th>
                <th className="py-3 px-4">Share %</th>
                <th className="py-3 px-4">Total Orders</th>
                <th className="py-3 px-4">AOV</th>
                <th className="py-3 px-4">Tables</th>
                <th className="py-3 px-4 text-right">Staff Size</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {sortedOutlets.map((o, idx) => {
                const sharePct = totalRevenuePaise > 0 ? ((o.revenuePaise || 0) / totalRevenuePaise * 100).toFixed(1) : "0.0";
                const isTop = idx === 0 && o.revenuePaise > 0;

                return (
                  <tr key={o.id} className="hover:bg-surface-elevated transition">
                    <td className="py-3.5 px-4 font-black">
                      {isTop ? (
                        <span className="inline-flex items-center gap-1 bg-warning/15 text-warning px-2 py-0.5 rounded-full font-black text-[11px]">
                          <Award className="h-3 w-3 text-warning" />
                          #1
                        </span>
                      ) : (
                        <span className="text-muted-foreground">#{idx + 1}</span>
                      )}
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="font-extrabold text-foreground text-sm">{o.name}</div>
                      <div className="text-[11px] text-muted-foreground">{o.city || "Bengaluru"}</div>
                    </td>

                    <td className="py-3.5 px-4">
                      <span
                        className={`text-[11px] font-extrabold uppercase px-2 py-0.5 rounded-full ${
                          o.status === "ACTIVE"
                            ? "bg-success/15 text-success"
                            : "bg-surface-secondary text-foreground"
                        }`}
                      >
                        {o.status}
                      </span>
                    </td>

                    <td className="py-3.5 px-4">
                      <span className="font-black text-foreground text-sm">
                        {formatINR(o.revenuePaise || 0)}
                      </span>
                    </td>

                    <td className="py-3.5 px-4">
                      <span className="font-bold text-foreground">{sharePct}%</span>
                    </td>

                    <td className="py-3.5 px-4">
                      <span className="font-extrabold text-foreground">{o.orderCount || 0}</span>
                    </td>

                    <td className="py-3.5 px-4">
                      <span className="font-bold text-foreground">{formatINR(o.aovPaise || 0)}</span>
                    </td>

                    <td className="py-3.5 px-4">
                      <span className="text-muted-foreground font-semibold">{o.tableCount || 0} tables</span>
                    </td>

                    <td className="py-3.5 px-4 text-right">
                      <span className="font-bold text-foreground">{o.staffCount || 0} members</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
