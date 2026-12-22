import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Central Head Office Command & Control",
  description: "Manage 5 to 500 outlets from a single master dashboard. Push central recipes, standardize menu pricing with outlet overrides, track chain-wide food costs, ... Built for Indian restaurants.",
  alternates: {
    canonical: "https://www.restronexpos.com/features/head-office",
  },
  openGraph: {
    title: "Central Head Office Command & Control | RestroNex",
    description: "Manage 5 to 500 outlets from a single master dashboard. Push central recipes, standardize menu pricing with outlet overrides, track chain-wide food costs, ... Built for Indian restaurants.",
    url: "https://www.restronexpos.com/features/head-office",
  },
};

import Navbar from "@/components/marketing/Navbar";
import Footer from "@/components/marketing/Footer";
import Link from "next/link";
import { Building2, Layers, BarChart3, RefreshCw } from "lucide-react";

export default function HeadOfficeFeaturePage() {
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
                  <Building2 className="h-3.5 w-3.5" /> ENTERPRISE CHAIN MANAGEMENT
                </div>
                <h1 className="mt-4 text-[38px] sm:text-[48px] font-black tracking-tight leading-[1.05] text-foreground">
                  Central Head Office <br />
                  <span className="text-primary">Command & Control</span>
                </h1>
                <p className="mt-4 text-base leading-7 text-muted-foreground max-w-xl">
                  Manage 5 to 500 outlets from a single master dashboard. Push central recipes, standardize menu pricing with outlet overrides, track chain-wide food costs, and prevent shrinkage.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Link href="/book-demo">
                    <button className="rounded-xl bg-primary px-7 py-3.5 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition-all shadow-xs">
                      Schedule Enterprise Demo →
                    </button>
                  </Link>
                  <Link href="/pricing">
                    <button className="rounded-xl border border-border bg-surface-elevated px-7 py-3.5 text-sm font-semibold text-foreground hover:bg-surface-hover transition-colors shadow-xs">
                      View Pricing
                    </button>
                  </Link>
                </div>
              </div>

              {/* Head Office Dashboard Preview */}
              <div className="rounded-[24px] border border-border bg-surface p-6 shadow-sm">
                <div className="flex items-center justify-between border-b border-border pb-4">
                  <div className="flex items-center gap-2">
                    <Building2 className="h-4 w-4 text-primary" />
                    <span className="text-xs font-bold text-foreground uppercase tracking-wider">Chain Consolidated View • 12 Outlets</span>
                  </div>
                  <span className="rounded-full bg-primary/12 text-primary border border-primary/30 px-2.5 py-0.5 text-[11px] font-bold">
                    Live Synced
                  </span>
                </div>

                <div className="mt-5 grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-surface-secondary border border-border p-4">
                    <div className="text-[11px] font-semibold text-muted-foreground">Total Chain Revenue (Today)</div>
                    <div className="text-xl font-black text-foreground mt-1">₹4,82,900</div>
                    <div className="text-[11px] text-primary font-medium mt-1">↑ 14.2% vs yesterday</div>
                  </div>
                  <div className="rounded-xl bg-surface-secondary border border-border p-4">
                    <div className="text-[11px] font-semibold text-muted-foreground">Central Kitchen Stock</div>
                    <div className="text-xl font-black text-foreground mt-1">94% Optimum</div>
                    <div className="text-[11px] text-muted-foreground mt-1">4 transfers dispatched</div>
                  </div>
                </div>

                <div className="mt-4 rounded-xl bg-surface-secondary border border-border p-3.5">
                  <div className="flex justify-between text-xs text-muted-foreground font-semibold mb-2">
                    <span>Outlet Performance</span>
                    <span>Sales</span>
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between text-foreground">
                      <span>1. Koramangala Flagship</span>
                      <span className="font-bold text-foreground">₹84,200</span>
                    </div>
                    <div className="flex justify-between text-foreground">
                      <span>2. Indiranagar Bistro</span>
                      <span className="font-bold text-foreground">₹72,400</span>
                    </div>
                    <div className="flex justify-between text-foreground">
                      <span>3. Whitefield Cloud Kitchen</span>
                      <span className="font-bold text-foreground">₹58,100</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Pillars */}
        <section className="py-16 sm:py-20 bg-surface-secondary">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-3xl mx-auto">
              <span className="text-xs font-bold uppercase tracking-widest text-primary">CENTRALIZED GOVERNANCE</span>
              <h2 className="mt-2 text-3xl sm:text-4xl font-black text-foreground">Standardize your restaurant chain operations</h2>
            </div>

            <div className="mt-12 grid md:grid-cols-3 gap-6">
              <div className="rounded-2xl border border-border bg-surface p-6 shadow-xs">
                <div className="h-10 w-10 rounded-xl bg-primary/12 border border-primary/30 grid place-items-center text-primary shrink-0">
                  <RefreshCw className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-lg font-bold text-foreground">1-Click Menu Distribution</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                  Update item descriptions, add seasonal dishes, or adjust prices centrally and push updates to all outlets in seconds with preview and rollback audits.
                </p>
              </div>

              <div className="rounded-2xl border border-border bg-surface p-6 shadow-xs">
                <div className="h-10 w-10 rounded-xl bg-primary/12 border border-primary/30 grid place-items-center text-primary shrink-0">
                  <BarChart3 className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-lg font-bold text-foreground">Chain-Wide Analytics</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                  Compare outlet sales side-by-side, benchmark food costs, monitor cashier discount frequencies, and identify your most profitable franchise partners.
                </p>
              </div>

              <div className="rounded-2xl border border-border bg-surface p-6 shadow-xs">
                <div className="h-10 w-10 rounded-xl bg-primary/12 border border-primary/30 grid place-items-center text-primary shrink-0">
                  <Layers className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-lg font-bold text-foreground">Central Kitchen & Transfers</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                  Generate bulk Goods Issue Notes (GIN) and track inter-outlet raw material transfers with automatic transit inventory valuation.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="bg-primary/12 border-t border-border text-foreground py-16">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8 text-center">
            <h2 className="text-2xl sm:text-3xl font-black text-foreground">Scale your restaurant brand effortlessly</h2>
            <div className="mt-6 flex justify-center gap-3">
              <Link href="/book-demo" className="rounded-xl bg-primary px-7 py-3 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs">
                Talk to Enterprise Specialist →
              </Link>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
