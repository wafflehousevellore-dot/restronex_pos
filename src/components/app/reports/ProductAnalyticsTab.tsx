"use client";

import React, { useState } from "react";
import {
  UtensilsCrossed,
  Sparkles,
  PieChart,
  Layers,
  Search,
  AlertCircle,
  ShieldCheck,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { EnterpriseReportingPayload } from "@/lib/enterprise-reporting";

interface ProductAnalyticsTabProps {
  data: EnterpriseReportingPayload;
}

export function ProductAnalyticsTab({ data }: ProductAnalyticsTabProps) {
  const pa = data.productAnalytics;
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("ALL");

  const filteredProducts = pa.topProducts.filter((p) => {
    const matchSearch = p.name.toLowerCase().includes(searchTerm.toLowerCase());
    const matchCat = selectedCategory === "ALL" || p.category === selectedCategory;
    return matchSearch && matchCat;
  });

  return (
    <div className="space-y-6">
      {/* 1. Category Revenue Share Breakdown */}
      <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between border-b border-border pb-2.5">
          <h3 className="text-xs font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
            <PieChart className="h-4 w-4 text-primary" /> Menu Category Contribution
          </h3>
          <span className="text-[11px] text-muted-foreground font-bold">
            {pa.categories.length} Active Categories
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5 pt-1">
          {pa.categories.map((c) => (
            <div key={c.name} className="p-3 rounded-xl bg-surface-secondary border border-border space-y-1">
              <div className="text-[11px] font-bold uppercase text-muted-foreground truncate">{c.name}</div>
              <div className="text-sm font-black text-foreground">
                ₹{Math.round(c.revenuePaise / 100).toLocaleString()}
              </div>
              <div className="text-[11px] font-bold text-primary">
                {c.sharePct}% share • {c.quantity} sold
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 2. Top-Selling Products Intelligence Leaderboard */}
      <div className="rounded-2xl border border-border bg-surface shadow-xs overflow-hidden">
        <div className="border-b border-border px-6 py-4 bg-surface-secondary flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-foreground flex items-center gap-2">
              <UtensilsCrossed className="h-4 w-4 text-primary" />
              Product Revenue & Gross Margin Leaderboard ({filteredProducts.length})
            </h3>
            <p className="text-xs text-muted-foreground">
              Aggregated from immutable historical order item snapshots
            </p>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter products..."
              className="h-8 text-xs bg-surface border-border rounded-xl w-44"
            />
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="h-8 text-xs bg-surface-secondary border border-border rounded-xl px-2.5 font-bold text-foreground focus:outline-hidden"
            >
              <option value="ALL">All Categories</option>
              {pa.categories.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-secondary border-b border-border text-[11px] font-bold uppercase text-muted-foreground">
              <tr>
                <th className="py-2.5 px-4">Rank & Item Name</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3 text-center">Units Sold</th>
                <th className="py-2.5 px-3 text-right">Gross Revenue</th>
                <th className="py-2.5 px-3 text-right">Revenue Share</th>
                <th className="py-2.5 px-3 text-right">Est. Unit Food Cost</th>
                <th className="py-2.5 px-4 text-right">Gross Margin %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground">
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-xs text-muted-foreground">
                    No items match the search query.
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p, idx) => (
                  <tr key={p.id} className="hover:bg-surface-elevated transition">
                    <td className="py-3 px-4 font-bold flex items-center gap-2.5">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-surface-secondary text-[11px] font-black text-foreground shrink-0">
                        #{idx + 1}
                      </span>
                      <span>{p.name}</span>
                    </td>
                    <td className="py-3 px-3 text-[11px] text-muted-foreground font-medium">{p.category}</td>
                    <td className="py-3 px-3 text-center font-bold">{p.quantity}</td>
                    <td className="py-3 px-3 text-right font-black">
                      ₹{Math.round(p.revenuePaise / 100).toLocaleString()}
                    </td>
                    <td className="py-3 px-3 text-right font-bold text-primary">
                      {p.sharePct}%
                    </td>
                    <td className="py-3 px-3 text-right text-muted-foreground">
                      {p.estimatedCogsPaise > 0
                        ? `₹${Math.round(p.estimatedCogsPaise / p.quantity / 100)}`
                        : "—"}
                    </td>
                    <td className="py-3 px-4 text-right font-black">
                      {p.grossMarginPct !== null ? (
                        <span className={p.grossMarginPct >= 65 ? "text-success" : "text-warning"}>
                          {p.grossMarginPct}%
                        </span>
                      ) : (
                        <span className="text-[11px] text-muted-foreground font-normal italic">
                          No BOM Recipe
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. Least Selling Products & Modifier Addon Revenue */}
      <div className="grid md:grid-cols-2 gap-4">
        {/* Least-Selling Products */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <h3 className="text-xs font-black uppercase tracking-wider text-foreground">
              Least-Selling Menu Items (Low Velocity)
            </h3>
            <span className="text-[11px] text-muted-foreground font-bold">Candidates for Review</span>
          </div>

          <div className="divide-y divide-border">
            {pa.leastSellingProducts.slice(0, 5).map((p) => (
              <div key={p.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <div className="font-bold text-foreground">{p.name}</div>
                  <div className="text-[11px] text-muted-foreground">{p.category}</div>
                </div>
                <div className="text-right">
                  <div className="font-bold text-warning">{p.quantity} sold</div>
                  <div className="text-[11px] text-muted-foreground">
                    ₹{Math.round(p.revenuePaise / 100).toLocaleString()}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Addons & Customization Revenue */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <h3 className="text-xs font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
              <Layers className="h-4 w-4 text-primary" /> Modifiers & Add-on Revenue
            </h3>
            <span className="text-xs font-black text-primary">
              Total: ₹{Math.round(pa.addonRevenuePaise / 100).toLocaleString()}
            </span>
          </div>

          <div className="divide-y divide-border max-h-[220px] overflow-y-auto scrollbar-thin">
            {pa.addonItems.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                No modifiers sold in this period.
              </div>
            ) : (
              pa.addonItems.map((a, i) => (
                <div key={i} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-bold text-foreground">{a.optionName}</div>
                    <div className="text-[11px] text-muted-foreground">{a.groupName} • {a.quantity} added</div>
                  </div>
                  <div className="font-black text-foreground">
                    ₹{Math.round(a.revenuePaise / 100).toLocaleString()}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
