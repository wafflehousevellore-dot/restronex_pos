"use client";

import React from "react";
import {
  TrendingUp,
  Users,
  Award,
  Crown,
  Flame,
  Clock,
  MapPin,
  ArrowUpRight,
  PieChart,
} from "lucide-react";

interface CustomerAnalyticsViewProps {
  customers: any[];
  metrics: {
    totalCustomers: number;
    totalRevenuePaise: number;
    averageOrderValuePaise: number;
    repeatCustomerRate: number;
    repeatCustomersCount: number;
  };
}

export function CustomerAnalyticsView({ customers, metrics }: CustomerAnalyticsViewProps) {
  const totalCust = metrics.totalCustomers || 1;
  const avgCLV = Math.round(metrics.totalRevenuePaise / totalCust / 100);

  // Segment distribution
  const segments = {
    VIP: customers.filter((c) => c.segment === "VIP").length,
    REGULAR: customers.filter((c) => c.segment === "REGULAR").length,
    NEW: customers.filter((c) => c.segment === "NEW").length,
    AT_RISK: customers.filter((c) => c.segment === "AT_RISK").length,
    CHURNED: customers.filter((c) => c.segment === "CHURNED").length,
  };

  // Top spenders leaderboard (top 10)
  const topSpenders = [...customers]
    .sort((a, b) => (b.totalSpentPaise || 0) - (a.totalSpentPaise || 0))
    .slice(0, 10);

  // Top frequent diners (top 10)
  const mostFrequent = [...customers]
    .sort((a, b) => (b.visitCount || 0) - (a.visitCount || 0))
    .slice(0, 10);

  return (
    <div className="space-y-6">
      {/* Top Analytics Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-info/30 bg-info/6 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-info uppercase">Customer Lifetime Value (CLV)</div>
          <div className="text-2xl font-black text-info mt-1">₹{avgCLV.toLocaleString()}</div>
          <p className="text-[11px] text-info mt-0.5">Average spend per unique diner</p>
        </div>

        <div className="rounded-2xl border border-success/30 bg-success/6 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-success uppercase">Repeat Diner Rate</div>
          <div className="text-2xl font-black text-success mt-1">{metrics.repeatCustomerRate}%</div>
          <p className="text-[11px] text-success mt-0.5">
            {metrics.repeatCustomersCount} multi-visit customers
          </p>
        </div>

        <div className="rounded-2xl border border-warning/30 bg-warning/6 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-warning uppercase">At-Risk & Churned</div>
          <div className="text-2xl font-black text-warning mt-1">
            {Math.round(((segments.AT_RISK + segments.CHURNED) / totalCust) * 100)}%
          </div>
          <p className="text-[11px] text-warning mt-0.5">
            {segments.AT_RISK} at risk • {segments.CHURNED} churned
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
          <div className="text-[11px] font-bold text-muted-foreground uppercase">Average Order Value</div>
          <div className="text-2xl font-black text-foreground mt-1">
            ₹{Math.round(metrics.averageOrderValuePaise / 100).toLocaleString()}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">Across all billed orders</p>
        </div>
      </div>

      {/* Customer Segmentation Cohort Breakdown */}
      <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-4">
        <h3 className="text-sm font-black text-foreground flex items-center gap-2">
          <PieChart className="h-4 w-4 text-primary" /> Diner Lifecycle Segmentation Cohorts
        </h3>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="p-3 rounded-xl bg-violet/10 border border-violet/30 text-center">
            <div className="text-[11px] font-black uppercase text-violet">VIP Diners</div>
            <div className="text-xl font-black text-violet mt-1">{segments.VIP}</div>
            <div className="text-[11px] text-violet">
              {Math.round((segments.VIP / totalCust) * 100)}% of total
            </div>
          </div>

          <div className="p-3 rounded-xl bg-success/10 border border-success/30 text-center">
            <div className="text-[11px] font-black uppercase text-success">Regulars</div>
            <div className="text-xl font-black text-success mt-1">{segments.REGULAR}</div>
            <div className="text-[11px] text-success">
              {Math.round((segments.REGULAR / totalCust) * 100)}% of total
            </div>
          </div>

          <div className="p-3 rounded-xl bg-info/10 border border-info/30 text-center">
            <div className="text-[11px] font-black uppercase text-info">New Diners</div>
            <div className="text-xl font-black text-info mt-1">{segments.NEW}</div>
            <div className="text-[11px] text-info">
              {Math.round((segments.NEW / totalCust) * 100)}% of total
            </div>
          </div>

          <div className="p-3 rounded-xl bg-warning/10 border border-warning/30 text-center">
            <div className="text-[11px] font-black uppercase text-warning">At Risk (&gt;45d)</div>
            <div className="text-xl font-black text-warning mt-1">{segments.AT_RISK}</div>
            <div className="text-[11px] text-warning">
              {Math.round((segments.AT_RISK / totalCust) * 100)}% of total
            </div>
          </div>

          <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/30 text-center">
            <div className="text-[11px] font-black uppercase text-destructive">Churned (&gt;90d)</div>
            <div className="text-xl font-black text-destructive mt-1">{segments.CHURNED}</div>
            <div className="text-[11px] text-destructive">
              {Math.round((segments.CHURNED / totalCust) * 100)}% of total
            </div>
          </div>
        </div>
      </div>

      {/* Leaderboards Grid */}
      <div className="grid md:grid-cols-2 gap-4">
        {/* Top Spenders */}
        <div className="rounded-2xl border border-border bg-surface shadow-xs overflow-hidden">
          <div className="border-b border-border px-5 py-3.5 bg-surface-secondary flex items-center justify-between">
            <h4 className="text-xs font-black text-foreground flex items-center gap-2">
              <Crown className="h-4 w-4 text-warning" /> Top Spending Diners
            </h4>
            <span className="text-[11px] text-muted-foreground font-bold">Lifetime Revenue</span>
          </div>

          <div className="divide-y divide-border">
            {topSpenders.slice(0, 7).map((c, idx) => (
              <div key={c.id} className="p-3 px-5 flex items-center justify-between text-xs hover:bg-surface-elevated transition">
                <div className="flex items-center gap-3">
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-black ${
                      idx === 0
                        ? "bg-warning text-warning-foreground font-black"
                        : idx === 1
                        ? "bg-surface-elevated text-foreground"
                        : idx === 2
                        ? "bg-warning/30 text-warning"
                        : "bg-surface-secondary text-muted-foreground"
                    }`}
                  >
                    #{idx + 1}
                  </span>
                  <div>
                    <div className="font-bold text-foreground">{c.name}</div>
                    <div className="text-[11px] text-muted-foreground">{c.phone} • {c.visitCount} visits</div>
                  </div>
                </div>

                <div className="text-right">
                  <div className="font-black text-foreground">
                    ₹{Math.round((c.totalSpentPaise || 0) / 100).toLocaleString()}
                  </div>
                  <div className="text-[11px] text-warning font-bold">
                    {c.loyaltyPoints} pts
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Most Frequent Visitors */}
        <div className="rounded-2xl border border-border bg-surface shadow-xs overflow-hidden">
          <div className="border-b border-border px-5 py-3.5 bg-surface-secondary flex items-center justify-between">
            <h4 className="text-xs font-black text-foreground flex items-center gap-2">
              <Flame className="h-4 w-4 text-success" /> Most Frequent Diners
            </h4>
            <span className="text-[11px] text-muted-foreground font-bold">Total Visits</span>
          </div>

          <div className="divide-y divide-border">
            {mostFrequent.slice(0, 7).map((c, idx) => (
              <div key={c.id} className="p-3 px-5 flex items-center justify-between text-xs hover:bg-surface-elevated transition">
                <div className="flex items-center gap-3">
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-black ${
                      idx === 0
                        ? "bg-success text-success"
                        : idx === 1
                        ? "bg-success/40 text-success"
                        : "bg-surface-secondary text-muted-foreground"
                    }`}
                  >
                    #{idx + 1}
                  </span>
                  <div>
                    <div className="font-bold text-foreground">{c.name}</div>
                    <div className="text-[11px] text-muted-foreground">{c.phone} • {c.tier?.name}</div>
                  </div>
                </div>

                <div className="text-right">
                  <div className="font-black text-success">{c.visitCount} visits</div>
                  <div className="text-[11px] text-muted-foreground">
                    ₹{Math.round((c.totalSpentPaise || 0) / 100).toLocaleString()} total
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
