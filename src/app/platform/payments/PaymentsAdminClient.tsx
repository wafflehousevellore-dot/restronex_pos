"use client";

import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatINR } from "@/lib/money";
import { CreditCard, Search, ArrowUpRight, RotateCcw, ShieldCheck, CheckCircle2 } from "lucide-react";

export default function PaymentsAdminClient({
  initialPayments,
  summary,
}: {
  initialPayments: any[];
  summary: {
    totalCount: number;
    totalPaise: number;
    completedCount: number;
    completedPaise: number;
    refundPaise: number;
  };
}) {
  const [payments, setPayments] = useState(initialPayments);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const filtered = payments.filter((p) => {
    const matchesSearch =
      p.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.providerPaymentId?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.razorpayPaymentId?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.subscription?.tenant?.name?.toLowerCase().includes(searchTerm.toLowerCase());

    const matchesStatus = statusFilter === "ALL" || p.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  async function handleRefund(payment: any) {
    if (payment.status !== "COMPLETED") return;
    const reason = window.prompt(
      `Enter refund reason for ${payment.subscription?.tenant?.name} (${formatINR(payment.amountPaise)}):`,
      "Customer billing support request"
    );
    if (!reason) return;

    setBusyId(payment.id);
    setActionMsg(null);
    try {
      const res = await fetch("/api/platform/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "PROCESS_REFUND",
          paymentId: payment.id,
          reason,
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Refund processing failed");

      setPayments((prev) =>
        prev.map((item) => (item.id === payment.id ? { ...item, status: "REFUNDED" } : item))
      );
      setActionMsg(`✓ Refund processed for ${formatINR(payment.amountPaise)} (audit logged).`);
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6 text-foreground">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-foreground">SaaS Payments &amp; Transactions Ledger</h1>
          <p className="text-sm text-muted-foreground">
            Transaction-level audit of all incoming SaaS subscription payments, gateway orders, and refunds.
          </p>
        </div>
        {actionMsg && (
          <span className="text-xs font-bold text-primary bg-primary/12 border border-primary/30 px-3.5 py-1.5 rounded-full">
            {actionMsg}
          </span>
        )}
      </div>

      {/* Summary KPI Cards */}
      <div className="grid sm:grid-cols-3 gap-4">
        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="p-4">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Total Volume Collected</span>
            <div className="text-2xl font-black text-foreground mt-1">{formatINR(summary.completedPaise)}</div>
            <div className="text-xs text-muted-foreground mt-1">{summary.completedCount} verified transactions</div>
          </CardContent>
        </Card>
        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="p-4">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Total Payment Attempts</span>
            <div className="text-2xl font-black text-foreground mt-1">{summary.totalCount}</div>
            <div className="text-xs text-muted-foreground mt-1">Initiated via checkout &amp; renewals</div>
          </CardContent>
        </Card>
        <Card className="bg-surface border-border shadow-xs">
          <CardContent className="p-4">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Refunds Conceded</span>
            <div className="text-2xl font-black text-warning mt-1">{formatINR(summary.refundPaise)}</div>
            <div className="text-xs text-muted-foreground mt-1">Processed support refunds</div>
          </CardContent>
        </Card>
      </div>

      {/* Search & Filter Bar */}
      <div className="rounded-2xl border border-border bg-surface p-4 shadow-xs flex flex-wrap gap-3 items-center justify-between">
        <div className="relative flex-1 min-w-[260px]">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            placeholder="Search by Payment ID, Razorpay Ref, or Restaurant..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-xl border border-border bg-surface-secondary text-xs font-medium text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:border-primary focus:bg-surface-elevated transition"
          />
        </div>

        <div className="flex items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5 bg-surface-secondary border border-border px-3 py-1.5 rounded-xl">
            <span className="text-muted-foreground font-semibold">Status:</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-transparent font-bold text-foreground focus:outline-hidden"
            >
              <option value="ALL">All Payments</option>
              <option value="COMPLETED">Completed</option>
              <option value="PENDING">Pending</option>
              <option value="FAILED">Failed</option>
              <option value="REFUNDED">Refunded</option>
            </select>
          </div>
          <div className="text-muted-foreground font-semibold px-2">
            Showing {filtered.length} of {payments.length}
          </div>
        </div>
      </div>

      {/* Transaction Table */}
      <div className="rounded-2xl border border-border bg-surface shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-secondary border-b border-border text-muted-foreground uppercase font-bold tracking-wider">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Restaurant</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">Payment Reference</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3 text-center">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                    No payments match the search criteria.
                  </td>
                </tr>
              ) : (
                filtered.map((p) => {
                  const refId = p.providerPaymentId || p.razorpayPaymentId || p.id;
                  return (
                    <tr key={p.id} className="hover:bg-surface-elevated transition">
                      <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                        {new Date(p.createdAt).toLocaleString("en-IN", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </td>
                      <td className="px-4 py-3 font-bold text-foreground">
                        {p.subscription?.tenant?.name || "Unknown Tenant"}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {p.subscription?.plan?.name || "Direct"}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-foreground">
                        {refId}
                      </td>
                      <td className="px-4 py-3 text-right font-black text-foreground">
                        {formatINR(p.amountPaise)}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                            p.status === "COMPLETED"
                              ? "bg-success/12 text-success"
                              : p.status === "REFUNDED"
                              ? "bg-warning/15 text-warning"
                              : p.status === "FAILED"
                              ? "bg-destructive/15 text-destructive"
                              : "bg-surface-secondary text-muted-foreground border border-border"
                          }`}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {p.status === "COMPLETED" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-xs text-destructive hover:text-destructive hover:bg-destructive/18 font-bold"
                            disabled={busyId === p.id}
                            onClick={() => handleRefund(p)}
                          >
                            <RotateCcw className="h-3 w-3 mr-1" />
                            Refund
                          </Button>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
