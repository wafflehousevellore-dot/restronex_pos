"use client";

import { Check, ArrowRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { pricingPlans } from "@/lib/brand";
import { formatINR } from "@/lib/money";
import Link from "next/link";

/**
 * RestroNex-adapted Boxly pricing
 * Re-uses Boxly's corner-bracket + featured border layout
 * on the shared RestroNex design tokens.
 */
export default function BoxlyPricingRestroNex() {
  return (
    <div className="bg-surface-secondary px-4 py-16 text-foreground">
      <div className="mx-auto max-w-6xl border border-border bg-surface rounded-2xl overflow-hidden shadow-xs py-12 sm:py-16">
        {/* Header */}
        <div className="mb-10 grid grid-cols-1 items-center gap-6 px-6 md:grid-cols-12 md:px-10">
          <div className="md:col-span-8">
            <p className="mb-4 w-fit rounded-full border border-primary/30 bg-primary/12 px-3.5 py-1 text-xs font-semibold tracking-wide text-primary">
              SIMPLE, SCALABLE PRICING
            </p>
            <h2 className="text-3xl font-black tracking-tight text-foreground md:text-5xl">
              Plans that fit your{" "}
              <span className="text-muted-foreground">restaurant</span>
            </h2>
            <p className="mt-3 text-sm text-muted-foreground max-w-xl">
              Monthly or annual. Trials, outlet limits, Razorpay verified. Start on Starter, scale to Enterprise without migration.
            </p>
          </div>
          <div className="md:col-span-4 md:mt-auto">
            <p className="text-muted-foreground text-sm">
              <span className="text-foreground font-semibold">Simple pricing</span> with POS, inventory, KOT/KDS and multi-outlet growth baked in.
            </p>
            <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
              <Sparkles className="h-3.5 w-3.5 text-primary" /> Trusted by 2,400+ restaurants across India
            </div>
          </div>
        </div>

        <div className="grid md:grid-cols-3 gap-0 border-t border-border">
          {pricingPlans.map((plan) => {
            const featured = plan.highlighted;
            return (
              <div key={plan.slug} className="relative flex flex-col">
                <div
                  className={`relative flex h-full flex-col ${
                    featured
                      ? "border-2 border-primary bg-primary/12 z-10 sm:-my-2 rounded-2xl shadow-md"
                      : "border border-border bg-surface md:border-x-0 md:border-y"
                  }`}
                >
                  {/* Title block */}
                  <div className="relative mb-6 border-b border-border p-6">
                    <h3 className={`mb-2 text-xl font-black tracking-tight ${featured ? "text-primary" : "text-foreground"}`}>
                      {plan.name.toUpperCase()}
                    </h3>
                    <p className="text-sm text-muted-foreground">{plan.tagline}</p>
                    {featured && (
                      <div className="absolute top-4 right-4 rounded-full bg-primary px-3 py-1 text-[11px] font-bold text-primary-foreground tracking-wide">
                        MOST POPULAR
                      </div>
                    )}
                  </div>

                  <div className="mb-6 px-6">
                    <div className="flex items-baseline gap-2">
                      <span className="text-4xl font-black tracking-tight text-foreground">{formatINR(plan.priceMonthly * 100)}</span>
                      <span className="text-sm text-muted-foreground">/month</span>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {formatINR(plan.priceAnnual * 100)}/year • Save 16% • {plan.maxOutlets} outlets • {plan.maxUsers} staff
                    </div>
                  </div>

                  <div className="mb-8 flex-1 px-6">
                    <p className="mb-4 text-xs font-bold tracking-wide text-foreground">WHAT&apos;S INCLUDED:</p>
                    <ul className="mb-6 space-y-3">
                      {plan.features.map((f) => (
                        <li key={f} className="flex items-start gap-3">
                          <Check className={`mt-0.5 h-5 w-5 shrink-0 ${featured ? "text-primary" : "text-muted-foreground"}`} />
                          <span className="text-sm text-muted-foreground">{f}</span>
                        </li>
                      ))}
                    </ul>
                    <Link href={plan.cta === "Contact Sales" ? "/contact" : "/sign-up"}>
                      <Button
                        className={`w-full gap-2 rounded-full py-6 text-sm font-bold shadow-xs transition ${
                          featured
                            ? "bg-primary text-primary-foreground hover:bg-primary-hover"
                            : "bg-surface-elevated text-foreground hover:bg-surface-hover"
                        }`}
                      >
                        {plan.cta.toUpperCase()} <ArrowRight className="h-4 w-4" />
                      </Button>
                    </Link>
                    <p className="mt-3 text-center text-[11px] text-muted-foreground">Server-enforced limits • Razorpay verified</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
