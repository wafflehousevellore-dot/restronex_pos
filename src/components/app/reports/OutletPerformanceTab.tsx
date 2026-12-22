"use client";

import React from "react";
import {
  Building2,
  Crown,
  TrendingUp,
  MapPin,
  Layers,
} from "lucide-react";
import { EnterpriseReportingPayload } from "@/lib/enterprise-reporting";

interface OutletPerformanceTabProps {
  data: EnterpriseReportingPayload;
}

export function OutletPerformanceTab({ data }: OutletPerformanceTabProps) {
  const op = data.outletPerformance;
  const ex = data.executiveSummary;

  return (
    <div className="space-y-6">
      {/* 1. Chain Consolidated Overview */}
      <div className="rounded-2xl border border-primary/30 bg-primary/12 p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-black uppercase tracking-wider text-primary">
            Head Office Multi-Outlet Consolidated Performance
          </span>
          <h2 className="text-xl font-black text-foreground mt-1">
            ₹{Math.round(ex.grossSalesPaise / 100).toLocaleString()}{" "}
            <span className="text-xs text-muted-foreground font-normal">Consolidated Chain Revenue</span>
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Across {op.outlets.length} authorized branch locations • {ex.totalOrders} total orders
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-surface p-3 border border-border text-center shadow-2xs">
            <div className="text-[11px] font-bold uppercase text-muted-foreground">Chain AOV</div>
            <div className="text-base font-black text-foreground mt-0.5">
              ₹{Math.round(ex.avgOrderValuePaise / 100).toLocaleString()}
            </div>
          </div>
        </div>
      </div>

      {/* 2. Outlet Performance Matrix Table */}
      <div className="rounded-2xl border border-border bg-surface shadow-xs overflow-hidden">
        <div className="border-b border-border px-6 py-4 bg-surface-secondary flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-black text-foreground">
              Branch & Franchise Revenue Leaderboard ({op.outlets.length})
            </h3>
          </div>
          <span className="text-[11px] font-bold text-muted-foreground">
            Ranked by gross revenue contribution
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-secondary border-b border-border text-[11px] font-bold uppercase text-muted-foreground">
              <tr>
                <th className="py-2.5 px-4">Rank & Outlet Name</th>
                <th className="py-2.5 px-3">City</th>
                <th className="py-2.5 px-3 text-center">Orders Count</th>
                <th className="py-2.5 px-3 text-right">Gross Revenue</th>
                <th className="py-2.5 px-3 text-right">AOV</th>
                <th className="py-2.5 px-3 text-right">Discounts</th>
                <th className="py-2.5 px-3 text-right">Tax</th>
                <th className="py-2.5 px-4 text-right">Chain Share</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground">
              {op.outlets.map((o) => (
                <tr key={o.id} className="hover:bg-surface-elevated transition">
                  <td className="py-3 px-4 font-bold flex items-center gap-2.5">
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-black ${
                        o.rank === 1
                          ? "bg-warning text-warning-foreground"
                          : o.rank === 2
                          ? "bg-surface-elevated text-foreground"
                          : "bg-surface-secondary text-muted-foreground"
                      }`}
                    >
                      #{o.rank}
                    </span>
                    <span>{o.name}</span>
                  </td>
                  <td className="py-3 px-3 text-[11px] text-muted-foreground font-medium">{o.city}</td>
                  <td className="py-3 px-3 text-center font-bold">{o.orders}</td>
                  <td className="py-3 px-3 text-right font-black">
                    ₹{Math.round(o.grossSalesPaise / 100).toLocaleString()}
                  </td>
                  <td className="py-3 px-3 text-right font-semibold text-foreground">
                    ₹{Math.round(o.aovPaise / 100).toLocaleString()}
                  </td>
                  <td className="py-3 px-3 text-right text-warning">
                    {o.discountPaise > 0 ? `₹${Math.round(o.discountPaise / 100)}` : "—"}
                  </td>
                  <td className="py-3 px-3 text-right text-foreground">
                    ₹{Math.round(o.taxPaise / 100)}
                  </td>
                  <td className="py-3 px-4 text-right font-black text-success">
                    {o.sharePct}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
