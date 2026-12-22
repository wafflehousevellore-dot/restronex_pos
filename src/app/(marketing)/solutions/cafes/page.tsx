import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Designed for Fast-Paced Cafes & Roasteries",
  description: "Speed through the morning coffee rush with 3-second billing, barista KDS screen routing, milk & syrup modifier tracking, and repeat customer loyalty reward... Built for Indian restaurants.",
  alternates: {
    canonical: "https://www.restronexpos.com/solutions/cafes",
  },
  openGraph: {
    title: "Designed for Fast-Paced Cafes & Roasteries | RestroNex",
    description: "Speed through the morning coffee rush with 3-second billing, barista KDS screen routing, milk & syrup modifier tracking, and repeat customer loyalty reward... Built for Indian restaurants.",
    url: "https://www.restronexpos.com/solutions/cafes",
  },
};

import Navbar from "@/components/marketing/Navbar";
import Footer from "@/components/marketing/Footer";
import Link from "next/link";
import { Coffee } from "lucide-react";

export default function CafesSolutionPage() {
  return (
    <>
      <Navbar />
      <main className="bg-surface-secondary text-foreground">
        <section className="bg-gradient-to-b from-primary/10 via-background to-surface text-foreground py-16 lg:py-20 border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="grid lg:grid-cols-2 gap-10 items-center">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full bg-primary/12 border border-primary/30 px-3.5 py-1 text-xs font-bold text-primary">
                  <Coffee className="h-3.5 w-3.5" /> CAFE & COFFEE SHOP POS
                </div>
                <h1 className="mt-4 text-[38px] sm:text-[48px] font-black tracking-tight leading-[1.05] text-foreground">
                  Designed for Fast-Paced <br />
                  <span className="text-primary">Cafes & Roasteries</span>
                </h1>
                <p className="mt-4 text-base leading-7 text-muted-foreground max-w-xl">
                  Speed through the morning coffee rush with 3-second billing, barista KDS screen routing, milk & syrup modifier tracking, and repeat customer loyalty rewards.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Link href="/book-demo" className="rounded-xl bg-primary px-7 py-3.5 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs">
                    Schedule Cafe Demo →
                  </Link>
                  <Link href="/pricing" className="rounded-xl border border-border bg-surface-elevated px-7 py-3.5 text-sm font-semibold text-foreground hover:bg-surface-hover transition shadow-xs">
                    Pricing Plans
                  </Link>
                </div>
              </div>

              <div className="rounded-[24px] border border-border bg-surface p-6 shadow-sm">
                <div className="text-xs font-bold text-primary uppercase tracking-wider">Barista Station KOT</div>
                <div className="mt-4 space-y-3 text-xs">
                  <div className="p-4 bg-surface-secondary rounded-xl border border-border flex justify-between items-center">
                    <div>
                      <div className="font-bold text-foreground text-sm">Oat Milk Cortado (Large)</div>
                      <div className="text-muted-foreground text-[11px] mt-0.5">+ Extra Shot • Sugar-Free Vanilla</div>
                    </div>
                    <span className="bg-primary/12 text-primary font-bold px-2.5 py-1 rounded-full text-[11px]">Brewing</span>
                  </div>
                  <div className="p-4 bg-surface-secondary rounded-xl border border-border flex justify-between items-center">
                    <div>
                      <div className="font-bold text-foreground text-sm">Avocado Sourdough Toast</div>
                      <div className="text-muted-foreground text-[11px] mt-0.5">Poached Egg • Microgreens</div>
                    </div>
                    <span className="bg-warning/10 text-warning border border-warning/30 font-bold px-2.5 py-1 rounded-full text-[11px]">Kitchen (4m)</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="py-16 sm:py-20 bg-surface-secondary">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <h2 className="text-3xl font-black text-center text-foreground">Why top roasteries and specialty cafes choose RestroNex</h2>
            <div className="mt-12 grid md:grid-cols-3 gap-6">
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Custom Modifiers Matrix</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">Almond milk, soy, oat, decaf, syrups, temperatures — seamless custom drink builder with ingredient auto-deduct.</p>
              </div>
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Coffee Card Loyalty</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">Digital &quot;Buy 9 Get 10th Free&quot; coffee stamp card stored directly on customer phone numbers.</p>
              </div>
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Quick-Touch Takeaway Counter</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">Rapid touchscreen keypad designed for high-throughput takeaway cash & UPI queues.</p>
              </div>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
