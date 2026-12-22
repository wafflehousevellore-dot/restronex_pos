"use client";

import React from "react";
import {
  HeartHandshake,
  Users,
  Coins,
  TrendingUp,
  Award,
  ShieldCheck,
} from "lucide-react";
import { EnterpriseReportingPayload } from "@/lib/enterprise-reporting";

interface CustomerAnalyticsTabProps {
  data: EnterpriseReportingPayload;
}

export function CustomerAnalyticsTab({ data }: CustomerAnalyticsTabProps) {
  const ca = data.customerAnalytics;
  const ex = data.executiveSummary;

  return (
    <div className="space-y-6">
      {/* 1. Customer KPIs Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-info/30 bg-info/6 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-info uppercase">Customer Lifetime Value (CLV)</div>
          <div className="text-2xl font-black text-info mt-1">
            ₹{Math.round(ca.clvPaise / 100).toLocaleString()}
          </div>
          <p className="text-[11px] text-info mt-0.5">Average revenue per diner profile</p>
        </div>

        <div className="rounded-2xl border border-success/30 bg-success/6 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-success uppercase">Repeat Diner Rate</div>
          <div className="text-2xl font-black text-success mt-1">{ca.repeatRatePct}%</div>
          <p className="text-[11px] text-success mt-0.5">
            {ca.returningCustomers} multi-visit customers
          </p>
        </div>

        <div className="rounded-2xl border border-warning/30 bg-warning/6 p-4 shadow-xs">
          <div className="text-[11px] font-bold text-warning uppercase">Loyalty Points in Circulation</div>
          <div className="text-2xl font-black text-warning mt-1">
            {ca.loyaltyBalanceTotal.toLocaleString()} <span className="text-xs font-bold">pts</span>
          </div>
          <p className="text-[11px] text-warning mt-0.5">
            Worth ₹{ca.loyaltyBalanceTotal.toLocaleString()} in diner store credit
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs">
          <div className="text-[11px] font-bold text-muted-foreground uppercase">Registered Customer Base</div>
          <div className="text-2xl font-black text-foreground mt-1">{ca.totalCustomers}</div>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {ca.newCustomers} first-time diners
          </p>
        </div>
      </div>

      {/* 2. Points Earn vs Burn in Selected Period */}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-3">
          <h3 className="text-xs font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
            <Coins className="h-4 w-4 text-success" /> Points Issued in Period
          </h3>
          <div className="text-2xl font-black text-success">
            +{ca.pointsIssuedPeriod.toLocaleString()} pts
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Points automatically awarded on paid POS and online bills according to tenant earning rules.
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-5 shadow-xs space-y-3">
          <h3 className="text-xs font-black uppercase tracking-wider text-foreground flex items-center gap-1.5">
            <Award className="h-4 w-4 text-warning" /> Points Redeemed in Period
          </h3>
          <div className="text-2xl font-black text-warning">
            -{ca.pointsRedeemedPeriod.toLocaleString()} pts
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Redeemed by diners at POS cashier checkout for instant bill discounts.
          </p>
        </div>
      </div>

      {/* 3. Consent & Data Protection Notice */}
      <div className="rounded-2xl border border-border bg-surface-secondary p-4 text-xs text-muted-foreground space-y-1">
        <div className="font-extrabold text-foreground flex items-center gap-1.5">
          <ShieldCheck className="h-4 w-4 text-primary" /> Customer Data Privacy & Consent Guarantee
        </div>
        <p className="leading-relaxed">
          Customer analytics strictly respect diner privacy. Detailed phone numbers and email addresses are masked in aggregate reporting views to prevent unauthorized exposure.
        </p>
      </div>
    </div>
  );
}
