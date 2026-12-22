import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Turn First-Time Guests Into Regular Customers",
  description: "Build brand loyalty with automated guest profiling, points-per-rupee rewards, tiered cashback programs, and SMS/WhatsApp win-back campaigns directly tied t... Built for Indian restaurants.",
  alternates: {
    canonical: "https://www.restronexpos.com/features/crm-loyalty",
  },
  openGraph: {
    title: "Turn First-Time Guests Into Regular Customers | RestroNex",
    description: "Build brand loyalty with automated guest profiling, points-per-rupee rewards, tiered cashback programs, and SMS/WhatsApp win-back campaigns directly tied t... Built for Indian restaurants.",
    url: "https://www.restronexpos.com/features/crm-loyalty",
  },
};

import Navbar from "@/components/marketing/Navbar";
import Footer from "@/components/marketing/Footer";
import Link from "next/link";
import { Award, Gift, TrendingUp, HeartHandshake } from "lucide-react";

export default function CrmLoyaltyFeaturePage() {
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
                  <Award className="h-3.5 w-3.5" /> RESTAURANT CRM & REWARDS
                </div>
                <h1 className="mt-4 text-[38px] sm:text-[48px] font-black tracking-tight leading-[1.05] text-foreground">
                  Turn First-Time Guests <br />
                  <span className="text-primary">Into Regular Customers</span>
                </h1>
                <p className="mt-4 text-base leading-7 text-muted-foreground max-w-xl">
                  Build brand loyalty with automated guest profiling, points-per-rupee rewards, tiered cashback programs, and SMS/WhatsApp win-back campaigns directly tied to billing history.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Link href="/book-demo">
                    <button className="rounded-xl bg-primary px-7 py-3.5 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition-all shadow-xs">
                      Schedule CRM Walkthrough →
                    </button>
                  </Link>
                  <Link href="/pricing">
                    <button className="rounded-xl border border-border bg-surface-elevated px-7 py-3.5 text-sm font-semibold text-foreground hover:bg-surface-hover transition-colors shadow-xs">
                      View Pricing
                    </button>
                  </Link>
                </div>
              </div>

              {/* Customer Profile Card Preview */}
              <div className="rounded-[24px] border border-border bg-surface p-6 shadow-sm">
                <div className="flex items-center justify-between border-b border-border pb-4">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-full bg-primary grid place-items-center text-primary-foreground font-black text-sm shrink-0">
                      AP
                    </div>
                    <div>
                      <div className="text-sm font-bold text-foreground">Ananya Patel</div>
                      <div className="text-xs text-muted-foreground">+91 98201 44321 • Platinum VIP</div>
                    </div>
                  </div>
                  <span className="rounded-full bg-primary/12 text-primary border border-primary/30 px-3 py-1 text-xs font-bold">
                    840 Points
                  </span>
                </div>

                <div className="mt-5 grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-xl bg-surface-secondary border border-border p-3">
                    <div className="text-[11px] font-semibold text-muted-foreground">Visits</div>
                    <div className="text-base font-black text-foreground mt-0.5">14</div>
                  </div>
                  <div className="rounded-xl bg-primary/12 border border-primary/30 p-3">
                    <div className="text-[11px] font-semibold text-primary">Total Spent</div>
                    <div className="text-base font-black text-foreground mt-0.5">₹28,450</div>
                  </div>
                  <div className="rounded-xl bg-surface-secondary border border-border p-3">
                    <div className="text-[11px] font-semibold text-muted-foreground">Avg Ticket</div>
                    <div className="text-base font-black text-foreground mt-0.5">₹2,032</div>
                  </div>
                </div>

                <div className="mt-4 rounded-xl bg-surface-secondary border border-border p-3.5">
                  <div className="text-xs font-bold text-foreground">Favorites & Dietary Notes</div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <span className="rounded-md bg-surface border border-border px-2.5 py-1 text-[11px] font-medium text-foreground">Truffle Pizza</span>
                    <span className="rounded-md bg-surface border border-border px-2.5 py-1 text-[11px] font-medium text-foreground">Iced Americano</span>
                    <span className="rounded-md bg-destructive/10 text-destructive border border-destructive/30 px-2.5 py-1 text-[11px] font-medium">Nut Allergy</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Core Pillars */}
        <section className="py-16 sm:py-20 bg-surface-secondary">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-3xl mx-auto">
              <span className="text-xs font-bold uppercase tracking-widest text-primary">REPEAT SALES ENGINE</span>
              <h2 className="mt-2 text-3xl sm:text-4xl font-black text-foreground">Zero-friction customer capture right at billing</h2>
              <p className="mt-3 text-sm sm:text-base text-muted-foreground">
                Phone-number unique CRM per tenant prevents duplicate records and tracks guest preferences across all your outlets.
              </p>
            </div>

            <div className="mt-12 grid md:grid-cols-3 gap-6">
              <div className="rounded-2xl border border-border bg-surface p-6 shadow-xs">
                <div className="h-10 w-10 rounded-xl bg-primary/12 border border-primary/30 grid place-items-center text-primary shrink-0">
                  <Gift className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-lg font-bold text-foreground">Custom Loyalty Rules</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                  Earn points on total bill amount or specific categories. Set point redemption limits, expiration rules, and tier upgrades (Silver, Gold, Platinum).
                </p>
              </div>

              <div className="rounded-2xl border border-border bg-surface p-6 shadow-xs">
                <div className="h-10 w-10 rounded-xl bg-primary/12 border border-primary/30 grid place-items-center text-primary shrink-0">
                  <TrendingUp className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-lg font-bold text-foreground">RFM Customer Segmentation</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                  Automatically categorize guests by Recency, Frequency, and Monetary spend. Target &quot;Dormant VIPs&quot; who haven&apos;t visited in 30 days with special offers.
                </p>
              </div>

              <div className="rounded-2xl border border-border bg-surface p-6 shadow-xs">
                <div className="h-10 w-10 rounded-xl bg-primary/12 border border-primary/30 grid place-items-center text-primary shrink-0">
                  <HeartHandshake className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-lg font-bold text-foreground">Central Chain CRM</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                  Points earned at your Indiranagar outlet can be redeemed at your Koramangala outlet. True multi-outlet loyalty synchronization with fraud safeguards.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="bg-primary/12 border-t border-border text-foreground py-16">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8 text-center">
            <h2 className="text-2xl sm:text-3xl font-black text-foreground">Build a loyal community around your food</h2>
            <p className="mt-2 text-sm text-muted-foreground max-w-xl mx-auto">Start capturing customer profiles and rewarding loyalty on every bill.</p>
            <div className="mt-6 flex justify-center gap-3">
              <Link href="/sign-up" className="rounded-xl bg-primary px-7 py-3 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs">
                Get Started Today →
              </Link>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
