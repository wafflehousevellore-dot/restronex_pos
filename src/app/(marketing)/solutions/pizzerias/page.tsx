import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Half-and-Half Custom Crust & Topping Matrix",
  description: "Handle complex pizza modifications with ease: half-and-half toppings, cheese-burst crust options, extra sauces, oven station routing, and driver dispatch m... Built for Indian restaurants.",
  alternates: {
    canonical: "https://www.restronexpos.com/solutions/pizzerias",
  },
  openGraph: {
    title: "Half-and-Half Custom Crust & Topping Matrix | RestroNex",
    description: "Handle complex pizza modifications with ease: half-and-half toppings, cheese-burst crust options, extra sauces, oven station routing, and driver dispatch m... Built for Indian restaurants.",
    url: "https://www.restronexpos.com/solutions/pizzerias",
  },
};

import Navbar from "@/components/marketing/Navbar";
import Footer from "@/components/marketing/Footer";
import Link from "next/link";
import { Pizza } from "lucide-react";

export default function PizzeriasSolutionPage() {
  return (
    <>
      <Navbar />
      <main className="bg-surface-secondary text-foreground">
        <section className="bg-gradient-to-b from-primary/10 via-background to-surface text-foreground py-16 lg:py-20 border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="grid lg:grid-cols-2 gap-10 items-center">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full bg-primary/12 border border-primary/30 px-3.5 py-1 text-xs font-bold text-primary">
                  <Pizza className="h-3.5 w-3.5" /> PIZZA OUTLETS & CHAINS
                </div>
                <h1 className="mt-4 text-[38px] sm:text-[48px] font-black tracking-tight leading-[1.05] text-foreground">
                  Half-and-Half Custom <br />
                  <span className="text-primary">Crust & Topping Matrix</span>
                </h1>
                <p className="mt-4 text-base leading-7 text-muted-foreground max-w-xl">
                  Handle complex pizza modifications with ease: half-and-half toppings, cheese-burst crust options, extra sauces, oven station routing, and driver dispatch management.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Link href="/book-demo" className="rounded-xl bg-primary px-7 py-3.5 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs">
                    Schedule Pizzeria Demo →
                  </Link>
                  <Link href="/pricing" className="rounded-xl border border-border bg-surface-elevated px-7 py-3.5 text-sm font-semibold text-foreground hover:bg-surface-hover transition shadow-xs">
                    Pricing Plans
                  </Link>
                </div>
              </div>

              <div className="rounded-[24px] border border-border bg-surface p-6 shadow-sm">
                <div className="text-xs font-bold text-primary uppercase tracking-wider">Pizza Builder Screen</div>
                <div className="mt-4 p-5 bg-surface-secondary border border-border rounded-xl space-y-2.5 text-xs">
                  <div className="font-bold text-foreground text-sm">12&quot; Large Sourdough Pizza</div>
                  <div className="text-primary font-medium">Left Half: Pepperoni + Jalapeños + Extra Mozzarella</div>
                  <div className="text-warning font-medium">Right Half: Quattro Formaggi + Truffle Oil</div>
                  <div className="text-muted-foreground">Crust: Stuffed Garlic & Herb (+₹120)</div>
                  <div className="pt-3 border-t border-border flex justify-between items-center font-bold">
                    <span className="text-muted-foreground">Oven Timer: 6 mins (Deck 2)</span>
                    <span className="text-primary text-sm">Total: ₹840</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="py-16 sm:py-20 bg-surface-secondary">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <h2 className="text-3xl font-black text-center text-foreground">Built for pizzeria operations</h2>
            <div className="mt-12 grid md:grid-cols-3 gap-6">
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Half & Half Builder</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">Split any pizza into two different recipes with auto-weighted cheese and topping inventory consumption.</p>
              </div>
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Oven Dispatch KDS</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">Track prep, oven loading, bake countdown timers, and box inspection before rider pickup.</p>
              </div>
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Delivery Zone Geo-Pricing</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">Set distance-based delivery fees and minimum order values for rain/late-night surge.</p>
              </div>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
