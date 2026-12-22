import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sophisticated Service For Fine-Dine Restaurants",
  description: "Deliver five-star hospitality with multi-course firing (Appetizer → Entree → Dessert), tableside sommelier wine notes, guest preference tagging, and split ... Built for Indian restaurants.",
  alternates: {
    canonical: "https://www.restronexpos.com/solutions/fine-dine",
  },
  openGraph: {
    title: "Sophisticated Service For Fine-Dine Restaurants | RestroNex",
    description: "Deliver five-star hospitality with multi-course firing (Appetizer → Entree → Dessert), tableside sommelier wine notes, guest preference tagging, and split ... Built for Indian restaurants.",
    url: "https://www.restronexpos.com/solutions/fine-dine",
  },
};

import Navbar from "@/components/marketing/Navbar";
import Footer from "@/components/marketing/Footer";
import Link from "next/link";
import { UtensilsCrossed } from "lucide-react";

export default function FineDineSolutionPage() {
  return (
    <>
      <Navbar />
      <main className="bg-surface-secondary text-foreground">
        <section className="bg-gradient-to-b from-primary/10 via-background to-surface text-foreground py-16 lg:py-20 border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="grid lg:grid-cols-2 gap-10 items-center">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full bg-primary/12 border border-primary/30 px-3.5 py-1 text-xs font-bold text-primary">
                  <UtensilsCrossed className="h-3.5 w-3.5" /> FINE DINING & BISTROS
                </div>
                <h1 className="mt-4 text-[38px] sm:text-[48px] font-black tracking-tight leading-[1.05] text-foreground">
                  Sophisticated Service <br />
                  <span className="text-primary">For Fine-Dine Restaurants</span>
                </h1>
                <p className="mt-4 text-base leading-7 text-muted-foreground max-w-xl">
                  Deliver five-star hospitality with multi-course firing (Appetizer → Entree → Dessert), tableside sommelier wine notes, guest preference tagging, and split billing by seat.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Link href="/book-demo" className="rounded-xl bg-primary px-7 py-3.5 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs">
                    Schedule Fine-Dine Demo →
                  </Link>
                  <Link href="/pricing" className="rounded-xl border border-border bg-surface-elevated px-7 py-3.5 text-sm font-semibold text-foreground hover:bg-surface-hover transition shadow-xs">
                    Pricing Plans
                  </Link>
                </div>
              </div>

              <div className="rounded-[24px] border border-border bg-surface p-6 shadow-sm">
                <div className="flex justify-between items-center text-xs font-bold text-primary">
                  <span>COURSE MANAGEMENT • TABLE 7</span>
                  <span className="bg-primary/12 border border-primary/30 px-2.5 py-0.5 rounded-full text-primary">4 Guests</span>
                </div>
                <div className="mt-4 space-y-3 text-xs">
                  <div className="p-4 bg-surface-secondary rounded-xl border border-border flex justify-between items-center">
                    <div>
                      <div className="font-bold text-foreground text-sm">Course 1: Truffle Carpaccio</div>
                      <div className="text-muted-foreground text-[11px] mt-0.5">Fired at 8:15 PM</div>
                    </div>
                    <span className="bg-primary/12 text-primary font-bold px-2.5 py-1 rounded-full text-[11px]">Served ✓</span>
                  </div>
                  <div className="p-4 bg-surface-secondary rounded-xl border border-border flex justify-between items-center">
                    <div>
                      <div className="font-bold text-foreground text-sm">Course 2: Pan-Seared Chilean Sea Bass</div>
                      <div className="text-muted-foreground text-[11px] mt-0.5">Hold until captain signals</div>
                    </div>
                    <span className="bg-warning/10 text-warning border border-warning/30 font-bold px-2.5 py-1 rounded-full text-[11px]">Hold (Ready to Fire)</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="py-16 sm:py-20 bg-surface-secondary">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <h2 className="text-3xl font-black text-center text-foreground">Hospitality features built for premium dining</h2>
            <div className="mt-12 grid md:grid-cols-3 gap-6">
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Course-Wise KOT Firing</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">Kitchen receives course tags to time complex preparation perfectly with guest dining pace.</p>
              </div>
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Item & Seat Split Billing</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">Split checks by percentage, seat number, or specific items without server calculation errors.</p>
              </div>
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">VIP Guest History</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">Record anniversary dates, favorite tables, wine vintages, and allergy alerts on the captain&apos;s screen.</p>
              </div>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
