import type { Metadata } from "next";
import Navbar from "@/components/marketing/Navbar";
import Footer from "@/components/marketing/Footer";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Integrations & Connectors — Aggregators, Payments & Hardware",
  description:
    "Connect your restaurant POS with essential tools: Razorpay payment gateway, thermal receipt printers, Meta WhatsApp Cloud API, and accounting connectors.",
  alternates: {
    canonical: "https://www.restronexpos.com/integrations",
  },
  openGraph: {
    title: "Restaurant Integrations & Hardware Connectors | RestroNex",
    description: "Manage delivery, payments, thermal printers, and WhatsApp notifications from one POS dashboard.",
    url: "https://www.restronexpos.com/integrations",
  },
};

const cats = [
  { name: "Delivery & Ordering", items: ["Swiggy","Zomato","DOTPE","Talabat","UrbanPiper","Thrive","QR Ordering"] },
  { name: "Payments", items: ["Razorpay","Paytm","PhonePe","UPI","Worldline","Pinelabs","Sodexo","LazyPay","MobiKwik"] },
  { name: "Accounting & Tax", items: ["Tally","BUSY Accounting","Zoho Books","Masters India E-Invoice","E-way Bill","SAP","AWS Billing"] },
  { name: "Marketing & CRM", items: ["Reelo","Xeno","Dotdigital","SMS Gupshup","WhatsApp","Google Review Push","Loyalty Wallet"] },
  { name: "Hardware", items: ["Sunmi","Epson Printers","Cash Drawer","Customer Display","Barcode Scanner","Weigh Scale"] },
];

export default function IntegrationsPage(){
  return (
    <>
      <Navbar />
      <main className="bg-surface-secondary text-foreground">
        <section className="bg-gradient-to-b from-primary/10 via-background to-surface border-b border-border text-foreground">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
            <h1 className="text-3xl sm:text-4xl font-black text-foreground">150+ integrations — one POS dashboard</h1>
            <p className="mt-3 text-sm text-muted-foreground max-w-3xl leading-relaxed">
              Manage delivery, payments, accounting, CRM, and hardware from your RestroNex POS. Tenant-bound adapters; status is honest — not fake-connected.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/poss">
                <button className="rounded-xl bg-primary hover:bg-primary-hover px-6 py-2.5 text-sm font-bold text-primary-foreground shadow-xs transition">
                  Explore POS →
                </button>
              </Link>
              <Link href="/pricing">
                <button className="rounded-xl border border-border bg-surface-elevated px-6 py-2.5 text-sm font-semibold text-foreground hover:bg-surface-hover shadow-xs transition">
                  View Pricing
                </button>
              </Link>
            </div>
          </div>
        </section>

        <section className="bg-surface border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8 py-12 grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {cats.map(c=> (
              <div key={c.name} className="rounded-2xl border border-border bg-surface-secondary p-6 shadow-xs">
                <div className="text-sm font-bold text-foreground">{c.name}</div>
                <div className="mt-3.5 flex flex-wrap gap-2">
                  {c.items.map(i=> (
                    <span key={i} className="rounded-full bg-surface border border-border px-3 py-1.5 text-xs font-semibold text-foreground shadow-xs">
                      {i}
                    </span>
                  ))}
                </div>
              </div>
            ))}
            <div className="rounded-2xl border border-border bg-surface-secondary p-6 shadow-xs">
              <div className="text-sm font-bold text-foreground">Builds & Compatibility</div>
              <div className="mt-3.5 space-y-2 text-xs">
                <div className="rounded-xl bg-primary/12 border border-border px-3 py-2 text-primary">
                  <b>Electron / Local</b> — Full integrations, 150+
                </div>
                <div className="rounded-xl bg-warning/10 border border-warning/30 px-3 py-2 text-warning">
                  <b>Android</b> — Via connector, limited
                </div>
                <div className="rounded-xl bg-surface-secondary border border-border px-3 py-2 text-muted-foreground">
                  <b>Lite</b> — Billing only, no inventory integrations
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="bg-surface-secondary py-12">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <h3 className="text-lg font-black text-foreground">Unified POS Core Architecture</h3>
            <p className="mt-2 text-sm text-muted-foreground leading-relaxed max-w-3xl">
              Every integration feeds into the central order book and inventory ledger, ensuring total auditability without third-party discrepancies.
            </p>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
