"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { platformGstin, platformGstSuffix } from "@/lib/platform-tax";
import { formatINR } from "@/lib/money";
import { isFreeForLife } from "@/lib/subscription-rules";
import Link from "next/link";
import {
  Check,
  Zap,
  AlertTriangle,
  FileText,
  Printer,
  X,
  Clock,
  Building2,
  ShieldAlert,
  ArrowUpRight,
} from "lucide-react";

declare global {
  interface Window {
    Razorpay?: any;
  }
}

export default function SubscriptionClient() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [subData, setSubData] = useState<any>(null);
  const [plans, setPlans] = useState<any[]>([]);
  const [actionMsg, setActionMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [renewing, setRenewing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<any | null>(null);

  // Preload Razorpay checkout script
  useEffect(() => {
    if (typeof window !== "undefined" && !window.Razorpay) {
      const s = document.createElement("script");
      s.src = "https://checkout.razorpay.com/v1/checkout.js";
      s.async = true;
      document.body.appendChild(s);
    }
  }, []);

  async function loadData() {
    setLoading(true);
    try {
      const [resSub, resPlans] = await Promise.all([
        fetch("/api/subscription/status"),
        fetch("/api/subscription-plans"),
      ]);

      if (resSub.ok) {
        const j = await resSub.json();
        setSubData(j);
      }

      if (resPlans.ok) {
        const p = await resPlans.json();
        setPlans(p);
      }
    } catch (err) {
      console.error("Failed to load subscription status:", err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  async function handleManualRenew() {
    setRenewing(true);
    setActionMsg(null);

    try {
      const res = await fetch("/api/subscription/manual-renew", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ billingCycle: subData?.subscription?.billingCycle || "MONTHLY" }),
      });

      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Failed to initiate renewal");

      if (window.Razorpay) {
        const options = {
          key: j.keyId,
          amount: j.amountPaise,
          currency: j.currency || "INR",
          name: "RestroNex Restaurant OS",
          description: `Subscription Renewal • ${j.plan.name} (${j.plan.billingCycle})`,
          order_id: j.orderId,
          handler: async function (response: any) {
            setActionMsg({ type: "success", text: "Verifying payment signature with server..." });
            const vRes = await fetch("/api/checkout/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
                planSlug: j.plan.slug,
                billingCycle: j.plan.billingCycle,
                outletCount: j.outletCount,
              }),
            });
            const vj = await vRes.json();
            // "deduped": our server had already recorded this payment, so the plan is active
            if (vRes.ok || vj.deduped) {
              setActionMsg({ type: "success", text: "✓ Subscription renewed successfully! Period extended." });
              loadData();
            } else {
              setActionMsg({ type: "error", text: vj.error || "Payment verification failed" });
            }
          },
          theme: { color: "#FF574F" },
        };
        const rzp = new window.Razorpay(options);
        rzp.open();
      } else {
        router.push(`/checkout?plan=${j.plan.slug}`);
      }
    } catch (err: any) {
      setActionMsg({ type: "error", text: err.message });
    } finally {
      setRenewing(false);
    }
  }

  async function handleCancelSubscription() {
    if (!confirm("Are you sure you want to cancel? Your restaurant will retain access until the end of your billing cycle. Your data is then kept for 90 days, and you can renew at any time.")) return;

    setCancelling(true);
    setActionMsg(null);
    try {
      const res = await fetch("/api/subscription/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Cancellation failed");

      setActionMsg({ type: "success", text: j.message });
      loadData();
    } catch (err: any) {
      setActionMsg({ type: "error", text: err.message });
    } finally {
      setCancelling(false);
    }
  }

  const ent = subData?.entitlements;
  const sub = subData?.subscription;
  const freeForLife = isFreeForLife(sub);

  return (
    <div className="space-y-6 text-foreground">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">Subscription &amp; Billing Portal</h1>
          <p className="text-sm text-muted-foreground">
            {freeForLife
              ? "Your plan, outlet and staff allowances, and payment receipts."
              : "SaaS plan entitlements, outlet allowances, payment receipts, and contract renewal controls."}
          </p>
        </div>
        {!freeForLife && (subData || !loading) && (
          <div className="flex flex-wrap gap-2">
            <Link href="/checkout">
              <Button className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold shadow-xs">
                Checkout &amp; Plans →
              </Button>
            </Link>
          </div>
        )}
      </div>

      {actionMsg && (
        <div
          className={`p-4 rounded-2xl text-xs font-semibold border ${
            actionMsg.type === "success"
              ? "bg-success/12 border-success/30 text-success"
              : "bg-destructive/10 border-destructive/30 text-destructive"
          }`}
        >
          {actionMsg.text}
        </div>
      )}

      {/* Lifecycle Warning Banners */}
      {ent && ent.status === "PAST_DUE" && (
        <div className="rounded-2xl border border-warning/30 bg-warning/10 p-4 text-xs text-warning flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-warning shrink-0" />
            <div>
              <strong>Your plan has ended:</strong> billing stops in{" "}
              <strong>{ent.graceDaysRemaining <= 1 ? "less than a day" : `${ent.graceDaysRemaining} days`}</strong>. Renew now to keep the POS open.
            </div>
          </div>
          <Button
            size="sm"
            onClick={handleManualRenew}
            disabled={renewing}
            className="rounded-xl bg-warning hover:bg-warning/85 text-warning-foreground text-xs font-bold shrink-0"
          >
            Renew Now
          </Button>
        </div>
      )}

      {ent && ent.status === "EXPIRED" && (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-destructive shrink-0" />
            <div>
              <strong>Subscription Expired:</strong> POS order creation is paused. All menu items, recipes, invoices, and reports remain 100% safe. Renew to restore billing immediately.
            </div>
          </div>
          <Button
            size="sm"
            onClick={handleManualRenew}
            disabled={renewing}
            className="rounded-xl bg-destructive hover:bg-destructive/85 text-destructive-foreground text-xs font-bold shrink-0"
          >
            Reactivate Plan
          </Button>
        </div>
      )}

      {loading && !subData && (
        <div className="p-8 text-center bg-surface border border-border rounded-2xl text-xs text-muted-foreground">
          Loading subscription details...
        </div>
      )}

      {/* Active Subscription Status Banner */}
      {sub && ent ? (
        <Card className="bg-surface border-border shadow-sm">
          <CardHeader className="border-b border-border pb-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-primary/12 border border-primary/30 grid place-items-center text-primary shrink-0">
                  <Zap className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-base font-black text-foreground flex items-center gap-2">
                    <span>{ent.plan?.name || "Standard"} Plan</span>
                    <span
                      className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border uppercase ${
                        ent.status === "ACTIVE"
                          ? "bg-success/12 border-success/30 text-success"
                          : ent.status === "PAST_DUE"
                          ? "bg-warning/10 border-warning/30 text-warning"
                          : "bg-destructive/10 border-destructive/30 text-destructive"
                      }`}
                    >
                      {ent.status}
                    </span>
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    {freeForLife
                      ? "Free for life. Nothing to pay or renew."
                      : `Billed ${ent.billingCycle?.toLowerCase()} • ${ent.daysRemaining} days remaining in current period`}
                  </div>
                </div>
              </div>

              {/* Renewal / Cancel Actions */}
              {!freeForLife && (
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={handleManualRenew}
                  disabled={renewing}
                  className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold px-4 h-9 shadow-xs cursor-pointer"
                >
                  {renewing ? "Connecting..." : "Renew Subscription (One-Time)"}
                </Button>
                {!sub.cancelAtPeriodEnd && (
                  <Button
                    variant="outline"
                    onClick={handleCancelSubscription}
                    disabled={cancelling}
                    className="rounded-xl border-destructive/30 text-destructive hover:bg-destructive/18 text-xs font-semibold h-9"
                  >
                    Cancel Plan
                  </Button>
                )}
              </div>
              )}
            </div>
          </CardHeader>

          <CardContent className="pt-4 grid sm:grid-cols-3 gap-4 text-xs">
            <div className="p-3 bg-surface-secondary rounded-xl border border-border">
              <div className="text-muted-foreground font-medium">{freeForLife ? "Plan Validity" : "Period End Date"}</div>
              <div className="text-sm font-bold text-foreground mt-1">
                {freeForLife
                  ? "Free for life"
                  : new Date(sub.currentPeriodEnd).toLocaleDateString("en-IN", {
                      dateStyle: "long",
                    })}
              </div>
              {freeForLife ? (
                <div className="text-[11px] text-success font-semibold mt-1">No renewal needed</div>
              ) : sub.cancelAtPeriodEnd ? (
                <div className="text-[11px] text-warning font-bold mt-1">
                  Access active until period end. Will not auto-renew.
                </div>
              ) : (
                <div className="text-[11px] text-success font-semibold mt-1">
                  Active recurring billing cycle
                </div>
              )}
            </div>

            <div className="p-3 bg-surface-secondary rounded-xl border border-border">
              <div className="text-muted-foreground font-medium">Outlet Allowance</div>
              <div className="text-sm font-bold text-foreground mt-1">
                {ent.currentOutletsCount} / {ent.plan?.maxOutlets} Outlets registered
              </div>
              <div className="text-[11px] font-semibold mt-1">
                {ent.canAddOutlet ? (
                  <span className="text-primary">✓ Can add more outlets</span>
                ) : freeForLife ? (
                  <span className="text-warning">Outlet limit reached</span>
                ) : (
                  <Link href="/checkout?change=true" className="text-warning underline font-bold flex items-center gap-1">
                    <span>Limit reached • Upgrade Plan</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </Link>
                )}
              </div>
            </div>

            <div className="p-3 bg-surface-secondary rounded-xl border border-border">
              <div className="text-muted-foreground font-medium">Staff Account Allowance</div>
              <div className="text-sm font-bold text-foreground mt-1">
                {ent.currentStaffCount} / {ent.plan?.maxUsers} Staff accounts
              </div>
              <div className="text-[11px] text-primary font-semibold mt-1">
                {ent.canAddStaff ? "✓ Can add staff members" : "Staff capacity reached"}
              </div>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card className="p-6 text-center bg-surface border-border">
          <div className="text-sm text-muted-foreground">No active subscription found. Choose a plan below to activate.</div>
        </Card>
      )}

      {/* Plans Selection Grid */}
      {!freeForLife && (
      <div>
        <h2 className="text-base font-black text-foreground mb-3">Available SaaS Subscription Tiers</h2>
        <div className="grid sm:grid-cols-3 gap-6">
          {plans.map((p: any) => {
            const isCurrentPlan = sub?.plan?.id === p.id;
            const isFeatured = p.slug === "growth";

            let features: string[] = [];
            try {
              features = JSON.parse(p.featuresJson || "[]");
            } catch {
              features = [];
            }

            return (
              <Card
                key={p.id}
                className={`bg-surface border transition shadow-xs flex flex-col justify-between ${
                  isCurrentPlan
                    ? "border-2 border-primary ring-4 ring-primary/30 relative"
                    : "border-border hover:shadow-sm"
                }`}
              >
                <div>
                  <CardHeader>
                    {isCurrentPlan ? (
                      <span className="w-fit text-[11px] font-bold text-success bg-success/12 border border-success/30 px-2 py-0.5 rounded-full mb-2">
                        CURRENT ACTIVE PLAN
                      </span>
                    ) : isFeatured ? (
                      <span className="w-fit text-[11px] font-bold text-warning bg-warning/10 border border-warning/30 px-2 py-0.5 rounded-full mb-2">
                        RECOMMENDED
                      </span>
                    ) : null}
                    <CardTitle className="text-lg text-foreground">{p.name}</CardTitle>
                    <div className="mt-1 flex items-baseline gap-1">
                      <span className="text-2xl font-black text-foreground">{formatINR(p.priceMonthlyPaise)}</span>
                      <span className="text-xs text-muted-foreground">/month{platformGstSuffix()}</span>
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      {formatINR(p.priceAnnualPaise)}/year{platformGstin() ? " (+ GST)" : ""} • {p.maxOutlets} outlet{p.maxOutlets > 1 ? "s" : ""} • {p.maxUsers} staff
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2 text-xs">
                    {features.slice(0, 5).map((f: string) => (
                      <div key={f} className="flex items-center gap-2 text-muted-foreground">
                        <Check className="h-3.5 w-3.5 text-success shrink-0" />
                        <span>{f}</span>
                      </div>
                    ))}
                  </CardContent>
                </div>

                <div className="p-6 pt-0">
                  <Link href={`/checkout?plan=${p.slug}`}>
                    <Button
                      className={`w-full rounded-xl text-xs font-bold py-2.5 transition ${
                        isCurrentPlan
                          ? "bg-primary text-primary-foreground shadow-xs"
                          : "border border-border bg-surface-secondary text-foreground hover:bg-surface-elevated"
                      }`}
                    >
                      {isCurrentPlan ? "Renew or Manage" : `Switch to ${p.name}`}
                    </Button>
                  </Link>
                </div>
              </Card>
            );
          })}
        </div>
      </div>

      )}

      {/* Payment History Table & Receipt Modal */}
      {sub?.payments && sub.payments.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-base font-black text-foreground">Subscription Billing History &amp; Receipts</h2>
          <Card className="bg-surface border-border shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-secondary border-b border-border text-muted-foreground font-bold">
                  <tr>
                    <th className="py-3 px-4">Invoice #</th>
                    <th className="py-3 px-4">Amount</th>
                    <th className="py-3 px-4">Provider</th>
                    <th className="py-3 px-4">Reference</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4 text-center">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {sub.payments.map((p: any) => (
                    <tr key={p.id} className="hover:bg-surface-elevated transition">
                      <td className="py-3.5 px-4 font-bold text-foreground font-mono">
                        {p.invoiceNumber || p.id.slice(0, 10)}
                      </td>
                      <td className="py-3.5 px-4 font-bold text-foreground">
                        {formatINR(p.amountPaise)}
                      </td>
                      <td className="py-3.5 px-4 uppercase font-semibold text-muted-foreground">
                        {p.provider}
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
                          dateStyle: "medium",
                        })}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        {p.status === "COMPLETED" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-xs font-bold text-primary hover:bg-primary/20"
                            onClick={() => setSelectedInvoice(p)}
                          >
                            <FileText className="h-3.5 w-3.5 mr-1" />
                            {platformGstin() ? "Tax Invoice" : "Receipt"}
                          </Button>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* Receipt Modal */}
      {selectedInvoice && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-surface rounded-2xl border border-border shadow-xl max-w-lg w-full p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <FileText className="h-5 w-5 text-primary" />
                <h3 className="font-black text-foreground">Subscription Receipt</h3>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" className="rounded-xl text-xs font-bold" onClick={() => window.print()}>
                  <Printer className="h-3.5 w-3.5 mr-1" />
                  Print
                </Button>
                <button
                  onClick={() => setSelectedInvoice(null)}
                  className="rounded-full p-1.5 text-muted-foreground hover:text-foreground hover:bg-surface-hover"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="text-xs space-y-2">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Receipt Ref:</span>
                <strong className="font-mono text-foreground">{selectedInvoice.providerPaymentId || selectedInvoice.id}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Date:</span>
                <span>{new Date(selectedInvoice.createdAt).toLocaleDateString("en-IN", { dateStyle: "long" })}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Plan:</span>
                <strong>{sub?.plan?.name || "Standard"}</strong>
              </div>
              <div className="flex justify-between border-t border-border pt-2 text-sm font-black">
                <span>Total Amount Paid{platformGstin() ? " (GST Incl)" : ""}:</span>
                <span className="text-foreground">{formatINR(selectedInvoice.amountPaise)}</span>
              </div>
            </div>

            <div className="text-[11px] text-muted-foreground bg-surface-secondary p-3 rounded-xl border border-border">
              Supplier: RestroNex{platformGstin() ? ` • GSTIN: ${platformGstin()} • SAC: 998313 (IT Software Licensing)` : ""}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
