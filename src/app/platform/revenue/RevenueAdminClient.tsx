"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatINR } from "@/lib/money";
import { PlatformFinancialMetrics } from "@/lib/platform-revenue";
import {
  TrendingUp,
  CreditCard,
  Building2,
  RotateCcw,
  AlertTriangle,
  CheckCircle2,
  Info,
} from "lucide-react";
import Link from "next/link";

export default function RevenueAdminClient({
  initialMetrics,
}: {
  initialMetrics: PlatformFinancialMetrics;
}) {
  const [metrics] = useState<PlatformFinancialMetrics>(initialMetrics);

  // Documented Customer Lifetime Value (CLV): ARPU / Churn Rate
  const arpuPaise =
    metrics.activeSubscriptions > 0
      ? Math.round(metrics.mrrPaise / metrics.activeSubscriptions)
      : 0;

  const churnRateDecimal = Math.max(0.01, metrics.monthlyChurnRatePct / 100);
  const clvPaise = Math.round(arpuPaise / churnRateDecimal);

  return (
    <div className="space-y-6 text-foreground">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-foreground">Platform SaaS Revenue &amp; Financial Analytics</h1>
          <p className="text-sm text-muted-foreground">
            SaaS subscription recurring revenue, MRR/ARR trajectories, churn rates, and Customer Lifetime Value (CLV).
          </p>
        </div>
        <Link
          href="/platform/payments"
          className="rounded-xl bg-primary text-primary-foreground px-4 py-1.5 text-xs font-bold hover:bg-primary-hover shadow-xs transition"
        >
          View Payments Ledger →
        </Link>
      </div>

      {/* Primary Financial KPIs */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* MRR */}
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              <span>Monthly Recurring Revenue</span>
              <TrendingUp className="h-4 w-4 text-success" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-black text-foreground">{formatINR(metrics.mrrPaise)}</div>
            <p className="mt-2 text-xs text-muted-foreground">
              Contractual MRR from {metrics.activeSubscriptions} active recurring subscriptions.
            </p>
          </CardContent>
        </Card>

        {/* ARR */}
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              <span>Annual Run-Rate (ARR)</span>
              <TrendingUp className="h-4 w-4 text-success" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-black text-foreground">{formatINR(metrics.arrPaise)}</div>
            <p className="mt-2 text-xs text-muted-foreground">
              Run-rate projection (MRR × 12). Does not represent guaranteed future revenue.
            </p>
          </CardContent>
        </Card>

        {/* Total Historical SaaS Collections */}
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              <span>Total SaaS Revenue</span>
              <CreditCard className="h-4 w-4 text-primary" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-black text-foreground">
              {formatINR(metrics.totalSaaSSubscriptionRevenuePaise)}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Total cumulative payments captured via Razorpay checkout and renewals.
            </p>
          </CardContent>
        </Card>

        {/* Estimated CLV */}
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              <span>Customer Lifetime Value</span>
              <Info className="h-4 w-4 text-primary" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-black text-foreground">{formatINR(clvPaise)}</div>
            <p className="mt-2 text-xs text-muted-foreground">
              Calculated as ARPU ({formatINR(arpuPaise)}) ÷ Monthly Churn ({metrics.monthlyChurnRatePct}%).
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Plan Contribution Matrix */}
      <Card className="bg-surface border-border shadow-xs">
        <CardHeader className="pb-3 border-b border-border">
          <CardTitle className="text-sm font-black text-foreground flex items-center justify-between">
            <span>SaaS Revenue by Subscription Tier</span>
            <span className="text-xs font-normal text-muted-foreground">Based on current active subscriptions</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-4">
          <div className="grid md:grid-cols-3 gap-4">
            {Object.entries(metrics.planDistribution).map(([slug, plan]) => {
              const pct = metrics.mrrPaise > 0 ? ((plan.mrrPaise / metrics.mrrPaise) * 100).toFixed(1) : 0;
              return (
                <div key={slug} className="rounded-2xl border border-border bg-surface-secondary p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-foreground">{plan.name}</span>
                    <span className="rounded-full bg-primary/12 text-primary border border-border px-2 py-0.5 text-xs font-bold">
                      {plan.count} Subscribers
                    </span>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">Monthly Recurring Revenue</div>
                    <div className="text-xl font-black text-foreground">{formatINR(plan.mrrPaise)}</div>
                  </div>
                  <div className="w-full bg-surface-elevated rounded-full h-1.5 overflow-hidden">
                    <div className="bg-primary h-1.5 rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="text-[11px] text-muted-foreground">{pct}% of total platform MRR</div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Cohort & Gateway Health Grid */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* Growth & Retention */}
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground">
              30-Day Customer Growth
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 pt-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">New Restaurant Customers:</span>
              <strong className="text-primary font-bold text-sm">+{metrics.monthlyNewCustomers}</strong>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Churned Subscriptions:</span>
              <strong className="text-destructive font-bold text-sm">-{metrics.monthlyChurnCount}</strong>
            </div>
            <div className="flex items-center justify-between text-xs border-t border-border pt-2">
              <span className="text-muted-foreground">Net Monthly Subscriber Gain:</span>
              <strong className="font-black text-sm text-foreground">
                {metrics.monthlyNewCustomers - metrics.monthlyChurnCount}
              </strong>
            </div>
          </CardContent>
        </Card>

        {/* Payment Success vs Failures */}
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground">
              Gateway Reliability
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 pt-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Success Rate:</span>
              <strong className="text-primary font-bold text-sm">{metrics.paymentSuccessRatePct}%</strong>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Failure Rate:</span>
              <strong className="text-destructive font-bold text-sm">{metrics.paymentFailureRatePct}%</strong>
            </div>
            <div className="flex items-center justify-between text-xs border-t border-border pt-2">
              <span className="text-muted-foreground">Total Payment Attempts:</span>
              <strong className="font-black text-sm text-foreground">{metrics.totalPaymentAttempts}</strong>
            </div>
          </CardContent>
        </Card>

        {/* Contract Retention */}
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground">
              Contract Retention
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 pt-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Subscription Renewal Rate:</span>
              <strong className="text-primary font-bold text-sm">{metrics.renewalRatePct}%</strong>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Past-Due in Grace Period:</span>
              <strong className="text-warning font-bold text-sm">{metrics.pastDueSubscriptions}</strong>
            </div>
            <div className="flex items-center justify-between text-xs border-t border-border pt-2">
              <span className="text-muted-foreground">Total Refund Outflow:</span>
              <strong className="font-black text-sm text-warning">
                {formatINR(metrics.totalRefundAmountPaise)}
              </strong>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
