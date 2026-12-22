import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Your Own Branded Online Food Ordering",
  description: "Stop losing 25-30% commissions on repeat orders. Launch a branded direct ordering website with your custom domain, live delivery fleet integration, and ins... Built for Indian restaurants.",
  alternates: {
    canonical: "https://www.restronexpos.com/features/online-ordering",
  },
  openGraph: {
    title: "Your Own Branded Online Food Ordering | RestroNex",
    description: "Stop losing 25-30% commissions on repeat orders. Launch a branded direct ordering website with your custom domain, live delivery fleet integration, and ins... Built for Indian restaurants.",
    url: "https://www.restronexpos.com/features/online-ordering",
  },
};

import Navbar from "@/components/marketing/Navbar";
import Footer from "@/components/marketing/Footer";
import Link from "next/link";
import { Globe, Truck, DollarSign, Store } from "lucide-react";

export default function OnlineOrderingFeaturePage() {
  return (
    <>
      <Navbar />
      <main className="bg-surface-secondary text-foreground">
        {/* Hero */}
        <section className="bg-gradient-to-b from-primary/10 via-background to-surface text-foreground overflow-hidden py-16 lg:py-20 border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="grid lg:grid-cols-2 gap-10 items-center">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full bg-primary/12 border border-primary/30 px-3.5 py-1 text-xs font-bold text-primary">
                  <Globe className="h-3.5 w-3.5" /> 0% COMMISSION DIRECT ORDERING
                </div>
                <h1 className="mt-4 text-[38px] sm:text-[48px] font-black tracking-tight leading-[1.05] text-foreground">
                  Your Own Branded <br />
                  <span className="text-primary">Online Food Ordering</span>
                </h1>
                <p className="mt-4 text-base leading-7 text-muted-foreground max-w-xl">
                  Stop losing 25-30% commissions on repeat orders. Launch a branded direct ordering website with your custom domain, live delivery fleet integration, and instant POS sync.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Link href="/book-demo">
                    <button className="rounded-xl bg-primary px-7 py-3.5 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition-all shadow-xs">
                      Schedule Direct Ordering Demo →
                    </button>
                  </Link>
                  <Link href="/pricing">
                    <button className="rounded-xl border border-border bg-surface-elevated px-7 py-3.5 text-sm font-semibold text-foreground hover:bg-surface-hover transition-colors shadow-xs">
                      View Pricing
                    </button>
                  </Link>
                </div>
              </div>

              {/* Order Flow Showcase */}
              <div className="rounded-[24px] border border-border bg-surface p-6 shadow-sm">
                <div className="flex items-center justify-between border-b border-border pb-4">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-primary" />
                    <span className="text-xs font-bold text-foreground">orders.yourrestaurant.in</span>
                  </div>
                  <span className="text-xs font-bold text-primary bg-primary/12 px-2.5 py-1 rounded-full">Zero Commission</span>
                </div>

                <div className="mt-5 space-y-3">
                  <div className="rounded-xl bg-surface-secondary border border-border p-4 flex justify-between items-center text-xs">
                    <div>
                      <div className="font-bold text-foreground">Direct Order #4092 • Delivery</div>
                      <div className="text-muted-foreground text-[11px] mt-0.5">2x Butter Chicken Meal • 1x Garlic Naan</div>
                    </div>
                    <div className="text-right">
                      <div className="font-bold text-foreground text-sm">₹850</div>
                      <div className="text-[11px] text-primary font-medium">Prepaid via UPI</div>
                    </div>
                  </div>

                  <div className="rounded-xl bg-surface-secondary border border-border p-3.5 flex items-center justify-between text-xs text-foreground">
                    <div className="flex items-center gap-2">
                      <Truck className="h-4 w-4 text-primary" />
                      <span className="font-medium">Rider Assigned • Dunzo / Shadowfax</span>
                    </div>
                    <span className="text-primary font-bold">In Transit (14m)</span>
                  </div>
                </div>

                <div className="mt-4 rounded-xl bg-primary/12 border border-primary/30 p-3 text-xs text-primary flex items-center gap-2 font-medium">
                  <DollarSign className="h-4 w-4 text-primary shrink-0" />
                  <span>You saved ₹255 in aggregator commissions on this order</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Core Features */}
        <section className="py-16 sm:py-20 bg-surface-secondary">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-3xl mx-auto">
              <span className="text-xs font-bold uppercase tracking-widest text-primary">OWN YOUR CUSTOMER RELATIONSHIP</span>
              <h2 className="mt-2 text-3xl sm:text-4xl font-black text-foreground">Direct delivery storefront that synchronizes with your POS</h2>
            </div>

            <div className="mt-12 grid md:grid-cols-3 gap-6">
              <div className="rounded-2xl border border-border bg-surface p-6 shadow-xs">
                <div className="h-10 w-10 rounded-xl bg-primary/12 border border-primary/30 grid place-items-center text-primary shrink-0">
                  <Store className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-lg font-bold text-foreground">Custom Domain Storefront</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                  Connect your own domain or subdomain with your restaurant&apos;s branding, color scheme, banner promotions, and discount coupon codes.
                </p>
              </div>

              <div className="rounded-2xl border border-border bg-surface p-6 shadow-xs">
                <div className="h-10 w-10 rounded-xl bg-primary/12 border border-primary/30 grid place-items-center text-primary shrink-0">
                  <Truck className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-lg font-bold text-foreground">Fleet Dispatch Integrations</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                  Automatic rider dispatch through integrated logistics partners (Dunzo, Shadowfax, Porter) or manage your in-house delivery staff effortlessly.
                </p>
              </div>

              <div className="rounded-2xl border border-border bg-surface p-6 shadow-xs">
                <div className="h-10 w-10 rounded-xl bg-primary/12 border border-primary/30 grid place-items-center text-primary shrink-0">
                  <DollarSign className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-lg font-bold text-foreground">Direct Bank Settlements</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                  Payments settle directly to your restaurant bank account via Razorpay without waiting for weekly aggregator payout cycles.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="bg-primary/12 border-t border-border text-foreground py-16">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8 text-center">
            <h2 className="text-2xl sm:text-3xl font-black text-foreground">Take control of your online delivery business</h2>
            <div className="mt-6 flex justify-center gap-3">
              <Link href="/sign-up" className="rounded-xl bg-primary px-7 py-3 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs">
                Launch Your Ordering Site →
              </Link>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
