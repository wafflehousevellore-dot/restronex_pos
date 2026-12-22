"use client";

import React from "react";
import {
  TrendingUp,
  Clock,
  Utensils,
  CreditCard,
  Percent,
  AlertCircle,
} from "lucide-react";
import { EnterpriseReportingPayload } from "@/lib/enterprise-reporting";
import { formatINR } from "@/lib/money";

interface SalesAnalyticsTabProps {
  data: EnterpriseReportingPayload;
}

export function SalesAnalyticsTab({ data }: SalesAnalyticsTabProps) {
  const sa = data.salesAnalytics;
  const ex = data.executiveSummary;

  // Find peak hour
  const peakHourObj = [...sa.salesByHour].sort((a, b) => b.grossPaise - a.grossPaise)[0];

  return (
    <div className="space-y-6">
      {/* 1. Peak Hour & Hourly Sales Intelligence */}
      <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 border-b border-border pb-3">
          <div>
            <h3 className="text-sm font-black text-foreground flex items-center gap-2">
              <Clock className="h-4 w-4 text-primary" /> Hourly Sales & Peak Kitchen Velocity
            </h3>
            <p className="text-xs text-muted-foreground">
              24-hour distribution of order volumes and dining rush hours
            </p>
          </div>

          {peakHourObj && peakHourObj.grossPaise > 0 && (
            <div className="rounded-xl bg-warning/10 border border-warning/30 px-3 py-1.5 text-xs font-bold text-warning">
              Peak Rush: <b>{peakHourObj.label}</b> (₹{Math.round(peakHourObj.grossPaise / 100).toLocaleString()} • {peakHourObj.orders} orders)
            </div>
          )}
        </div>

        {/* 24-hour visual bar distribution */}
        <div className="grid grid-cols-12 gap-1.5 pt-2">
          {sa.salesByHour.map((h) => {
            const maxHour = Math.max(1, peakHourObj?.grossPaise || 1);
            const heightPct = Math.max(6, Math.round((h.grossPaise / maxHour) * 100));
            return (
              <div key={h.hour} className="flex flex-col items-center gap-1 group">
                <div className="w-full h-24 bg-surface-secondary rounded-lg border border-border p-0.5 flex items-end">
                  <div
                    className="w-full bg-primary rounded-md transition-all duration-300 group-hover:bg-primary-hover"
                    style={{ height: `${heightPct}%` }}
                    title={`${h.label}: ₹${Math.round(h.grossPaise / 100)} (${h.orders} orders)`}
                  />
                </div>
                <span className="text-[11px] font-bold text-muted-foreground">{h.hour}h</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. Channels & Payment Modes Grid */}
      <div className="grid md:grid-cols-2 gap-4">
        {/* Service Mode Breakdown */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <h3 className="text-xs font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
              <Utensils className="h-4 w-4 text-primary" /> Sales by Service Mode
            </h3>
          </div>

          <div className="space-y-3 pt-1">
            {sa.byOrderType.map((ot) => (
              <div key={ot.type} className="space-y-1 text-xs">
                <div className="flex justify-between font-bold text-foreground">
                  <span>{ot.label}</span>
                  <span>₹{Math.round(ot.grossPaise / 100).toLocaleString()} ({ot.sharePct}%)</span>
                </div>
                <div className="h-2 rounded-full bg-surface-secondary border border-border overflow-hidden">
                  <div
                    className="h-full bg-success rounded-full transition-all duration-300"
                    style={{ width: `${ot.sharePct}%` }}
                  />
                </div>
                <div className="text-[11px] text-muted-foreground">{ot.orders} orders</div>
              </div>
            ))}
          </div>
        </div>

        {/* Payment Modes */}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <h3 className="text-xs font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
              <CreditCard className="h-4 w-4 text-primary" /> Settlement Tender Breakdown
            </h3>
          </div>

          <div className="space-y-3 pt-1">
            {sa.byPaymentMethod.length === 0 && (
              <div className="py-4 text-center text-xs text-muted-foreground">
                No settled payments in this period.
              </div>
            )}
            {sa.byPaymentMethod.map((pm) => (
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
        </div>
      </div>

      {/* 3. Discounts & Deductions Analysis */}
      <div className="rounded-2xl border border-border bg-surface shadow-xs overflow-hidden">
        <div className="border-b border-border px-6 py-4 bg-surface-secondary flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Percent className="h-4 w-4 text-warning" />
            <h3 className="text-sm font-black text-foreground">
              Discounts, Vouchers & Overrides Audit Log ({sa.discountsBreakdown.length})
            </h3>
          </div>
          <span className="text-xs font-bold text-warning">
            Total Given: ₹{Math.round(ex.totalDiscountsPaise / 100).toLocaleString()}
          </span>
        </div>

        <div className="overflow-x-auto max-h-[300px] scrollbar-thin">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-secondary text-[11px] font-bold uppercase text-muted-foreground sticky top-0">
              <tr>
                <th className="py-2.5 px-4">Order #</th>
                <th className="py-2.5 px-3">Date & Time</th>
                <th className="py-2.5 px-3">Service Mode</th>
                <th className="py-2.5 px-3 text-right">Discount Applied</th>
                <th className="py-2.5 px-4 text-right">Final Billed Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-foreground">
              {sa.discountsBreakdown.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-xs text-muted-foreground">
                    No discounts or promo codes applied to orders in this period.
                  </td>
                </tr>
              ) : (
                sa.discountsBreakdown.map((d, i) => (
                  <tr key={i} className="hover:bg-surface-elevated transition">
                    <td className="py-2.5 px-4 font-mono font-bold">{d.orderNumber}</td>
                    <td className="py-2.5 px-3 text-[11px] text-muted-foreground">
                      {new Date(d.date).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="rounded-full bg-surface-secondary px-2 py-0.5 text-[11px] font-bold text-foreground">
                        {d.serviceMode}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-black text-warning">
                      -₹{Math.round(d.discountPaise / 100).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 text-right font-black">
                      ₹{Math.round(d.totalPaise / 100).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
