import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "High-Speed 3-Second Billing for QSRs",
  description: "Clear long counter lines in seconds with rapid keyboard shortcuts, barcode scanner support, dual-screen customer displays, automated token number calling, ... Built for Indian restaurants.",
  alternates: {
    canonical: "https://www.restronexpos.com/solutions/qsr",
  },
  openGraph: {
    title: "High-Speed 3-Second Billing for QSRs | RestroNex",
    description: "Clear long counter lines in seconds with rapid keyboard shortcuts, barcode scanner support, dual-screen customer displays, automated token number calling, ... Built for Indian restaurants.",
    url: "https://www.restronexpos.com/solutions/qsr",
  },
};

import Navbar from "@/components/marketing/Navbar";
import Footer from "@/components/marketing/Footer";
import Link from "next/link";
import { Zap } from "lucide-react";

export default function QsrSolutionPage() {
  return (
    <>
      <Navbar />
      <main className="bg-surface-secondary text-foreground">
        <section className="bg-gradient-to-b from-primary/10 via-background to-surface text-foreground py-16 lg:py-20 border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="grid lg:grid-cols-2 gap-10 items-center">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full bg-primary/12 border border-primary/30 px-3.5 py-1 text-xs font-bold text-primary">
                  <Zap className="h-3.5 w-3.5" /> QUICK SERVICE RESTAURANTS
                </div>
                <h1 className="mt-4 text-[38px] sm:text-[48px] font-black tracking-tight leading-[1.05] text-foreground">
                  High-Speed 3-Second <br />
                  <span className="text-primary">Billing for QSRs</span>
                </h1>
                <p className="mt-4 text-base leading-7 text-muted-foreground max-w-xl">
                  Clear long counter lines in seconds with rapid keyboard shortcuts, barcode scanner support, dual-screen customer displays, automated token number calling, and combo meal upsells.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Link href="/book-demo" className="rounded-xl bg-primary px-7 py-3.5 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs">
                    Schedule QSR Demo →
                  </Link>
                  <Link href="/pricing" className="rounded-xl border border-border bg-surface-elevated px-7 py-3.5 text-sm font-semibold text-foreground hover:bg-surface-hover transition shadow-xs">
                    Pricing Plans
                  </Link>
                </div>
              </div>

              <div className="rounded-[24px] border border-border bg-surface p-6 shadow-sm">
                <div className="text-center p-5 bg-surface-secondary rounded-2xl border border-border">
                  <div className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Token Queue Display</div>
                  <div className="mt-4 grid grid-cols-2 gap-4">
                    <div className="p-4 bg-warning/10 border border-warning/30 rounded-xl">
                      <div className="text-[11px] font-bold text-warning">PREPARING</div>
                      <div className="text-2xl font-black text-warning mt-1">#142, #144</div>
                    </div>
                    <div className="p-4 bg-primary/12 border border-primary/30 rounded-xl">
                      <div className="text-[11px] font-bold text-primary">NOW READY</div>
                      <div className="text-2xl font-black text-primary mt-1">#140, #141</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="py-16 sm:py-20 bg-surface-secondary">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <h2 className="text-3xl font-black text-center text-foreground">Engineered for extreme volume during peak lunch & dinner rush</h2>
            <div className="mt-12 grid md:grid-cols-3 gap-6">
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Rapid 3-Click Checkout</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                  Preset cash denominations and dynamic UPI QR code generation on the counter screen eliminate change delays.
                </p>
              </div>
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Token Pickup Management</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                  Auto-increment token numbers printed on receipts and broadcast to overhead TV displays when bumped on KDS.
                </p>
              </div>
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Combo & Meal Deals</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
                  Burger + Fries + Drink bundles with automatic ingredient inventory deduction for each combo choice.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
