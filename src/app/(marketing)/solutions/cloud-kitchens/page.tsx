import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Multi-Brand Virtual Kitchen Consolidation POS",
  description: "Run 8 brands from a single kitchen space. Receive Swiggy, Zomato, and Direct orders on one screen, route tickets to dedicated prep lines, and share central... Built for Indian restaurants.",
  alternates: {
    canonical: "https://www.restronexpos.com/solutions/cloud-kitchens",
  },
  openGraph: {
    title: "Multi-Brand Virtual Kitchen Consolidation POS | RestroNex",
    description: "Run 8 brands from a single kitchen space. Receive Swiggy, Zomato, and Direct orders on one screen, route tickets to dedicated prep lines, and share central... Built for Indian restaurants.",
    url: "https://www.restronexpos.com/solutions/cloud-kitchens",
  },
};

import Navbar from "@/components/marketing/Navbar";
import Footer from "@/components/marketing/Footer";
import Link from "next/link";
import { Cloud } from "lucide-react";

export default function CloudKitchensSolutionPage() {
  return (
    <>
      <Navbar />
      <main className="bg-surface-secondary text-foreground">
        <section className="bg-gradient-to-b from-primary/10 via-background to-surface text-foreground py-16 lg:py-20 border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="grid lg:grid-cols-2 gap-10 items-center">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full bg-primary/12 border border-primary/30 px-3.5 py-1 text-xs font-bold text-primary">
                  <Cloud className="h-3.5 w-3.5" /> CLOUD & GHOST KITCHENS
                </div>
                <h1 className="mt-4 text-[38px] sm:text-[48px] font-black tracking-tight leading-[1.05] text-foreground">
                  Multi-Brand Virtual Kitchen <br />
                  <span className="text-primary">Consolidation POS</span>
                </h1>
                <p className="mt-4 text-base leading-7 text-muted-foreground max-w-xl">
                  Run 8 brands from a single kitchen space. Receive Swiggy, Zomato, and Direct orders on one screen, route tickets to dedicated prep lines, and share central bulk raw ingredients.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Link href="/book-demo" className="rounded-xl bg-primary px-7 py-3.5 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs">
                    Schedule Cloud Kitchen Demo →
                  </Link>
                  <Link href="/pricing" className="rounded-xl border border-border bg-surface-elevated px-7 py-3.5 text-sm font-semibold text-foreground hover:bg-surface-hover transition shadow-xs">
                    Pricing Plans
                  </Link>
                </div>
              </div>

              <div className="rounded-[24px] border border-border bg-surface p-6 shadow-sm">
                <div className="text-xs font-bold text-primary uppercase tracking-wider">Unified Multi-Brand Screen</div>
                <div className="mt-4 space-y-3 text-xs">
                  <div className="p-4 bg-surface-secondary rounded-xl border border-border flex justify-between items-center">
                    <div>
                      <span className="px-2 py-0.5 rounded bg-warning/15 text-warning font-bold text-[11px]">Brand: Biryani Central</span>
                      <div className="font-bold text-foreground mt-1 text-sm">2x Murgh Dum Biryani</div>
                    </div>
                    <span className="text-muted-foreground text-[11px] font-medium">Swiggy (Rider in 8m)</span>
                  </div>
                  <div className="p-4 bg-surface-secondary rounded-xl border border-border flex justify-between items-center">
                    <div>
                      <span className="px-2 py-0.5 rounded bg-destructive/15 text-destructive font-bold text-[11px]">Brand: Burger Co.</span>
                      <div className="font-bold text-foreground mt-1 text-sm">1x Double Smash Cheeseburger</div>
                    </div>
                    <span className="text-muted-foreground text-[11px] font-medium">Zomato (Prep line 2)</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="py-16 sm:py-20 bg-surface-secondary">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <h2 className="text-3xl font-black text-center text-foreground">Virtual kitchen command tools</h2>
            <div className="mt-12 grid md:grid-cols-3 gap-6">
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Single KDS for All Brands</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">Chefs prep food without jumping between different tablets or printer rolls for each virtual restaurant.</p>
              </div>
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Shared Raw Stock BOM</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">Onions, cooking oil, and chicken inventory deduct from one shared pantry regardless of which brand was ordered.</p>
              </div>
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Auto Food Item 86 (Sold-Out)</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">When an ingredient runs out, auto-mark items across all aggregators simultaneously in one click.</p>
              </div>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
