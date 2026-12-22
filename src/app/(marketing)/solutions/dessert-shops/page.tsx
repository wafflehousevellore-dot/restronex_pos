import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Scoops, Waffles & Toppings Customizer",
  description: "Speed through after-dinner dessert rushes. Select cone/cup options, multi-scoop flavors, fudge sauces, and toppings in 2 taps with rapid barcode scanning a... Built for Indian restaurants.",
  alternates: {
    canonical: "https://www.restronexpos.com/solutions/dessert-shops",
  },
  openGraph: {
    title: "Scoops, Waffles & Toppings Customizer | RestroNex",
    description: "Speed through after-dinner dessert rushes. Select cone/cup options, multi-scoop flavors, fudge sauces, and toppings in 2 taps with rapid barcode scanning a... Built for Indian restaurants.",
    url: "https://www.restronexpos.com/solutions/dessert-shops",
  },
};

import Navbar from "@/components/marketing/Navbar";
import Footer from "@/components/marketing/Footer";
import Link from "next/link";
import { IceCream } from "lucide-react";

export default function DessertShopsSolutionPage() {
  return (
    <>
      <Navbar />
      <main className="bg-surface-secondary text-foreground">
        <section className="bg-gradient-to-b from-primary/10 via-background to-surface text-foreground py-16 lg:py-20 border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="grid lg:grid-cols-2 gap-10 items-center">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full bg-primary/12 border border-primary/30 px-3.5 py-1 text-xs font-bold text-primary">
                  <IceCream className="h-3.5 w-3.5" /> ICE CREAM & DESSERT PARLORS
                </div>
                <h1 className="mt-4 text-[38px] sm:text-[48px] font-black tracking-tight leading-[1.05] text-foreground">
                  Scoops, Waffles & <br />
                  <span className="text-primary">Toppings Customizer</span>
                </h1>
                <p className="mt-4 text-base leading-7 text-muted-foreground max-w-xl">
                  Speed through after-dinner dessert rushes. Select cone/cup options, multi-scoop flavors, fudge sauces, and toppings in 2 taps with rapid barcode scanning and UPI pay.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Link href="/book-demo" className="rounded-xl bg-primary px-7 py-3.5 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs">
                    Schedule Dessert Demo →
                  </Link>
                  <Link href="/pricing" className="rounded-xl border border-border bg-surface-elevated px-7 py-3.5 text-sm font-semibold text-foreground hover:bg-surface-hover transition shadow-xs">
                    Pricing Plans
                  </Link>
                </div>
              </div>

              <div className="rounded-[24px] border border-border bg-surface p-6 shadow-sm">
                <div className="text-xs font-bold text-primary uppercase tracking-wider">Scoop & Waffle Modifier Screen</div>
                <div className="mt-4 p-5 bg-surface-secondary border border-border rounded-xl space-y-2 text-xs">
                  <div className="font-bold text-foreground text-sm">Belgian Waffle Tower</div>
                  <div className="text-muted-foreground">Scoop 1: Salted Caramel Gelato</div>
                  <div className="text-muted-foreground">Scoop 2: Dark Belgian Chocolate</div>
                  <div className="text-warning font-medium">Toppings: Nutella Drizzle + Roasted Almonds</div>
                  <div className="pt-3 border-t border-border flex justify-between font-bold text-primary">
                    <span>Billed in 2.1 seconds</span>
                    <span className="text-sm">₹340</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="py-16 sm:py-20 bg-surface-secondary">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <h2 className="text-3xl font-black text-center text-foreground">Tailored for fast-serve parlors</h2>
            <div className="mt-12 grid md:grid-cols-3 gap-6">
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Multi-Scoop Flow</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">Preset buttons for Single, Double, Sundae, and Tub with flavor options and automated inventory deductions.</p>
              </div>
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Take-Home Tub Batching</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">Weight-based pricing and cold-pack packaging surcharge automatically applied at checkout.</p>
              </div>
              <div className="p-6 bg-surface rounded-2xl border border-border shadow-xs">
                <h3 className="font-bold text-lg text-foreground">Peak Night Rush Mode</h3>
                <p className="mt-2 text-sm text-muted-foreground leading-relaxed">High-contrast cashier UI designed for quick outdoor kiosk ordering without eye strain.</p>
              </div>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
