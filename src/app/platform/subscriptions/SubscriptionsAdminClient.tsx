"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatINR } from "@/lib/money";
import {
  Building2,
  RefreshCw,
  Search,
  CheckCircle2,
  AlertCircle,
  Clock,
  Activity,
} from "lucide-react";

export default function SubscriptionsAdminClient() {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<"SUBSCRIPTIONS" | "PAYMENTS" | "WEBHOOKS">("SUBSCRIPTIONS");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [runningReminders, setRunningReminders] = useState(false);
  const [reminderStatus, setReminderStatus] = useState<string | null>(null);
  const [updatingSubId, setUpdatingSubId] = useState<string | null>(null);

  async function updateSubscription(subscriptionId: string, payload: Record<string, unknown>) {
    setUpdatingSubId(subscriptionId);
    setReminderStatus(null);
    try {
      const res = await fetch("/api/platform/subscriptions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscriptionId, ...payload }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Update failed");
      setReminderStatus("✓ Subscription updated & audit logged.");
      await loadData();
    } catch (e: any) {
      setReminderStatus(`Failed: ${e.message}`);
    } finally {
      setUpdatingSubId(null);
    }
  }

  async function handleRunReminders() {
    setRunningReminders(true);
    setReminderStatus(null);
    try {
      const res = await fetch("/api/subscription/reminders", { method: "POST" });
      const json = await res.json();
      if (res.ok) {
        const sentCount = json.result?.remindersSent?.length ?? 0;
        const statusCount = json.result?.statusUpdates?.length ?? 0;
        setReminderStatus(`Completed: ${sentCount} reminders dispatched, ${statusCount} status updates applied.`);
        loadData();
      } else {
        setReminderStatus(`Failed: ${json.error || "Unable to dispatch reminders"}`);
      }
    } catch {
      setReminderStatus("Network error triggering reminders");
    } finally {
      setRunningReminders(false);
    }
  }

  async function loadData() {
    setLoading(true);
    try {
      const res = await fetch("/api/platform/subscriptions");
      if (res.ok) {
        const j = await res.json();
        setData(j);
      }
    } catch (err) {
      console.error("Failed to load platform subscription data:", err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  const metrics = data?.metrics || {
    totalSubscribedRestaurants: 0,
    activeSubscriptions: 0,
    trialingSubscriptions: 0,
    pendingSubscriptions: 0,
    cancelledSubscriptions: 0,
    mrrPaise: 0,
    planDistribution: {},
  };

  const filteredSubs = (data?.subscriptions || []).filter((s: any) => {
    const matchesSearch =
      !search ||
      s.tenant?.name?.toLowerCase().includes(search.toLowerCase()) ||
      s.tenant?.email?.toLowerCase().includes(search.toLowerCase()) ||
      s.plan?.name?.toLowerCase().includes(search.toLowerCase());

    const matchesStatus = statusFilter === "ALL" || s.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  return (
    <div className="space-y-6 text-foreground">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">SaaS Subscriptions & MRR</h1>
          <p className="text-sm text-muted-foreground">
            Platform-wide tenant subscription entitlements, recurring revenue metrics, and webhook audit log.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {reminderStatus && (
            <span className="text-xs font-medium text-primary bg-primary/12 px-3 py-1.5 rounded-lg border border-primary/30">
              {reminderStatus}
            </span>
          )}
          <Button
            variant="outline"
            onClick={handleRunReminders}
            disabled={runningReminders}
            className="rounded-xl border-primary/30 bg-primary/12 text-primary hover:bg-primary hover:text-foreground text-xs font-semibold"
          >
            <Activity className={`h-3.5 w-3.5 mr-1.5 ${runningReminders ? "animate-spin" : ""}`} />
            Run Renewal Reminders
          </Button>
          <Button
            variant="outline"
            onClick={loadData}
            disabled={loading}
            className="rounded-xl border-border bg-surface text-xs font-semibold hover:bg-surface-elevated"
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh Metrics
          </Button>
        </div>
      </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="p-4">
            <div className="text-[11px] font-bold text-muted-foreground uppercase">Monthly MRR</div>
            <div className="text-lg sm:text-xl font-black text-foreground mt-1">{formatINR(metrics.mrrPaise)}</div>
            <div className="text-[11px] text-muted-foreground mt-0.5">Recurring SaaS run-rate</div>
          </CardContent>
        </Card>

        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="p-4">
            <div className="text-[11px] font-bold text-muted-foreground uppercase flex items-center justify-between">
              <span>Active</span>
              <CheckCircle2 className="h-3.5 w-3.5 text-success" />
            </div>
            <div className="text-xl font-black text-foreground mt-1">{metrics.activeSubscriptions}</div>
            <div className="text-[11px] text-success font-semibold mt-0.5">Paid subscribers</div>
          </CardContent>
        </Card>

        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="p-4">
            <div className="text-[11px] font-bold text-muted-foreground uppercase flex items-center justify-between">
              <span>Past Due</span>
              <Clock className="h-3.5 w-3.5 text-warning" />
            </div>
            <div className="text-xl font-black text-warning mt-1">{metrics.pastDueSubscriptions || 0}</div>
            <div className="text-[11px] text-muted-foreground mt-0.5">Final day of the plan</div>
          </CardContent>
        </Card>

        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="p-4">
            <div className="text-[11px] font-bold text-muted-foreground uppercase flex items-center justify-between">
              <span>Restaurants</span>
              <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
            </div>
            <div className="text-xl font-black text-foreground mt-1">{metrics.totalSubscribedRestaurants}</div>
            <div className="text-[11px] text-muted-foreground mt-0.5">Registered tenants</div>
          </CardContent>
        </Card>

        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="p-4">
            <div className="text-[11px] font-bold text-muted-foreground uppercase flex items-center justify-between">
              <span>Reminders</span>
              <Activity className="h-3.5 w-3.5 text-primary" />
            </div>
            <div className="text-xl font-black text-foreground mt-1">{metrics.totalNotificationsSent || 0}</div>
            <div className="text-[11px] text-primary mt-0.5">Sent notifications</div>
          </CardContent>
        </Card>

        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="p-4">
            <div className="text-[11px] font-bold text-muted-foreground uppercase flex items-center justify-between">
              <span>Expired</span>
              <AlertCircle className="h-3.5 w-3.5 text-destructive" />
            </div>
            <div className="text-xl font-black text-destructive mt-1">{(metrics.cancelledSubscriptions || 0) + (metrics.expiredSubscriptions || 0)}</div>
            <div className="text-[11px] text-muted-foreground mt-0.5">Terminated / Expired</div>
          </CardContent>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex overflow-x-auto border-b border-border gap-4 sm:gap-6 text-sm font-semibold">
        <button
          onClick={() => setActiveTab("SUBSCRIPTIONS")}
          className={`pb-3 transition border-b-2 cursor-pointer ${
            activeTab === "SUBSCRIPTIONS"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          Tenant Subscriptions ({filteredSubs.length})
        </button>
        <button
          onClick={() => setActiveTab("PAYMENTS")}
          className={`pb-3 transition border-b-2 cursor-pointer ${
            activeTab === "PAYMENTS"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          Subscription Payments Ledger ({data?.subscriptionPayments?.length || 0})
        </button>
        <button
          onClick={() => setActiveTab("WEBHOOKS")}
          className={`pb-3 transition border-b-2 cursor-pointer flex items-center gap-1.5 ${
            activeTab === "WEBHOOKS"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <Activity className="h-3.5 w-3.5" />
          Razorpay Webhook Audit Logs ({data?.webhookEvents?.length || 0})
        </button>
      </div>

      {/* Tab 1: Subscriptions Table */}
      {activeTab === "SUBSCRIPTIONS" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-surface p-3 rounded-2xl border border-border shadow-2xs">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search restaurant or plan..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 bg-surface-secondary border-border text-xs h-9"
              />
            </div>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {["ALL", "ACTIVE", "TRIALING", "PENDING", "CANCELLED", "PAST_DUE"].map((status) => (
                <button
                  key={status}
                  onClick={() => setStatusFilter(status)}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                    statusFilter === status
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-surface-secondary border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          <Card className="bg-surface border-border shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-secondary border-b border-border text-muted-foreground font-bold">
                  <tr>
                    <th className="py-3 px-4">Restaurant</th>
                    <th className="py-3 px-4">Plan</th>
                    <th className="py-3 px-4">Cycle</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Period End</th>
                    <th className="py-3 px-4">Outlets / Staff</th>
                    <th className="py-3 px-4">Grace Status</th>
                    <th className="py-3 px-4">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredSubs.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-muted-foreground">
                        No subscriptions found.
                      </td>
                    </tr>
                  ) : (
                    filteredSubs.map((s: any) => (
                      <tr key={s.id} className="hover:bg-surface-elevated transition">
                        <td className="py-3.5 px-4 font-bold text-foreground">
                          <div>{s.tenant?.name || "Restaurant"}</div>
                          <div className="text-[11px] text-muted-foreground font-normal">{s.tenant?.email}</div>
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-foreground">
                          {s.plan?.name || "—"}
                        </td>
                        <td className="py-3.5 px-4 uppercase text-muted-foreground font-bold text-[11px]">
                          {s.billingCycle}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                              s.status === "ACTIVE"
                                ? "bg-success/12 border-success/30 text-success"
                                : s.status === "TRIALING"
                                ? "bg-info/10 border-info/30 text-info"
                                : s.status === "PENDING"
                                ? "bg-warning/10 border-warning/30 text-warning"
                                : "bg-destructive/10 border-destructive/30 text-destructive"
                            }`}
                          >
                            {s.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-muted-foreground">
                          {new Date(s.currentPeriodEnd).toLocaleDateString("en-IN", {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                          })}
                        </td>
                        <td className="py-3.5 px-4 text-muted-foreground">
                          {s.tenant?.outlets?.length || 1} / {s.plan?.maxOutlets || 1} outlets
                        </td>
                        <td className="py-3.5 px-4">
                          {s.cancelAtPeriodEnd ? (
                            <span className="text-warning text-[11px] font-bold">Cancels at period end</span>
                          ) : s.status === "ACTIVE" ? (
                            <span className="text-success text-[11px] font-semibold">Active & in good standing</span>
                          ) : (
                            <span className="text-muted-foreground text-[11px]">Ends with the plan</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-1.5">
                            <select
                              value={s.status}
                              disabled={updatingSubId === s.id}
                              onChange={(e) => updateSubscription(s.id, { status: e.target.value })}
                              className="rounded-lg border border-border bg-surface-secondary px-2 py-1 text-[11px] font-semibold text-foreground"
                            >
                              {["ACTIVE", "PAST_DUE", "PENDING", "CANCELLED", "EXPIRED"].map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={updatingSubId === s.id}
                              onClick={() => updateSubscription(s.id, { status: "ACTIVE", extendDays: 30 })}
                              className="rounded-lg bg-primary/12 border border-primary/30 text-primary px-2 py-1 text-[11px] font-bold hover:bg-primary hover:text-foreground transition cursor-pointer"
                              title="Extend validity by 30 days"
                            >
                              +30d
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* Tab 2: Payments Ledger */}
      {activeTab === "PAYMENTS" && (
        <Card className="bg-surface border-border shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-secondary border-b border-border text-muted-foreground font-bold">
                <tr>
                  <th className="py-3 px-4">Invoice / ID</th>
                  <th className="py-3 px-4">Restaurant</th>
                  <th className="py-3 px-4">Plan</th>
                  <th className="py-3 px-4">Amount</th>
                  <th className="py-3 px-4">Razorpay Order</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(data?.subscriptionPayments || []).length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-muted-foreground">
                      No subscription payments recorded yet.
                    </td>
                  </tr>
                ) : (
                  data.subscriptionPayments.map((p: any) => (
                    <tr key={p.id} className="hover:bg-surface-elevated transition">
                      <td className="py-3.5 px-4 font-mono font-bold text-foreground">
                        {p.invoiceNumber || p.id.slice(0, 10)}
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-foreground">
                        {p.subscription?.tenant?.name || "Restaurant"}
                      </td>
                      <td className="py-3.5 px-4 text-muted-foreground">
                        {p.subscription?.plan?.name || "Plan"}
                      </td>
                      <td className="py-3.5 px-4 font-bold text-foreground">
                        {formatINR(p.amountPaise)}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[11px] text-muted-foreground">
                        {p.razorpayOrderId || p.providerPaymentId || "—"}
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            p.status === "COMPLETED"
                              ? "bg-success/12 text-success"
                              : p.status === "PENDING"
                              ? "bg-warning/10 text-warning"
                              : "bg-destructive/10 text-destructive"
                          }`}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-muted-foreground">
                        {new Date(p.createdAt).toLocaleDateString("en-IN", {
                          dateStyle: "short",
                        })}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Tab 3: Webhook Audit Logs */}
      {activeTab === "WEBHOOKS" && (
        <Card className="bg-surface border-border shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-secondary border-b border-border text-muted-foreground font-bold">
                <tr>
                  <th className="py-3 px-4">Event ID</th>
                  <th className="py-3 px-4">Event Type</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Attempts</th>
                  <th className="py-3 px-4">Processed Date</th>
                  <th className="py-3 px-4">Created Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(data?.webhookEvents || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-muted-foreground">
                      No webhook events logged yet.
                    </td>
                  </tr>
                ) : (
                  data.webhookEvents.map((w: any) => (
                    <tr key={w.id} className="hover:bg-surface-elevated transition">
                      <td className="py-3.5 px-4 font-mono text-[11px] text-foreground font-bold">
                        {w.eventId}
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-foreground">
                        <span className="bg-surface-secondary border border-border px-2 py-0.5 rounded font-mono text-[11px]">
                          {w.eventType || w.provider}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            w.status === "PROCESSED" || w.processed
                              ? "bg-primary/12 text-primary"
                              : w.status === "PENDING"
                              ? "bg-warning/10 text-warning"
                              : "bg-destructive/10 text-destructive"
                          }`}
                        >
                          {w.status || (w.processed ? "PROCESSED" : "PENDING")}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-muted-foreground font-mono">{w.attempts || 1}</td>
                      <td className="py-3.5 px-4 text-muted-foreground">
                        {w.processedAt ? new Date(w.processedAt).toLocaleString("en-IN") : "—"}
                      </td>
                      <td className="py-3.5 px-4 text-muted-foreground">
                        {new Date(w.createdAt).toLocaleString("en-IN")}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
