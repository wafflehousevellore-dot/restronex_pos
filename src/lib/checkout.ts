import { pricingPlans } from "./brand";
import { platformGstBps } from "./platform-tax";

export type BillingCycle = "MONTHLY" | "ANNUAL";
export const TRIAL_DAYS = 0; // Free trials disabled

export function getPlanBySlug(slug: string) {
  return pricingPlans.find(p => p.slug === slug) || null;
}
export function getPlanById(id: string) {
  return pricingPlans.find(p => p.id === id) || null;
}

export type PlanPricingOverride = {
  name?: string;
  priceMonthlyPaise: number;
  priceAnnualPaise: number;
  maxOutlets?: number;
  maxUsers?: number;
};

export function resolveCouponDiscount(
  code: string | undefined | null,
  subtotalPaise: number
): { discountPaise: number; label: string } {
  const c = (code || "").trim().toUpperCase();
  if (!c) return { discountPaise: 0, label: "" };

  // Legitimate promotional campaigns only; test/₹1/100% bypass coupons removed.
  if (c === "WELCOME10" || c === "SAVE10") {
    return { discountPaise: Math.round(subtotalPaise * 0.1), label: "10% OFF" };
  }
  if (c === "FLAT50") {
    return { discountPaise: Math.min(5000, Math.max(0, subtotalPaise - 100)), label: "₹50 FLAT OFF" };
  }
  if (c === "CHEF20" || c === "FESTIVE20") {
    return { discountPaise: Math.round(subtotalPaise * 0.2), label: "20% OFF" };
  }
  return { discountPaise: 0, label: "" };
}

export function calcCheckoutTotals(opts: {
  planSlug: string;
  billingCycle: BillingCycle;
  outletCount?: number;
  couponDiscountPaise?: number;
  planPricingOverride?: PlanPricingOverride | null;
}) {
  const brandPlan = getPlanBySlug(opts.planSlug);
  if (!brandPlan) throw new Error(`Unknown plan ${opts.planSlug}`);

  const effectiveMonthlyPaise =
    opts.planPricingOverride?.priceMonthlyPaise ?? brandPlan.priceMonthly * 100;
  const effectiveAnnualPaise =
    opts.planPricingOverride?.priceAnnualPaise ?? brandPlan.priceAnnual * 100;
  const effectiveMaxOutlets = opts.planPricingOverride?.maxOutlets ?? brandPlan.maxOutlets;
  const effectiveMaxUsers = opts.planPricingOverride?.maxUsers ?? brandPlan.maxUsers;

  const plan = {
    ...brandPlan,
    name: opts.planPricingOverride?.name ?? brandPlan.name,
    priceMonthly: Math.round(effectiveMonthlyPaise / 100),
    priceAnnual: Math.round(effectiveAnnualPaise / 100),
    maxOutlets: effectiveMaxOutlets,
    maxUsers: effectiveMaxUsers,
  };

  const basePaise = opts.billingCycle === "ANNUAL" ? effectiveAnnualPaise : effectiveMonthlyPaise;
  const outlets = Math.max(1, opts.outletCount || 1);
  // Multi-outlet plans scale with outlets when >1 selected; single-outlet plans remain flat.
  const outletMultiplier = plan.maxOutlets > 1 ? outlets : 1;
  const subtotal = basePaise * outletMultiplier;

  const discount = Math.min(Math.max(0, opts.couponDiscountPaise || 0), subtotal);
  const taxable = subtotal - discount;
  const gstBps = platformGstBps();
  const gst = Math.round((taxable * gstBps) / 10000);
  const total = taxable + gst;

  return {
    plan,
    billingCycle: opts.billingCycle,
    basePaise: basePaise,
    outletCount: outlets,
    subtotal,
    discountPaise: discount,
    taxable,
    gstPaise: gst,
    gstBps,
    totalPaise: total,
    trialEligible: false, // Free trials disabled - direct payment required
  };
}

export const CHECKOUT_COOKIE = "restronex_checkout";
export function serializeCheckoutState(state: { planSlug: string; billingCycle: BillingCycle; outletCount?: number }) {
  return JSON.stringify(state);
}
export function parseCheckoutState(raw?: string | null) {
  if (!raw) return null;
  try { return JSON.parse(raw) as { planSlug: string; billingCycle: BillingCycle; outletCount?: number }; } catch { return null; }
}

export const PLAN_COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days
