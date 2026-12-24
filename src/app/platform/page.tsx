export const dynamic = "force-dynamic";
import { normalizeTimeZone } from "@/lib/timezone";
import { platformQuery } from "@/lib/platform-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatINR } from "@/lib/money";
import {
  Building2,
  CreditCard,
  Store,
  Activity,
  CheckCircle2,
  ShieldCheck,
  TrendingUp,
  AlertTriangle,
  RefreshCw,
  Users,
  FileText,
  RotateCcw,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { calculatePlatformFinancialMetrics } from "@/lib/platform-revenue";

export default async function PlatformOverview() {
  const [metrics, recentTenants, recentPayments] = await platformQuery("platform.dashboard.view", (tx) =>
    Promise.all([
      calculatePlatformFinancialMetrics({ tx }),
      tx.tenant.findMany({
        take: 6,
        orderBy: { createdAt: "desc" },
        include: {
          subscriptions: {
            include: { plan: true },
            orderBy: { createdAt: "desc" },
            take: 1,
          },
          outlets: true,
        },
      }),
      tx.subscriptionPayment.findMany({
        take: 6,
        orderBy: { createdAt: "desc" },
        include: {
          subscription: {
            include: {
              tenant: { select: { id: true, name: true, slug: true } },
              plan: { select: { name: true, slug: true } },
            },
          },
        },
      }),
    ])
  );

  return (
    <div className="space-y-8 text-foreground">
      {/* Header */}
      <div>
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-primary/12 text-primary border border-border mb-2">
          <ShieldCheck className="h-3.5 w-3.5 text-primary" />
          <span>RestroNex SaaS Operations &amp; Tenancy Control Center</span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-foreground">Platform Executive Intelligence</h1>
            <p className="text-sm text-muted-foreground">
              Consolidated real-time SaaS subscription metrics derived directly from verified database records.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <Link
              href="/platform/revenue"
              className="rounded-xl bg-primary text-primary-foreground px-4 py-1.5 font-bold hover:bg-primary-hover shadow-xs transition"
            >
              Revenue Analytics →
            </Link>
            <Link
              href="/platform/subscriptions"
              className="rounded-xl border border-border bg-surface-elevated px-4 py-1.5 font-semibold text-foreground hover:bg-surface-hover"
            >
              Subscriptions
            </Link>
            <Link
              href="/platform/tenants"
              className="rounded-xl border border-border bg-surface-elevated px-4 py-1.5 font-semibold text-foreground hover:bg-surface-hover"
            >
              Organizations
            </Link>
            <Link
              href="/platform/audit-logs"
              className="rounded-xl border border-border bg-surface-elevated px-4 py-1.5 font-semibold text-foreground hover:bg-surface-hover"
            >
              Security Audit
            </Link>
          </div>
        </div>
      </div>

      {/* Primary KPI Grid: Section 6 Requirements */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total & Active Businesses */}
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              <span>Registered Businesses</span>
              <Building2 className="h-4 w-4 text-primary" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-black text-foreground">{metrics.totalRegisteredBusinesses}</div>
            <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <span className="font-semibold text-success">{metrics.activeBusinesses} Active</span>
              <span>•</span>
              <span className="text-warning">{metrics.suspendedBusinesses} Suspended</span>
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Total onboarded tenant organizations in platform database.
            </p>
          </CardContent>
        </Card>

        {/* Active Subscriptions & Distribution */}
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              <span>Active Subscriptions</span>
              <CheckCircle2 className="h-4 w-4 text-success" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-black text-primary">{metrics.activeSubscriptions}</div>
            <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <span>{metrics.pastDueSubscriptions} Past-Due</span>
              <span>•</span>
              <span className="text-destructive">{metrics.expiredSubscriptions} Expired</span>
              <span>•</span>
              <span>{metrics.cancelledSubscriptions} Cancelled</span>
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Paid active restaurant contracts granting full terminal access.
            </p>
          </CardContent>
        </Card>

        {/* Monthly Recurring Revenue (MRR) */}
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              <span>Monthly Recurring Revenue</span>
              <TrendingUp className="h-4 w-4 text-success" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-black text-foreground">{formatINR(metrics.mrrPaise)}</div>
            <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <span>ARR Run-Rate:</span>
              <span className="font-bold text-foreground">{formatINR(metrics.arrPaise)}</span>
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Strict MRR from active recurring contracts (Annual plan normalized to 1/12th).
            </p>
          </CardContent>
        </Card>

        {/* Active Outlets */}
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              <span>Active Outlets</span>
              <Store className="h-4 w-4 text-primary" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-black text-foreground">{metrics.activeOutlets}</div>
            <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <span>Total Registered:</span>
              <span className="font-semibold text-foreground">{metrics.totalOutlets}</span>
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Live restaurant branches across all active organizations.
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Secondary Operational Metrics Grid */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Payment Success Rate */}
        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Payment Success</span>
              <CreditCard className="h-4 w-4 text-primary" />
            </div>
            <div className="mt-2 text-2xl font-black text-foreground">{metrics.paymentSuccessRatePct}%</div>
            <p className="mt-1 text-xs text-muted-foreground">
              {metrics.successfulPaymentsCount} successful / {metrics.totalPaymentAttempts} total attempts
            </p>
          </CardContent>
        </Card>

        {/* Payment Failure Rate */}
        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Payment Failure</span>
              <AlertTriangle className="h-4 w-4 text-destructive" />
            </div>
            <div className="mt-2 text-2xl font-black text-destructive">{metrics.paymentFailureRatePct}%</div>
            <p className="mt-1 text-xs text-muted-foreground">
              {metrics.failedPaymentsCount} payment failures logged via webhooks
            </p>
          </CardContent>
        </Card>

        {/* Monthly Churn Rate */}
        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Monthly Churn</span>
              <RotateCcw className="h-4 w-4 text-muted-foreground" />
            </div>
            <div className="mt-2 text-2xl font-black text-foreground">{metrics.monthlyChurnRatePct}%</div>
            <p className="mt-1 text-xs text-muted-foreground">
              {metrics.monthlyChurnCount} cancellations / expirations in last 30d
            </p>
          </CardContent>
        </Card>

        {/* Total SaaS Revenue & Refunds */}
        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Total SaaS Collections</span>
              <Activity className="h-4 w-4 text-primary" />
            </div>
            <div className="mt-2 text-2xl font-black text-foreground">
              {formatINR(metrics.totalSaaSSubscriptionRevenuePaise)}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Refunds: {formatINR(metrics.totalRefundAmountPaise)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Plan Distribution Breakdown */}
      <Card className="bg-surface border-border shadow-xs">
        <CardHeader className="pb-3 border-b border-border">
          <CardTitle className="text-sm font-black text-foreground flex items-center justify-between">
            <span>Subscription Plan Distribution &amp; MRR Contribution</span>
            <span className="text-xs font-normal text-muted-foreground">Active paid subscriptions only</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-4">
          <div className="grid md:grid-cols-3 gap-4">
            {Object.entries(metrics.planDistribution).map(([slug, p]) => (
              <div key={slug} className="rounded-xl border border-border bg-surface-secondary p-4">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-foreground">{p.name}</span>
                  <span className="rounded-full bg-success/12 text-success border border-border px-2.5 py-0.5 text-xs font-bold">
                    {p.count} Active
                  </span>
                </div>
                <div className="mt-3">
                  <div className="text-xs text-muted-foreground">Monthly Revenue Contribution</div>
                  <div className="text-lg font-black text-foreground">{formatINR(p.mrrPaise)}</div>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Recent Organizations & Payments Split */}
      <div className="grid lg:grid-cols-2 gap-6">
        {/* Recent Organizations */}
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader className="pb-3 border-b border-border flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-black text-foreground flex items-center gap-2">
              <Building2 className="h-4 w-4 text-primary" />
              <span>Recently Registered Organizations</span>
            </CardTitle>
            <Link href="/platform/tenants" className="text-xs font-bold text-primary hover:underline">
              View All ({metrics.totalRegisteredBusinesses}) →
            </Link>
          </CardHeader>
          <CardContent className="pt-4">
            {recentTenants.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">No organizations registered yet.</p>
            ) : (
              <div className="divide-y divide-border text-xs">
                {recentTenants.map((t) => {
                  const sub = t.subscriptions[0];
                  return (
                    <div key={t.id} className="py-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-bold text-foreground">{t.name}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {t.email} • {t.outlets.length} outlet(s)
                        </div>
                      </div>
                      <div className="text-right">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                            sub?.status === "ACTIVE"
                              ? "bg-success/12 text-success"
                              : "bg-surface-secondary text-muted-foreground border border-border"
                          }`}
                        >
                          {sub?.plan?.name || "No Plan"} • {sub?.status || "PENDING"}
                        </span>
                        <div className="text-[11px] text-muted-foreground mt-1">
                          {new Date(t.createdAt).toLocaleDateString("en-IN", { timeZone: normalizeTimeZone() })}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Recent SaaS Payments */}
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader className="pb-3 border-b border-border flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-black text-foreground flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-primary" />
              <span>Recent SaaS Subscription Payments</span>
            </CardTitle>
            <Link href="/platform/payments" className="text-xs font-bold text-primary hover:underline">
              Payments Ledger →
            </Link>
          </CardHeader>
          <CardContent className="pt-4">
            {recentPayments.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">No subscription payments logged yet.</p>
            ) : (
              <div className="divide-y divide-border text-xs">
                {recentPayments.map((p) => (
                  <div key={p.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-bold text-foreground">
                        {p.subscription.tenant.name}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {p.subscription.plan.name} • Ref: {p.providerPaymentId?.slice(0, 16) || p.id.slice(0, 12)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-black text-foreground">{formatINR(p.amountPaise)}</div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          p.status === "COMPLETED"
                            ? "bg-success/12 text-success"
                            : p.status === "REFUNDED"
                            ? "bg-warning/15 text-warning"
                            : "bg-destructive/15 text-destructive"
                        }`}
                      >
                        {p.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
