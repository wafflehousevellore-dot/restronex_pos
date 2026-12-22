import type { Metadata } from "next";
import { PageShell } from "@/components/marketing/PageShell";
import PricingSelector from "@/components/marketing/PricingSelector";
import { pricingComparison, pricingPlans, marketplaceServices } from "@/lib/brand";
import Link from "next/link";
import { ShieldCheck, ArrowRight } from "lucide-react";

export const metadata: Metadata = {
  title: "Pricing Plans — Transparent Restaurant POS from ₹99/mo",
  description:
    "Explore transparent RestroNex pricing plans starting at ₹99/month. Includes Cloud POS billing, KOT/KDS, table QR ordering, recipe inventory, and WhatsApp tax invoices.",
  alternates: {
    canonical: "https://www.restronexpos.com/pricing",
  },
  openGraph: {
    title: "Transparent Restaurant POS Pricing | RestroNex",
    description:
      "Simple, honest SaaS pricing for Indian restaurants, cafes, and QSRs. Starter (₹99/mo), Growth (₹199/mo), Business (₹299/mo). 7-day money-back guarantee.",
    url: "https://www.restronexpos.com/pricing",
  },
};

export default function Pricing() {
  const starter = pricingPlans.find((p) => p.slug === "starter") || pricingPlans[0];
  const growth = pricingPlans.find((p) => p.slug === "growth") || pricingPlans[1];
  const business = pricingPlans.find((p) => p.slug === "business") || pricingPlans[2];

  return (
    <PageShell
      title="Transparent SaaS Pricing for Modern Restaurants"
      subtitle="Complete restaurant operating system — Cloud POS, recipe inventory, KOT/KDS, multi-outlet central management, and live reporting. Three straightforward plans."
      badge="Honest SaaS Pricing • INR • GST Compliant"
    >
      {/* Dynamic 3-Plan Selector */}
      <PricingSelector />

      {/* Feature Comparison Matrix */}
      <div className="mt-12 rounded-2xl border border-border bg-surface overflow-hidden shadow-sm">
        <div className="border-b border-border bg-surface-elevated px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-black text-foreground">Full Feature & Entitlements Comparison</h2>
            <p className="text-xs text-muted-foreground">
              Compare {starter.name} (₹{starter.priceMonthly}) vs {growth.name} (₹{growth.priceMonthly}) vs {business.name} (₹{business.priceMonthly})
            </p>
          </div>
          <Link
            href="/get-started"
            className="inline-flex items-center gap-1.5 self-start rounded-xl bg-primary px-4 py-1.5 text-xs font-bold text-primary-foreground hover:bg-primary-hover shadow-xs transition"
          >
            <span>Get Started</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-surface-secondary border-b border-border">
              <tr>
                <th className="text-left px-6 py-3.5 text-muted-foreground font-bold text-xs uppercase tracking-wider">Feature</th>
                {pricingComparison.headers.slice(1).map((h) => (
                  <th key={h} className="px-6 py-3.5 text-foreground font-black text-center text-sm">
                    {h}
                    {h === "Growth" && (
                      <span className="ml-2 rounded-full bg-primary/12 text-primary border border-border px-2 py-0.5 text-[11px] font-bold">
                        Most Popular
                      </span>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pricingComparison.rows.map((r) => (
                <tr key={r.feature} className="hover:bg-surface-elevated transition">
                  <td className="px-6 py-3.5 text-foreground font-medium text-xs sm:text-sm">{r.feature}</td>
                  {r.values.map((v, i) => (
                    <td key={i} className="px-6 py-3.5 text-center">
                      {v === true ? (
                        <span className="inline-flex h-5 w-5 rounded-full bg-primary/12 text-primary place-items-center justify-center text-xs font-bold mx-auto shrink-0">
                          ✓
                        </span>
                      ) : v === false ? (
                        <span className="inline-flex h-5 w-5 rounded-full bg-surface-secondary text-muted-foreground place-items-center justify-center text-xs font-bold mx-auto shrink-0">
                          —
                        </span>
                      ) : (
                        <span className="text-foreground font-semibold text-xs">{v}</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-surface-secondary border-t border-border px-6 py-4 flex flex-col sm:flex-row gap-3 justify-between items-center text-xs">
          <div className="text-muted-foreground flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" />
            <span>Server-side entitlement enforcement • Instant plan upgrade/downgrade • No hidden fees</span>
          </div>
          <Link href="/get-started" className="rounded-xl bg-primary px-5 py-2 font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs">
            Choose Your Plan & Get Started →
          </Link>
        </div>
      </div>

      {/* Module Overview */}
      <div className="mt-12">
        <div className="text-center mb-6">
          <span className="text-xs font-bold tracking-widest text-primary uppercase">Modular Architecture</span>
          <h3 className="text-xl font-bold text-foreground mt-1">Included Platform Capabilities</h3>
        </div>

        <div className="grid md:grid-cols-4 gap-4">
          {Object.entries(marketplaceServices).map(([k, services]) => (
            <div key={k} className="rounded-2xl border border-border bg-surface p-5 shadow-xs">
              <div className="text-xs font-bold tracking-wider text-primary uppercase">{k}</div>
              <ul className="mt-3 space-y-2 text-xs text-muted-foreground">
                {services.map((s) => (
                  <li key={s} className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                    <span className="text-foreground">{s}</span>
                  </li>
                ))}
              </ul>
              <Link href="/features" className="mt-4 inline-block text-xs font-semibold text-primary hover:underline transition">
                Explore {k} →
              </Link>
            </div>
          ))}
        </div>
      </div>

      {/* Bottom CTA Card */}
      <div className="mt-12 flex flex-col items-center">
        <div className="rounded-2xl border border-border bg-surface p-8 text-center max-w-3xl w-full space-y-4 shadow-sm">
          <h3 className="text-2xl font-black text-foreground">Ready to streamline your restaurant operations?</h3>
          <p className="text-sm text-muted-foreground max-w-xl mx-auto">
            Choose a plan tailored to your business scale. Complete billing, menu management, KDS, and inventory ready in 5 minutes.
          </p>
          <div className="pt-2 flex flex-wrap gap-3 justify-center items-center">
            <Link href="/get-started" className="rounded-xl bg-primary px-8 py-3 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs">
              Choose Plan & Get Started →
            </Link>
            <Link href="/sign-in" className="rounded-xl border border-border bg-surface-elevated px-6 py-3 text-sm font-semibold text-foreground hover:bg-surface-hover transition">
              Sign In to Existing Account
            </Link>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
