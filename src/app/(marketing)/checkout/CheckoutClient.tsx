"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { formatINR } from "@/lib/money";
import { calcCheckoutTotals, PlanPricingOverride } from "@/lib/checkout";
import { brand } from "@/lib/brand";
import { Check, Loader2, CreditCard, Tag, X, ShieldCheck, Zap, Lock } from "lucide-react";
import Link from "next/link";

type Props = {
  initialPlan: string;
  initialCycle: "MONTHLY" | "ANNUAL";
  initialOutletCount: number;
  totals: ReturnType<typeof calcCheckoutTotals>;
  planPricingMap?: Record<string, PlanPricingOverride>;
  isAuthenticated: boolean;
  tenantId: string | null;
  hasTenant: boolean;
  razorConfigured: boolean;
  webhookConfigured: boolean;
};

declare global { interface Window { Razorpay?: any; } }

export default function CheckoutClient({
  initialPlan,
  initialCycle,
  initialOutletCount,
  totals: initialTotals,
  planPricingMap,
  isAuthenticated,
  tenantId,
  hasTenant,
  razorConfigured: _razorConfigured,
  webhookConfigured: _webhookConfigured,
}: Props) {
  const router = useRouter();
  const [plan, setPlan] = useState(initialPlan);
  const [cycle, setCycle] = useState<"MONTHLY"|"ANNUAL">(initialCycle);
  const [outlets, setOutlets] = useState(initialOutletCount);
  const [coupon, setCoupon] = useState("");
  const [couponInput, setCouponInput] = useState("");
  const [couponDiscountPaise, setCouponDiscountPaise] = useState(0);
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  const [couponStatus, setCouponStatus] = useState<string | null>(null);
  const couponValidationSeqRef = useRef(0);
  const [totals, setTotals] = useState(initialTotals);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{type:"success"|"error"|"info"; text:string} | null>(null);
  const [step, setStep] = useState<"summary"|"processing"|"success">("summary");
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [showCouponInput, setShowCouponInput] = useState(false);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);

  // Preload official Razorpay checkout script
  useEffect(() => {
    if (typeof window !== "undefined" && !window.Razorpay) {
      const s = document.createElement("script");
      s.src = "https://checkout.razorpay.com/v1/checkout.js";
      s.async = true;
      document.body.appendChild(s);
    }
  }, []);

  useEffect(()=>{
    try {
      const override = planPricingMap?.[plan];
      const maxOutlets = override?.maxOutlets ?? 50;
      const boundedOutlets = Math.min(Math.max(1, outlets), maxOutlets);
      if (boundedOutlets !== outlets) {
        setOutlets(boundedOutlets);
        return;
      }
      const t = calcCheckoutTotals({
        planSlug: plan,
        billingCycle: cycle,
        outletCount: boundedOutlets,
        couponDiscountPaise,
        planPricingOverride: override,
      });
      setTotals(t);
      const payload = JSON.stringify({ planSlug: plan, billingCycle: cycle, outletCount: boundedOutlets });
      try{
        document.cookie = `restronex_checkout=${encodeURIComponent(payload)}; Path=/; Max-Age=${60*60*24*30}; SameSite=Lax`;
        document.cookie = `restronex_plan=${encodeURIComponent(plan)}; Path=/; Max-Age=${60*60*24*30}; SameSite=Lax`;
        document.cookie = `restronex_cycle=${cycle}; Path=/; Max-Age=${60*60*24*30}; SameSite=Lax`;
      }catch{}
      localStorage.setItem("restronex_checkout", payload);
    } catch(e:any){ setMsg({type:"error", text: e.message }); }
  }, [plan, cycle, outlets, coupon, couponDiscountPaise, planPricingMap]);

  useEffect(() => {
    if (!coupon) return;
    const seq = ++couponValidationSeqRef.current;
    const controller = new AbortController();
    fetch("/api/checkout/validate-coupon", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      signal: controller.signal,
      body: JSON.stringify({ code: coupon, planSlug: plan, billingCycle: cycle, outletCount: outlets }),
    })
      .then(async (res) => ({ ok: res.ok, data: await res.json().catch(() => ({})) }))
      .then(({ ok, data }) => {
        if (seq !== couponValidationSeqRef.current) return;
        if (ok && data?.valid) {
          setCouponDiscountPaise(Number(data.discountPaise) || 0);
          setCouponStatus(`✓ Code applied: ${data.label || data.code || coupon}`);
        } else {
          setCoupon("");
          setCouponDiscountPaise(0);
          setCouponStatus(`✕ ${data?.error || "Promo code is not valid for the selected plan"}`);
        }
      })
      .catch(() => {
        // Ignore aborted requests when plan/cycle changes rapidly
      });
    return () => controller.abort();
  }, [plan, cycle, outlets, coupon]);

  useEffect(() => {
    setActiveOrderId(null);
  }, [plan, cycle, outlets, coupon]);

  useEffect(() => {
    if (!isAuthenticated || !activeOrderId || step === "success") return;

    let stopped = false;
    const interval = setInterval(async () => {
      if (stopped) return;
      try {
        const checkRes = await fetch(
          `/api/checkout/check-status?orderId=${encodeURIComponent(activeOrderId)}`,
          {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
          }
        );
        if (checkRes.status === 400 || checkRes.status === 401 || checkRes.status === 403 || checkRes.status === 404) {
          stopped = true;
          clearInterval(interval);
          return;
        }
        const cj = await checkRes.json().catch(() => null);
        if (checkRes.ok && cj?.paid) {
          stopped = true;
          clearInterval(interval);
          setPaymentId(cj.paymentId || activeOrderId);
          setMsg({ type: "success", text: "✓ Payment detected & verified on Razorpay! Activating your subscription..." });
          setStep("success");
          setTimeout(() => { router.push(cj.next || "/app/onboarding"); }, 1500);
        }
      } catch {}
    }, 4000);

    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [isAuthenticated, activeOrderId, step, router]);

  async function applyCouponCode() {
    const raw = couponInput.trim().toUpperCase();
    if (!raw) return;
    const seq = ++couponValidationSeqRef.current;
    setValidatingCoupon(true);
    setCouponStatus(null);
    try {
      const res = await fetch("/api/checkout/validate-coupon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          code: raw,
          planSlug: plan,
          billingCycle: cycle,
          outletCount: outlets,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (seq !== couponValidationSeqRef.current) return;
      if (res.ok && data?.valid) {
        const normalized = data.code || raw;
        setCoupon(normalized);
        setCouponInput(normalized);
        setCouponDiscountPaise(Number(data.discountPaise) || 0);
        setCouponStatus(`✓ Code applied: ${data.label || normalized}`);
      } else {
        setCoupon("");
        setCouponDiscountPaise(0);
        setCouponStatus(`✕ ${data?.error || "Invalid code or expired promotion"}`);
      }
    } catch {
      if (seq !== couponValidationSeqRef.current) return;
      setCouponStatus("✕ Unable to verify promo code right now. Please retry.");
    } finally {
      if (seq === couponValidationSeqRef.current) {
        setValidatingCoupon(false);
      }
    }
  }

  function removeCouponCode() {
    couponValidationSeqRef.current += 1;
    setCoupon("");
    setCouponInput("");
    setCouponDiscountPaise(0);
    setCouponStatus(null);
  }

  async function startCheckout(){
    if (!isAuthenticated) {
      router.push(`/sign-up?plan=${plan}&cycle=${cycle}&next=${encodeURIComponent(`/checkout?plan=${plan}&cycle=${cycle}&outlets=${outlets}`)}`);
      return;
    }
    setLoading(true); setMsg({type:"info", text: "Creating secure order..."});
    try{
      const res = await fetch("/api/checkout/create-order", {
        method: "POST",
        headers: { "Content-Type":"application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ planSlug: plan, billingCycle: cycle, outletCount: outlets, coupon: coupon || undefined }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || `Order failed ${res.status}`);

      if (j.orderId) {
        setActiveOrderId(j.orderId);
      }
      setMsg({type:"info", text: `Order ${j.orderId} created — amount ${formatINR(j.amountPaise)}. Opening Razorpay...`});

      if (!j.keyId) {
        throw new Error("Payment gateway is temporarily unavailable. Please retry or contact support.");
      }

      await openRazorpay(j.orderId, j.amountPaise, j.keyId);
    }catch(e:any){
      setMsg({type:"error", text: e.message});
    }finally{ setLoading(false); }
  }

  async function openRazorpay(orderId: string, amountPaise: number, keyId: string){
    if (!window.Razorpay) {
      await new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "https://checkout.razorpay.com/v1/checkout.js";
        s.onload = resolve; s.onerror = reject; document.body.appendChild(s);
      });
    }
    const options = {
      key: keyId,
      amount: amountPaise,
      currency: "INR",
      name: "RestroNex",
      description: `${totals.plan.name} • ${cycle} • ${outlets} outlet(s)`,
      order_id: orderId,
      handler: async function (response: any) {
        setStep("processing");
        setMsg({type:"info", text: "Verifying payment securely on server..."});
        const v = await fetch("/api/checkout/verify", {
          method: "POST",
          headers: { "Content-Type":"application/json" },
          body: JSON.stringify({
            razorpay_order_id: response.razorpay_order_id,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_signature: response.razorpay_signature,
            planSlug: plan, billingCycle: cycle, outletCount: outlets,
            coupon: coupon || undefined,
          }),
        });
        const vj = await v.json();
        // "deduped": our server had already recorded this payment, so the plan is active
        if (!v.ok && !vj.deduped) { setMsg({type:"error", text: vj.error || "Verification failed"}); setStep("summary"); return; }
        setPaymentId(vj.subscriptionPaymentId || response.razorpay_payment_id);
        setMsg({type:"success", text: `✓ Payment verified server-side. ${vj.subscriptionId ? `Subscription ${vj.subscriptionId}` : "Your subscription is"} ACTIVE.`});
        setStep("success");
        setTimeout(()=> router.push(vj.next || "/app/onboarding"), 1200);
      },
      prefill: { name: "RestroNex User", email: "", contact: "" },
      theme: { color: "#FF574F" },
      modal: { ondismiss: ()=> setMsg({type:"error", text:"Checkout dismissed. You can retry or use UPI QR."})},
    };
    const rzp = new window.Razorpay(options);
    rzp.on("payment.failed", (r: any)=> {
      setMsg({type:"error", text: `Payment failed: ${r.error?.description || "Gateway error"}`});
    });
    rzp.open();
  }

  if (step==="success" && paymentId) {
    return (
      <div className="max-w-2xl mx-auto space-y-4">
        <div className="rounded-2xl border border-border bg-surface p-8 text-center shadow-lg">
          <div className="mx-auto h-12 w-12 rounded-full bg-primary/12 border border-primary/30 grid place-items-center text-primary text-xl font-bold shrink-0">✓</div>
          <h2 className="mt-4 text-2xl font-black text-foreground">Payment verified — welcome to RestroNex!</h2>
          <p className="mt-2 text-sm text-muted-foreground">Server verified signature, webhook idempotency ensured. Your subscription is now <b className="text-primary">ACTIVE</b>.</p>
          <div className="mt-6 flex flex-wrap gap-3 justify-center">
            <Link href="/app/onboarding" className="rounded-xl bg-primary px-6 py-3 text-sm font-bold text-primary-foreground hover:bg-primary-hover shadow-sm">
              Continue to onboarding →
            </Link>
            <Link href="/app/dashboard" className="rounded-xl border border-border bg-surface-elevated px-6 py-3 text-sm font-semibold text-foreground hover:bg-surface-hover">
              Go to dashboard
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1120px] space-y-6 text-foreground">
      {!isAuthenticated && (
        <div className="rounded-2xl border border-warning/30 bg-warning/8 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-warning"><b>Sign in required</b> — your plan <b>{plan}</b> is saved. Create account to checkout.</div>
          <div className="flex gap-2">
            <Link href={`/sign-up?plan=${plan}&cycle=${cycle}&next=${encodeURIComponent(`/checkout?plan=${plan}&cycle=${cycle}`)}`} className="rounded-xl bg-primary px-5 py-2 text-sm font-bold text-primary-foreground shadow-xs">Create account & continue →</Link>
            <Link href={`/sign-in?plan=${plan}&cycle=${cycle}`} className="rounded-xl border border-border bg-surface-elevated px-5 py-2 text-sm font-semibold text-foreground">Sign in</Link>
          </div>
        </div>
      )}

      {/* Plan selector (preserved state) */}
      <div className="flex flex-wrap gap-2 items-center bg-surface border border-border p-3 rounded-2xl shadow-xs">
        <span className="text-xs font-semibold text-muted-foreground">Plan:</span>
        {["starter","growth","business"].map(s=> (
          <button
            key={s}
            onClick={()=>setPlan(s)}
            className={`rounded-xl px-4 py-1.5 text-xs font-bold border capitalize transition ${
              plan===s ? "bg-primary text-primary-foreground border-primary shadow-xs" : "bg-surface-secondary border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            {s}
          </button>
        ))}
        <span className="ml-3 text-xs font-semibold text-muted-foreground">Cycle:</span>
        {(["MONTHLY","ANNUAL"] as const).map(c=> (
          <button
            key={c}
            onClick={()=>setCycle(c)}
            className={`rounded-xl px-4 py-1.5 text-xs font-bold border transition ${
              cycle===c ? "bg-primary text-primary-foreground border-primary shadow-xs" : "bg-surface-secondary border-border text-muted-foreground"
            }`}
          >
            {c}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          Outlets (max {totals.plan.maxOutlets}):
          <button
            type="button"
            onClick={() => setOutlets(Math.max(1, outlets - 1))}
            disabled={outlets <= 1}
            className="h-7 w-7 rounded-full border border-border bg-surface-secondary text-foreground hover:bg-primary/20 disabled:opacity-40"
          >
            −
          </button>
          <span className="w-6 text-center font-bold text-foreground">{outlets}</span>
          <button
            type="button"
            onClick={() => setOutlets(Math.min(totals.plan.maxOutlets, outlets + 1))}
            disabled={outlets >= totals.plan.maxOutlets}
            className="h-7 w-7 rounded-full bg-primary text-primary-foreground disabled:opacity-40"
          >
            +
          </button>
        </div>
      </div>

      <div className="grid lg:grid-cols-[1.2fr_420px] gap-6 *:min-w-0">
        {/* Summary */}
        <Card className="bg-surface border-border shadow-sm">
          <CardHeader>
            <CardTitle className="text-foreground flex flex-wrap items-center justify-between gap-x-3">
              Order summary
              <span className="text-xs font-normal text-muted-foreground">Server verified{totals.gstBps ? " • GST 18%" : ""}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-2xl border border-border bg-surface-secondary p-4">
              <div className="flex justify-between items-start">
                <div>
                  <div className="text-base font-black text-foreground">{totals.plan.name} • {cycle.toLowerCase()} • {totals.plan.maxUsers} staff</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{totals.plan.tagline} • {totals.plan.maxOutlets} outlets included</div>
                </div>
                <span className="rounded-full bg-primary/12 border border-border text-primary px-3 py-1 text-xs font-bold">
                  Instant Activation
                </span>
              </div>
              <ul className="mt-4 space-y-2 text-xs text-muted-foreground">
                {totals.plan.features.slice(0,4).map((f:string)=> (
                  <li key={f} className="flex gap-2 text-foreground">
                    <Check className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl border border-border bg-surface-secondary p-4 space-y-2.5">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Subtotal ({outlets} outlet{outlets>1?'s':''} × {formatINR(totals.basePaise)})</span>
                <span className="font-semibold text-foreground">{formatINR(totals.subtotal)}</span>
              </div>
              {totals.discountPaise>0 && (
                <div className="flex justify-between text-sm text-primary font-bold">
                  <span>Coupon Discount ({coupon})</span>
                  <span>−{formatINR(totals.discountPaise)}</span>
                </div>
              )}
              {totals.gstBps > 0 && (<>
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Taxable Amount</span>
                <span className="text-foreground font-medium">{formatINR(totals.taxable)}</span>
              </div>
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>GST 18% (CGST 9% + SGST 9%)</span>
                <span className="text-foreground font-medium">{formatINR(totals.gstPaise)}</span>
              </div>
              </>)}
              <div className="flex justify-between text-base font-black pt-2 border-t border-border text-foreground">
                <span>Total payable</span>
                <span className="text-foreground">{formatINR(totals.totalPaise)}</span>
              </div>
              <div className="text-[11px] text-muted-foreground">INR • Paise math • Razorpay order amount in paise • Webhook HMAC verified</div>
            </div>

            {hasTenant && (
              <div className="rounded-xl bg-primary/12 border border-border p-3 text-xs text-primary font-medium">
                You already have a business ({tenantId?.slice(0,8)}…). Checkout will upgrade/renew its subscription.
              </div>
            )}

            {msg && (
              <div className={`rounded-xl border p-3 text-sm ${
                msg.type==="success" ? "bg-primary/12 border-primary/30 text-primary" : msg.type==="error" ? "bg-destructive/10 border-destructive/30 text-destructive" : "bg-info/10 border-info/30 text-info"
              }`}>
                {msg.text}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Official Razorpay Payment Card */}
        <Card className="bg-surface border-border shadow-sm h-fit lg:sticky lg:top-6">
          <CardHeader className="pb-3 border-b border-border">
            <CardTitle className="text-foreground flex items-center justify-between text-base">
              <span className="flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-primary" />
                Official Razorpay Checkout
              </span>
              <span className="text-[11px] uppercase font-bold tracking-wider text-primary bg-primary/12 border border-primary/30 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                <ShieldCheck className="h-3 w-3" />
                RBI Verified
              </span>
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-1">
              Direct checkout via Razorpay official payment gateway
            </p>
          </CardHeader>
          <CardContent className="space-y-4 pt-4">
            {/* Accepted Methods Banner */}
            <div className="rounded-2xl border border-border bg-surface-secondary p-3.5 space-y-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
                <span>Accepted Payment Methods</span>
                <span className="text-primary font-semibold lowercase">all in 1 checkout</span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl border border-border bg-surface p-2.5 flex items-center gap-2.5 shadow-2xs">
                  <div className="h-8 w-8 rounded-lg bg-primary/12 grid place-items-center text-sm font-black text-primary shrink-0">
                    ⚡
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-foreground text-xs">UPI & QR</div>
                    <div className="text-[11px] text-muted-foreground truncate">GPay, PhonePe, Paytm, CRED</div>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-surface p-2.5 flex items-center gap-2.5 shadow-2xs">
                  <div className="h-8 w-8 rounded-lg bg-primary/12 grid place-items-center text-sm font-black text-primary shrink-0">
                    💳
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-foreground text-xs">Debit & Credit</div>
                    <div className="text-[11px] text-muted-foreground truncate">Visa, Mastercard, RuPay</div>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-surface p-2.5 flex items-center gap-2.5 shadow-2xs">
                  <div className="h-8 w-8 rounded-lg bg-primary/12 grid place-items-center text-sm font-black text-primary shrink-0">
                    🏦
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-foreground text-xs">Net Banking</div>
                    <div className="text-[11px] text-muted-foreground truncate">50+ Indian Banks</div>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-surface p-2.5 flex items-center gap-2.5 shadow-2xs">
                  <div className="h-8 w-8 rounded-lg bg-primary/12 grid place-items-center text-sm font-black text-primary shrink-0">
                    👛
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-foreground text-xs">Wallets & EMI</div>
                    <div className="text-[11px] text-muted-foreground truncate">Paytm, Mobikwik & more</div>
                  </div>
                </div>
              </div>
            </div>

            {/* Promo Code */}
            <div className="pt-0.5">
              {!showCouponInput && !coupon ? (
                <button
                  type="button"
                  onClick={() => setShowCouponInput(true)}
                  className="text-xs text-muted-foreground hover:text-primary transition flex items-center gap-1.5 font-medium"
                >
                  <Tag className="h-3 w-3" /> Have a promo code?
                </button>
              ) : (
                <div className="rounded-xl border border-border bg-surface-secondary p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <Tag className="h-3 w-3 text-primary" /> Promo Code
                    </Label>
                    {coupon && (
                      <span className="text-[11px] font-bold text-primary bg-primary/12 px-2 py-0.5 rounded-full flex items-center gap-1">
                        <Check className="h-3 w-3" /> Applied
                      </span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Input
                      value={couponInput}
                      onChange={e => { setCouponInput(e.target.value); setCouponStatus(null); }}
                      placeholder="Enter promo code (e.g. WELCOME10)"
                      className="flex-1 bg-surface border-border text-foreground text-xs h-9"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={validatingCoupon || !couponInput.trim()}
                      className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground font-bold text-xs h-9 px-4 cursor-pointer"
                      onClick={() => applyCouponCode()}
                    >
                      {validatingCoupon ? "Checking…" : "Apply"}
                    </Button>
                    {coupon ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="rounded-xl border-destructive/30 bg-destructive/10 text-destructive text-xs h-9 px-2 cursor-pointer"
                        onClick={removeCouponCode}
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-muted-foreground text-xs h-9 px-2 cursor-pointer"
                        onClick={() => setShowCouponInput(false)}
                      >
                        Cancel
                      </Button>
                    )}
                  </div>
                  {couponStatus && (
                    <div className={`text-[11px] p-2 rounded-lg border ${couponStatus.startsWith("✓") ? "bg-primary/12 border-primary/30 text-primary" : "bg-destructive/10 border-destructive/30 text-destructive"}`}>
                      {couponStatus}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Official Razorpay Pay Action */}
            <div className="space-y-3 pt-1">
              <Button
                onClick={startCheckout}
                disabled={loading || step === "processing"}
                className="w-full rounded-2xl bg-primary hover:bg-primary-hover text-primary-foreground py-6 text-sm font-black shadow-md flex items-center justify-center gap-2 cursor-pointer transition-all hover:scale-[1.01]"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin mr-1" />
                    Opening Razorpay Gateway…
                  </>
                ) : step === "processing" ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin mr-1" />
                    Verifying Payment…
                  </>
                ) : (
                  <>
                    <Lock className="h-4 w-4" />
                    Pay {formatINR(totals.totalPaise)} via Razorpay →
                  </>
                )}
              </Button>
            </div>

            {/* Trust and Compliance Badges */}
            <div className="rounded-xl bg-surface-secondary border border-border p-3 space-y-2 text-center">
              <div className="flex items-center justify-center gap-3 text-[11px] font-semibold text-foreground">
                <span className="flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                  PCI-DSS Level 1
                </span>
                <span className="text-foreground">•</span>
                <span className="flex items-center gap-1">
                  <Lock className="h-3.5 w-3.5 text-primary" />
                  256-Bit SSL
                </span>
                <span className="text-foreground">•</span>
                <span className="flex items-center gap-1">
                  <Zap className="h-3.5 w-3.5 text-primary" />
                  Instant Activation
                </span>
              </div>
              <div className="text-[11px] text-muted-foreground">
                Protected by Razorpay official payment infrastructure. GST invoice delivered instantly.
              </div>
            </div>

            <div className="text-[11px] text-muted-foreground text-center pt-1">
              By paying you agree to Terms • Subscription auto-renews • Cancel anytime
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="rounded-2xl border border-border bg-surface p-4 text-xs text-muted-foreground flex flex-wrap gap-3 justify-between shadow-xs">
        <span className="flex flex-wrap items-center gap-1.5">
          Need help?{" "}
          <Link href="/contact" className="text-primary font-medium hover:underline">Contact sales</Link>
          <span>•</span>
          <a href={brand.contact.telUrl} className="text-primary font-medium hover:underline">{brand.contact.phone}</a>
          <span>•</span>
          <a href={brand.contact.whatsappUrl} target="_blank" rel="noopener noreferrer" className="text-primary font-medium hover:underline">WhatsApp</a>
          <span>•</span>
          <a href={brand.contact.mailtoUrl} className="text-primary font-medium hover:underline">{brand.contact.email}</a>
        </span>
        <span>Trusted by 2,400+ restaurants • Offline-ready</span>
      </div>
    </div>
  );
}
