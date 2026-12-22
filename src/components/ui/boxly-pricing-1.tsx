"use client";

import { Check, ArrowRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

interface PricingTier {
  name: string;
  price: string;
  description: string;
  features: string[];
  cta: string;
  featured?: boolean;
}

const tiers: PricingTier[] = [
  {
    name: "FREE",
    price: "$0",
    description: "Start exploring and organizing your projects with essential tools.",
    features: [
      "Access to essential workspace features",
      "Upload files up to 50MB",
      "Real-time notifications",
      "Single-user setup",
    ],
    cta: "GET STARTED FOR FREE",
  },
  {
    name: "PRO",
    price: "$299",
    description: "Unlock advanced collaboration tools and priority performance.",
    features: [
      "Unlimited customizable boards",
      "Smart activity feeds and history",
      "Upload files up to 1GB",
      "Instant push notifications",
      "Shared workspaces for small teams",
    ],
    cta: "UPGRADE TO PRO",
    featured: true,
  },
  {
    name: "ENTERPRISE",
    price: "CUSTOM",
    description: "Custom plans tailored to large organizations with complex needs.",
    features: [
      "Unlimited workspace scaling",
      "Smart automations and reporting",
      "Unlimited file uploads",
      "Enterprise security and controls",
      "Dedicated account management",
      "Custom SLA agreements",
    ],
    cta: "CONTACT US",
  },
];

export default function PricingSection() {
  return (
    <div className="min-h-screen bg-background px-4 text-foreground">
      <div className="mx-auto max-w-6xl py-16 sm:py-20">
        <div className="mb-10 grid grid-cols-1 items-center gap-6 px-4 md:grid-cols-12 md:px-10">
          <div className="md:col-span-8">
            <p className="mb-4 w-fit rounded-full border border-primary/30 bg-primary/12 px-3.5 py-1 text-xs font-semibold tracking-wide text-primary">
              SIMPLE, SCALABLE PRICING
            </p>
            <h2 className="text-3xl font-black tracking-tight text-foreground md:text-5xl">
              Plans that fit your <span className="text-muted-foreground">growth</span>
            </h2>
            <p className="mt-3 text-sm text-muted-foreground max-w-xl">
              Transparent tiers tailored for modern SaaS and dining operations.
            </p>
          </div>
          <div className="md:col-span-4 md:mt-auto">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Sparkles className="h-3.5 w-3.5 text-primary" /> Trusted by industry leaders
            </div>
          </div>
        </div>

        <div className="grid md:grid-cols-3 gap-6">
          {tiers.map((tier) => (
            <div
              key={tier.name}
              className={`rounded-2xl border p-6 flex flex-col justify-between ${
                tier.featured
                  ? "border-2 border-primary bg-primary/12 shadow-md"
                  : "border-border bg-surface shadow-xs"
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <h3 className={`text-xl font-black ${tier.featured ? "text-primary" : "text-foreground"}`}>
                    {tier.name}
                  </h3>
                  {tier.featured && (
                    <span className="rounded-full bg-primary text-primary-foreground text-[11px] font-bold px-2.5 py-0.5">
                      POPULAR
                    </span>
                  )}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{tier.description}</p>
                <div className="mt-4 text-3xl font-black text-foreground">{tier.price}</div>
                <ul className="mt-6 space-y-2.5 text-xs text-muted-foreground">
                  {tier.features.map((f) => (
                    <li key={f} className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-primary shrink-0" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <Button
                className={`mt-8 w-full rounded-full py-5 text-xs font-bold ${
                  tier.featured
                    ? "bg-primary hover:bg-primary-hover text-primary-foreground"
                    : "bg-surface-elevated hover:bg-surface-hover text-foreground"
                }`}
              >
                {tier.cta} <ArrowRight className="h-3.5 w-3.5 ml-1" />
              </Button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
