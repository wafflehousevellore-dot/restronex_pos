"use client";

import React from "react";
import {
  TrendingUp,
  TrendingDown,
  Minus,
  DollarSign,
  Receipt,
  ShoppingCart,
  Percent,
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  CreditCard,
  Building2,
  Utensils,
} from "lucide-react";
import { EnterpriseReportingPayload } from "@/lib/enterprise-reporting";
import { formatINR } from "@/lib/money";

interface OverviewTabProps {
  data: EnterpriseReportingPayload;
}

export function OverviewTab({ data }: OverviewTabProps) {
  const ex = data.executiveSummary;
  const isUp = (ex.salesGrowthPct || 0) > 0;
  const isDown = (ex.salesGrowthPct || 0) < 0;

  return (
    <div className="space-y-6">
      {/* 1. Executive Headline Metrics Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
        {/* Gross Sales */}
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Gross Sales
          </div>
          <div className="mt-1.5 text-xl font-black text-foreground">
            ₹{Math.round(ex.grossSalesPaise / 100).toLocaleString()}
          </div>
          <div className="mt-1 flex items-center gap-1 text-[11px] font-bold">
            {ex.salesGrowthPct !== null ? (
              <>
                {isUp && <TrendingUp className="h-3.5 w-3.5 text-success" />}
                {isDown && <TrendingDown className="h-3.5 w-3.5 text-destructive" />}
                {!isUp && !isDown && <Minus className="h-3.5 w-3.5 text-muted-foreground" />}
                <span className={isUp ? "text-success" : isDown ? "text-destructive" : "text-muted-foreground"}>
                  {ex.salesGrowthPct > 0 ? `+${ex.salesGrowthPct}%` : `${ex.salesGrowthPct}%`}
                </span>
                <span className="text-muted-foreground font-normal text-[11px]">vs prev</span>
              </>
            ) : (
              <span className="text-muted-foreground text-[11px]">Baseline Period</span>
            )}
          </div>
        </div>

        {/* Net Sales */}
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Net Sales
          </div>
          <div className="mt-1.5 text-xl font-black text-success">
            ₹{Math.round(ex.netSalesPaise / 100).toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Before tax, after discounts and refunds
            {ex.totalRefundsPaise > 0 && ` (${formatINR(ex.totalRefundsPaise)} refunded, tax included)`}
          </p>
        </div>

        {/* Total Orders & AOV */}
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Total Orders
          </div>
          <div className="mt-1.5 text-xl font-black text-foreground">
            {ex.totalOrders.toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            AOV: <b>₹{Math.round(ex.avgOrderValuePaise / 100).toLocaleString()}</b>
          </p>
        </div>

        {/* Discounts & Vouchers */}
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Total Discounts
          </div>
          <div className="mt-1.5 text-xl font-black text-warning">
            ₹{Math.round(ex.totalDiscountsPaise / 100).toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {ex.grossSalesPaise > 0
              ? `${Math.round((ex.totalDiscountsPaise / ex.grossSalesPaise) * 100)}% of gross`
              : "0%"}
          </p>
        </div>

        {/* GST Tax Collected */}
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            GST Tax Collected
          </div>
          <div className="mt-1.5 text-xl font-black text-foreground">
            ₹{Math.round(ex.totalTaxPaise / 100).toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">CGST + SGST (as billed)</p>
        </div>

        {/* Operating Expenses */}
        <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Operating Expenses
          </div>
          <div className="mt-1.5 text-xl font-black text-violet">
            ₹{Math.round(ex.totalExpensesPaise / 100).toLocaleString()}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">From recorded expenses</p>
        </div>
      </div>

      {/* 2. Profitability Card with Data Completeness Indicator */}
      <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-border pb-3">
          <div>
            <h3 className="text-sm font-black text-foreground flex items-center gap-2">
              <DollarSign className="h-4 w-4 text-primary" />
              Restaurant Profitability & Cost Analysis
            </h3>
            <p className="text-xs text-muted-foreground">
              Net Sales minus Recipe Food Cost (COGS) minus Operating Expenses
            </p>
          </div>

          <div className="flex items-center gap-2">
            {ex.profitDataStatus === "COMPLETE" ? (
              <span className="rounded-full bg-success/10 border border-success/30 px-3 py-1 text-xs font-bold text-success flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                Recipe Data Complete ({ex.foodCostCoveragePct}%)
              </span>
            ) : ex.profitDataStatus === "ESTIMATED" ? (
              <span className="rounded-full bg-warning/10 border border-warning/30 px-3 py-1 text-xs font-bold text-warning flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 text-warning" />
                Estimated COGS ({ex.foodCostCoveragePct}% recipe coverage)
              </span>
            ) : (
              <span className="rounded-full bg-surface-secondary border border-border px-3 py-1 text-xs font-bold text-foreground flex items-center gap-1.5">
                <HelpCircle className="h-3.5 w-3.5 text-muted-foreground" />
                Recipe Costs Missing
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 pt-4">
          <div className="rounded-xl bg-surface-secondary p-3 border border-border">
            <span className="text-[11px] font-bold uppercase text-muted-foreground">Net Revenue</span>
            <div className="text-lg font-black text-foreground mt-1">
              ₹{Math.round(ex.netSalesPaise / 100).toLocaleString()}
            </div>
            <p className="text-[11px] text-muted-foreground">Sales after discounts and refunds</p>
          </div>

          <div className="rounded-xl bg-surface-secondary p-3 border border-border">
            <span className="text-[11px] font-bold uppercase text-muted-foreground">Cost of Goods (COGS)</span>
            <div className="text-lg font-black text-destructive mt-1">
              {ex.estimatedCogsPaise > 0
                ? `₹${Math.round(ex.estimatedCogsPaise / 100).toLocaleString()}`
                : "Not Configured"}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {ex.foodCostCoveragePct}% menu item coverage
            </p>
          </div>

          <div className="rounded-xl bg-success/7 p-3 border border-success/30">
            <span className="text-[11px] font-bold uppercase text-success">Gross Profit</span>
            <div className="text-lg font-black text-success mt-1">
              {ex.grossProfitPaise !== null
                ? `₹${Math.round(ex.grossProfitPaise / 100).toLocaleString()}`
                : "Unavailable"}
            </div>
            <p className="text-[11px] text-success">Net Sales - COGS</p>
          </div>

          <div className="rounded-xl bg-surface-elevated p-3 text-foreground">
            <span className="text-[11px] font-bold uppercase text-success">Net Operating Profit</span>
            <div className="text-lg font-black text-foreground mt-1">
              {ex.netProfitPaise !== null
                ? `₹${Math.round(ex.netProfitPaise / 100).toLocaleString()}`
                : "Unavailable"}
            </div>
            <p className="text-[11px] text-muted-foreground">Gross Profit - Expenses</p>
          </div>
        </div>
      </div>

      {/* 3. Daily Sales & Payment Breakdown Row */}
      <div className="grid md:grid-cols-3 gap-4">
        {/* Daily Sales Trend Table */}
        <div className="md:col-span-2 min-w-0 rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <h3 className="text-xs font-black uppercase tracking-wider text-foreground">
              Daily Sales Trend Breakdown
            </h3>
            <span className="text-[11px] text-muted-foreground font-bold">{data.dateRange.label}</span>
          </div>

          <div className="overflow-x-auto max-h-[320px] scrollbar-thin">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-secondary text-[11px] font-bold uppercase text-muted-foreground sticky top-0">
                <tr>
                  <th className="py-2 px-3">Date</th>
                  <th className="py-2 px-2 text-center">Orders</th>
                  <th className="py-2 px-2 text-right">Gross Sales</th>
                  <th className="py-2 px-2 text-right">Discounts</th>
                  <th className="py-2 px-2 text-right">Tax</th>
                  <th className="py-2 px-3 text-right">Net Sales</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-foreground">
                {data.salesAnalytics.salesByDay.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-xs text-muted-foreground">
                      No orders billed in this period.
                    </td>
                  </tr>
                ) : (
                  data.salesAnalytics.salesByDay.map((d) => (
                    <tr key={d.date} className="hover:bg-surface-elevated transition">
                      <td className="py-2.5 px-3 font-bold">
                        {d.label} <span className="text-[11px] text-muted-foreground font-normal">({d.date})</span>
                      </td>
                      <td className="py-2.5 px-2 text-center font-semibold">{d.orders}</td>
                      <td className="py-2.5 px-2 text-right font-black">
                        ₹{Math.round(d.grossPaise / 100).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-2 text-right text-warning">
                        {d.discountPaise > 0 ? `₹${Math.round(d.discountPaise / 100)}` : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-right text-foreground">
                        ₹{Math.round(d.taxPaise / 100)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-black text-success">
                        ₹{Math.round(d.netPaise / 100).toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Payment Collection Share */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <h3 className="text-xs font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
              <CreditCard className="h-4 w-4 text-primary" /> Tender Breakdown
            </h3>
          </div>

          <div className="space-y-3 pt-1">
            {data.salesAnalytics.byPaymentMethod.length === 0 && (
              <div className="py-4 text-center text-xs text-muted-foreground">
                No settled payments in this period.
              </div>
            )}
            {data.salesAnalytics.byPaymentMethod.map((pm) => (
              <div key={pm.method} className="space-y-1 text-xs">
                <div className="flex justify-between font-bold text-foreground">
                  <span>{pm.label}</span>
                  <span>{formatINR(pm.amountPaise)} ({pm.sharePct}%)</span>
                </div>
                <div className="h-2 rounded-full bg-surface-secondary border border-border overflow-hidden">
                  <div
                    className="h-full bg-primary rounded-full transition-all duration-300"
                    style={{ width: `${pm.sharePct}%` }}
                  />
                </div>
                <div className="text-[11px] text-muted-foreground">{pm.orders} {pm.orders === 1 ? "transaction" : "transactions"}</div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-border text-[11px] text-muted-foreground">
            Total Collections:{" "}
            <b>{formatINR(data.salesAnalytics.byPaymentMethod.reduce((sum, pm) => sum + pm.amountPaise, 0))}</b>
          </div>
        </div>
      </div>

      {/* 4. Top Products & Outlet Ranking Row */}
      <div className="grid md:grid-cols-2 gap-4">
        {/* Top 5 Products */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <h3 className="text-xs font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
              <Utensils className="h-4 w-4 text-warning" /> Top Revenue Products
            </h3>
          </div>

          <div className="divide-y divide-border">
            {data.productAnalytics.topProducts.slice(0, 5).map((p, idx) => (
              <div key={p.id} className="py-2.5 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/12 text-primary text-[11px] font-black shrink-0">
                    #{idx + 1}
                  </span>
                  <div>
                    <div className="font-bold text-foreground">{p.name}</div>
                    <div className="text-[11px] text-muted-foreground">{p.category} • {p.quantity} sold</div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-black text-foreground">
                    ₹{Math.round(p.revenuePaise / 100).toLocaleString()}
                  </div>
                  <div className="text-[11px] text-muted-foreground font-bold">{p.sharePct}% share</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Outlet Performance Ranking */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <h3 className="text-xs font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
              <Building2 className="h-4 w-4 text-primary" /> Outlet Performance Leaderboard
            </h3>
          </div>

          <div className="divide-y divide-border">
            {data.outletPerformance.outlets.slice(0, 5).map((o) => (
              <div key={o.id} className="py-2.5 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-surface-secondary text-foreground text-[11px] font-black shrink-0">
                    #{o.rank}
                  </span>
                  <div>
                    <div className="font-bold text-foreground">{o.name}</div>
                    <div className="text-[11px] text-muted-foreground">{o.city} • {o.orders} orders</div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-black text-foreground">
                    ₹{Math.round(o.grossSalesPaise / 100).toLocaleString()}
                  </div>
                  <div className="text-[11px] text-muted-foreground font-bold">{o.sharePct}% chain share</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
