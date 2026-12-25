import { platformGstSuffix } from "@/lib/platform-tax";
import React from "react";
import type { Metadata } from "next";
import Image from "next/image";
import Navbar from "@/components/marketing/Navbar";
import Footer from "@/components/marketing/Footer";
import InstallAppButton from "@/components/pwa/InstallAppButton";
import SoftwareShowcaseSection from "@/components/marketing/SoftwareShowcaseSection";
import ProductEcosystemSlider from "@/components/marketing/ProductEcosystemSlider";
import TrustMetricsSection from "@/components/marketing/TrustMetricsSection";
import WhyRestroNexSection from "@/components/marketing/WhyRestroNexSection";
import MarketplaceAddonsSection from "@/components/marketing/MarketplaceAddonsSection";
import OutletTypesSection from "@/components/marketing/OutletTypesSection";
import IndustryRatingsSection from "@/components/marketing/IndustryRatingsSection";
import Link from "next/link";
import {
  Check,
  Store,
  Truck,
  HelpCircle,
  Printer,
  MessageSquare,
  ChefHat,
  ShieldCheck,
  Layers,
  ArrowRight,
  Sparkles,
  Clock,
  CreditCard,
  Receipt,
  CheckCircle2,
  Phone,
  Mail,
} from "lucide-react";
import { brand, pricingPlans, pricingComparison } from "@/lib/brand";

export const revalidate = 60;

export const metadata: Metadata = {
  title: "RestroNex — Cloud Restaurant POS, KOT/KDS & Billing Software",
  description:
    "All-in-one restaurant POS operating system for India. Fast counter billing, real-time KOT/KDS kitchen automation, contactless QR ordering, recipe inventory tracking, and automated WhatsApp bills.",
  alternates: {
    canonical: "https://www.restronexpos.com",
  },
  openGraph: {
    title: "RestroNex — Cloud Restaurant POS, KOT/KDS & Billing Software",
    description:
      "All-in-one restaurant POS operating system for India. Fast counter billing, real-time KOT/KDS kitchen automation, contactless QR ordering, and recipe inventory.",
    url: "https://www.restronexpos.com",
    siteName: "RestroNex",
    images: [
      {
        url: "/images/screenshots/pos-desktop-dark.png",
        width: 1440,
        height: 900,
        alt: "RestroNex Restaurant POS Billing Terminal",
      },
    ],
  },
};

export default function HomePage() {
  const starterPlan = pricingPlans.find((p) => p.slug === "starter") || pricingPlans[0];
  const growthPlan = pricingPlans.find((p) => p.slug === "growth") || pricingPlans[1];
  const businessPlan = pricingPlans.find((p) => p.slug === "business") || pricingPlans[2];

  const faqs = [
    {
      q: "What hardware and printers does RestroNex support?",
      a: "RestroNex supports standard ESC/POS thermal receipt printers across Bluetooth SPP (mobile & tablets), Network Ethernet/Wi-Fi LAN (kitchen stations via port 9100), and USB direct desktop connections. Both 80mm full-width and 58mm compact rolls are supported.",
    },
    {
      q: "How does automated WhatsApp invoice delivery work?",
      a: "RestroNex connects directly to the official Meta WhatsApp Business Cloud API. As soon as a cashier or waiter settles an order with customer consent, an itemized digital receipt with a direct PDF invoice link is dispatched to the customer's phone number.",
    },
    {
      q: "Can customers order from their tables using QR codes?",
      a: "Yes. In Growth and Business plans, each table generates a unique QR code. Guests scan the code with their smartphone camera, browse the live menu with veg/non-veg tags, customize dishes, and place orders directly to the kitchen without downloading any app.",
    },
    {
      q: "How does recipe-level inventory deduction operate?",
      a: "You define Bill-of-Materials (BOM) recipes linking menu dishes to raw store ingredients (e.g. 200g paneer, 50g cream per Paneer Butter Masala). When an order is placed and accepted in the kitchen, ingredient stock counts auto-deduct in real time.",
    },
    {
      q: "How are GST and taxes calculated?",
      a: "RestroNex uses strict minor-unit integer arithmetic (paise) to calculate 9% CGST + 9% SGST (18% GST total) or custom tax brackets. This ensures zero rounding discrepancies on audit logs and financial ledgers.",
    },
    {
      q: "Can I manage multiple outlets from a single master dashboard?",
      a: "Yes. Our Growth and Business plans support multi-outlet operations with central menu catalogs, outlet-specific pricing, cross-outlet inventory transfers, and aggregated chain performance reports.",
    },
    {
      q: "What subscription plans are available?",
      a: `We offer three simple plans: Starter at ₹${starterPlan.priceMonthly}/month (1 outlet, 5 staff), Growth at ₹${growthPlan.priceMonthly}/month (up to 5 outlets, 25 staff, full inventory and QR ordering), and Business at ₹${businessPlan.priceMonthly}/month (up to 50 outlets, 200 staff, multi-chain features).${platformGstSuffix() ? " Applicable 18% GST is displayed separately at checkout." : ""}`,
    },
  ];

  const operationalSteps = [
    {
      step: "01",
      title: "Order Placement",
      desc: "Fast counter billing with keyboard shortcuts, handheld waiter tablet ordering, or contactless table QR self-ordering by guests.",
      icon: Store,
    },
    {
      step: "02",
      title: "Instant Kitchen Routing",
      desc: "Digital KOT instantly fired to station-specific Kitchen Display Screens (KDS) and routed to hot-kitchen, bar, and bakery thermal printers.",
      icon: ChefHat,
    },
    {
      step: "03",
      title: "Recipe Inventory Depletion",
      desc: "Raw ingredients auto-deduct from stock based on Bill of Materials recipes with real-time low-stock threshold notifications.",
      icon: Truck,
    },
    {
      step: "04",
      title: "1-Click Bill Settlement",
      desc: "Split payments across Cash, Cards, and Dynamic UPI QR codes (GPay, PhonePe, Paytm) with exact paise integer math.",
      icon: CreditCard,
    },
    {
      step: "05",
      title: "Paperless WhatsApp Delivery",
      desc: "Official Meta WhatsApp Cloud API automatically sends an itemized tax invoice PDF link directly to the customer's smartphone.",
      icon: MessageSquare,
    },
  ];

  return (
    <>
      <Navbar />

      <main className="flex-1 bg-background text-foreground overflow-x-clip">
        {/* ========================================================= */}
        {/* SECTION 1: HERO & STRONG POSITIONING                      */}
        {/* ========================================================= */}
        <section className="relative overflow-hidden bg-gradient-to-b from-surface-secondary via-background to-background border-b border-border">
          <div className="absolute -top-32 -right-32 h-[500px] w-[500px] rounded-full bg-primary/5 blur-[120px] pointer-events-none" />
          <div className="absolute -bottom-32 -left-32 h-[500px] w-[500px] rounded-full bg-primary/5 blur-[120px] pointer-events-none" />

          <div className="relative mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8 pt-12 pb-16 lg:pt-18 lg:pb-20">
            <div className="grid lg:grid-cols-[1.1fr_1.15fr] gap-10 lg:gap-14 items-center">
              <div className="relative z-10">
                <div className="inline-flex items-center gap-2 rounded-full bg-primary/15 border border-primary/20 px-3.5 py-1.5 text-xs font-bold text-primary">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>The Production-Ready Restaurant OS for India</span>
                </div>

                <h1 className="mt-4 text-[36px] sm:text-[46px] lg:text-[54px] font-black tracking-tight leading-[1.05] text-foreground">
                  Restaurant POS
                  <br />
                  <span>That Accelerates</span>
                  <br />
                  <span className="text-primary">Every Service Hour</span>
                </h1>

                <p className="mt-4 max-w-[560px] text-[15px] sm:text-[16px] leading-relaxed text-muted-foreground">
                  Built for independent dining rooms, QSR counters, cafes, and multi-outlet chains.
                  Experience 3-click billing, contactless table QR ordering, multi-station KDS, ESC/POS thermal printing, and automated WhatsApp invoices.
                </p>

                <div className="mt-8 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3">
                  <Link
                    href="/get-started"
                    className="w-full sm:w-auto rounded-xl bg-primary px-8 py-3.5 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>Start Now from ₹{starterPlan.priceMonthly}/mo</span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                  <Link
                    href="/book-demo"
                    className="w-full sm:w-auto rounded-xl border border-border bg-surface px-7 py-3.5 text-sm font-semibold text-foreground hover:border-primary hover:text-primary shadow-2xs transition inline-flex items-center justify-center cursor-pointer"
                  >
                    Book Live Demo
                  </Link>
                  <InstallAppButton variant="hero" />
                </div>

                <div className="mt-8 pt-6 border-t border-border grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs font-semibold text-muted-foreground">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    <span>Minor-Unit Math</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    <span>ESC/POS Thermal</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    <span>WhatsApp Cloud API</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    <span>Razorpay Verified</span>
                  </div>
                </div>
              </div>

              {/* Real RestroNex Desktop + Mobile Product Showcase */}
              <div className="relative lg:pl-4">
                <div className="rounded-2xl border border-border bg-surface-elevated p-2 sm:p-2.5 shadow-xl">
                  <div className="flex items-center gap-1.5 px-2 pb-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-destructive" />
                    <span className="h-2.5 w-2.5 rounded-full bg-warning" />
                    <span className="h-2.5 w-2.5 rounded-full bg-success" />
                    <span className="ml-2 text-[11px] font-medium text-muted-foreground truncate">
                      RestroNex POS — Live Billing Terminal
                    </span>
                  </div>
                  <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-white/10 bg-surface">
                    <Image
                      src="/images/screenshots/pos-desktop-dark.png"
                      alt="RestroNex POS billing terminal showing categories, items, and GST cart calculation"
                      fill
                      priority
                      sizes="(max-width: 1024px) 100vw, 660px"
                      className="object-cover object-top"
                    />
                  </div>
                </div>

                {/* Floating Mobile POS Preview */}
                <div className="hidden sm:block absolute -bottom-4 right-2 lg:-right-4 w-[148px] rounded-2xl border-2 border-border bg-surface-elevated p-1.5 shadow-2xl">
                  <div className="relative aspect-[9/19] w-full overflow-hidden rounded-xl bg-surface">
                    <Image
                      src="/images/screenshots/pos-mobile-dark.png"
                      alt="RestroNex Mobile POS terminal view on smartphone"
                      fill
                      sizes="160px"
                      className="object-cover object-top"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ========================================================= */}
        {/* SECTION 2: TRUST METRICS & HIGH-VOLUME PROOF             */}
        {/* ========================================================= */}
        <TrustMetricsSection />

        {/* ========================================================= */}
        {/* SECTION 3: PRODUCT ECOSYSTEM INTERACTIVE SLIDER           */}
        {/* ========================================================= */}
        <ProductEcosystemSlider />

        {/* ========================================================= */}
        {/* SECTION 4: WHY CHOOSE US (4 CORE PILLARS)                 */}
        {/* ========================================================= */}
        <WhyRestroNexSection />

        {/* ========================================================= */}
        {/* SECTION 5: APP MARKETPLACE & SPECIALIZED ADD-ONS          */}
        {/* ========================================================= */}
        <MarketplaceAddonsSection />

        {/* ========================================================= */}
        {/* SECTION 6: OUTLET TYPES & FORMATS (ALL 10 FOOD TYPES)     */}
        {/* ========================================================= */}
        <OutletTypesSection />

        {/* ========================================================= */}
        {/* SECTION 7: SOFTWARE VISUAL GALLERY                        */}
        {/* ========================================================= */}
        <SoftwareShowcaseSection />

        {/* ========================================================= */}
        {/* SECTION 8: RESTAURANT OPERATIONS WORKFLOW (5 STEPS)       */}
        {/* ========================================================= */}
        <section className="py-16 bg-background border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-2xl mx-auto">
              <span className="text-xs font-bold tracking-widest text-primary uppercase">HOW IT WORKS</span>
              <h2 className="mt-2 text-2xl sm:text-3xl font-black text-foreground">
                5-Step Restaurant Operational Flow
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                From the moment a customer enters to post-dining invoice delivery, RestroNex runs seamless end-to-end operations.
              </p>
            </div>

            <div className="mt-12 grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
              {operationalSteps.map((step) => {
                const Icon = step.icon;
                return (
                  <div key={step.step} className="p-5 rounded-2xl bg-surface border border-border shadow-2xs space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-primary bg-primary/15 px-2.5 py-1 rounded-full">
                        {step.step}
                      </span>
                      <Icon className="h-4 w-4 text-muted-foreground" />
                    </div>
                    <h3 className="text-sm font-bold text-foreground">{step.title}</h3>
                    <p className="text-xs text-muted-foreground leading-relaxed">{step.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ========================================================= */}
        {/* SECTION 9: TABLE MANAGEMENT & QR ORDERING DEMO            */}
        {/* ========================================================= */}
        <section className="py-16 bg-surface border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="grid lg:grid-cols-2 gap-10 items-center">
              <div>
                <span className="text-xs font-bold tracking-widest text-primary uppercase">TABLE & QR MANAGEMENT</span>
                <h2 className="mt-2 text-2xl sm:text-3xl font-black text-foreground">
                  Real-Time Floor Plan & Contactless Table QR Ordering
                </h2>
                <p className="mt-3 text-sm text-muted-foreground leading-relaxed">
                  Organize dining zones (Indoor, AC Dining, Rooftop, Terrace, Bar). Waiters seat guests with one tap, relocate orders between tables, and check occupied or billed statuses in real-time.
                </p>
                <div className="mt-6 space-y-3 text-xs text-foreground font-semibold">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    <span>Dynamic Table QR tokens generated instantly with printable SVG cards</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    <span>Guests browse mobile web menu without downloading any app</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    <span>Cooking notes and item modifiers passed directly to kitchen KOT</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    <span>Customer mobile number opt-in for automated WhatsApp invoice</span>
                  </div>
                </div>

                <div className="mt-8 flex gap-3">
                  <Link href="/features/table-management">
                    <button className="rounded-xl bg-primary px-6 py-2.5 text-xs font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs cursor-pointer">
                      Explore Tables →
                    </button>
                  </Link>
                  <Link href="/features/qr-ordering">
                    <button className="rounded-xl border border-border bg-surface px-5 py-2.5 text-xs font-bold text-foreground hover:bg-surface-hover cursor-pointer">
                      QR Ordering Flow
                    </button>
                  </Link>
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-background border border-border space-y-4 shadow-sm">
                <div className="flex items-center justify-between border-b border-border pb-3">
                  <div className="text-xs font-bold text-foreground">Main Dining Floor (8 Tables)</div>
                  <span className="text-[11px] font-bold text-primary bg-primary/15 px-2.5 py-0.5 rounded-full">
                    5 Occupied • 3 Available
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[
                    { num: "01", status: "Available", seats: "2 Seats", bg: "bg-surface border-border text-muted-foreground" },
                    { num: "02", status: "Occupied", seats: "4 Seats", bg: "bg-primary text-primary-foreground border-primary" },
                    { num: "03", status: "KOT Sent", seats: "4 Seats", bg: "bg-warning/10 text-warning border-warning/30" },
                    { num: "04", status: "Bill Out", seats: "6 Seats", bg: "bg-primary/15 text-primary border-primary/30" },
                    { num: "05", status: "Occupied", seats: "2 Seats", bg: "bg-primary text-primary-foreground border-primary" },
                    { num: "06", status: "Available", seats: "4 Seats", bg: "bg-surface border-border text-muted-foreground" },
                    { num: "07", status: "KOT Sent", seats: "6 Seats", bg: "bg-warning/10 text-warning border-warning/30" },
                    { num: "08", status: "Available", seats: "8 Seats", bg: "bg-surface border-border text-muted-foreground" },
                  ].map((tb) => (
                    <div key={tb.num} className={`p-3 rounded-2xl border text-center ${tb.bg}`}>
                      <div className="text-sm font-extrabold">Table {tb.num}</div>
                      <div className="text-[10px] mt-0.5">{tb.seats}</div>
                      <div className="text-[10px] font-bold mt-1 uppercase">{tb.status}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ========================================================= */}
        {/* SECTION 10: KOT & KITCHEN DISPLAY SYSTEM                  */}
        {/* ========================================================= */}
        <section className="py-16 bg-background border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="grid lg:grid-cols-2 gap-10 items-center">
              <div className="p-5 rounded-2xl bg-surface border border-border space-y-4 shadow-sm order-2 lg:order-1">
                <div className="flex items-center justify-between border-b border-border pb-3">
                  <div className="flex items-center gap-2">
                    <ChefHat className="h-4 w-4 text-primary" />
                    <span className="text-xs font-bold text-foreground">Kitchen Station Display</span>
                  </div>
                  <span className="text-[11px] font-bold text-warning bg-warning/10 px-2 py-0.5 rounded-full">
                    3 Active Tickets
                  </span>
                </div>
                <div className="space-y-2.5">
                  <div className="p-3.5 rounded-2xl bg-background border-2 border-primary space-y-2">
                    <div className="flex justify-between items-center text-xs font-bold">
                      <span className="text-foreground">KOT #102 • Table 04</span>
                      <span className="text-warning bg-warning/10 px-2 py-0.5 rounded-full text-[11px]">PREPARING</span>
                    </div>
                    <div className="text-xs font-mono text-foreground space-y-1">
                      <div>2x Tandoori Chicken Half (Extra crispy)</div>
                      <div>1x Garlic Butter Roti (No butter on 1)</div>
                    </div>
                    <div className="pt-2 border-t border-border flex justify-between items-center text-[11px]">
                      <span className="text-warning font-bold">⏱ 04:32</span>
                      <span className="text-primary font-bold">Mark Ready →</span>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-background border border-border space-y-2">
                    <div className="flex justify-between items-center text-xs font-bold">
                      <span className="text-foreground">KOT #103 • Table 02</span>
                      <span className="text-info bg-info/10 px-2 py-0.5 rounded-full text-[11px]">NEW TICKET</span>
                    </div>
                    <div className="text-xs font-mono text-foreground space-y-1">
                      <div>1x Veg Hakka Noodles</div>
                      <div>1x Chilli Paneer Dry</div>
                    </div>
                    <div className="pt-2 border-t border-border flex justify-between items-center text-[11px]">
                      <span className="text-info font-bold">⏱ 00:45</span>
                      <span className="text-primary font-bold">Accept Ticket →</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="order-1 lg:order-2">
                <span className="text-xs font-bold tracking-widest text-primary uppercase">KITCHEN WORKFLOW</span>
                <h2 className="mt-2 text-2xl sm:text-3xl font-black text-foreground">
                  Zero Misplaced Tickets & Live Station Routing
                </h2>
                <p className="mt-3 text-sm text-muted-foreground leading-relaxed">
                  Eliminate verbal confusion and paper delays. Orders automatically split by department: hot kitchen, Chinese wok, tandoor counter, beverage bar, and dessert bakery.
                </p>
                <div className="mt-6 space-y-3 text-xs text-foreground font-semibold">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    <span>Color-coded urgency timers notify chefs before orders turn late</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    <span>Instant sound alerts when new KOT is dispatched from table or counter</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                    <span>Bump tickets with touch screen or Bluetooth keyboard</span>
                  </div>
                </div>
                <div className="mt-8">
                  <Link href="/features/kitchen-display">
                    <button className="rounded-xl bg-primary px-6 py-2.5 text-xs font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs cursor-pointer">
                      Learn More About KDS →
                    </button>
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ========================================================= */}
        {/* SECTION 11: INVENTORY & PURCHASE MANAGEMENT               */}
        {/* ========================================================= */}
        <section className="py-16 bg-surface border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-2xl mx-auto">
              <span className="text-xs font-bold tracking-widest text-primary uppercase">INVENTORY CONTROL</span>
              <h2 className="mt-2 text-2xl sm:text-3xl font-black text-foreground">
                Raw Ingredient Tracking & Recipe Costing
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Stop guessing food costs. RestroNex dynamically depletes inventory as dishes are billed and alerts you before ingredients run out.
              </p>
            </div>

            <div className="mt-12 grid md:grid-cols-3 gap-6">
              <div className="p-6 rounded-2xl bg-background border border-border space-y-3">
                <div className="h-10 w-10 rounded-2xl bg-primary/15 text-primary grid place-items-center shrink-0">
                  <Truck className="h-5 w-5" />
                </div>
                <h3 className="text-base font-bold text-foreground">Recipe Bill-of-Materials (BOM)</h3>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Map every menu item to exact ingredient portions (grams, ml, pieces). Calculates accurate plate food cost and margins automatically.
                </p>
              </div>

              <div className="p-6 rounded-2xl bg-background border border-border space-y-3">
                <div className="h-10 w-10 rounded-2xl bg-primary/15 text-primary grid place-items-center shrink-0">
                  <Clock className="h-5 w-5" />
                </div>
                <h3 className="text-base font-bold text-foreground">Low Stock Threshold Alerts</h3>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Never 86 a signature dish midway through a Saturday dinner rush. Receive automated alerts when butter, milk, or paneer fall below reorder thresholds.
                </p>
              </div>

              <div className="p-6 rounded-2xl bg-background border border-border space-y-3">
                <div className="h-10 w-10 rounded-2xl bg-primary/15 text-primary grid place-items-center shrink-0">
                  <Receipt className="h-5 w-5" />
                </div>
                <h3 className="text-base font-bold text-foreground">Supplier Purchase Orders (PO)</h3>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Track vendor price variance across suppliers. Create, approve, and record stock receiving with supplier tax invoice tracking.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ========================================================= */}
        {/* SECTION 12: HARDWARE & WHATSAPP DELIVERY                  */}
        {/* ========================================================= */}
        <section className="py-16 bg-background border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="grid lg:grid-cols-2 gap-8">
              {/* Card 1: Printers */}
              <div className="p-7 rounded-2xl bg-surface border border-border space-y-4 shadow-sm">
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 rounded-2xl bg-primary/15 text-primary grid place-items-center shrink-0">
                    <Printer className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-foreground">ESC/POS Thermal Hardware</h3>
                    <p className="text-xs text-muted-foreground">Bluetooth, Ethernet LAN & USB</p>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Print customer tax invoices and kitchen order tickets on standard ESC/POS thermal printers.
                  Pair Bluetooth thermal printers directly from Chrome via Web Bluetooth or configure Ethernet IP printers (port 9100) for hot kitchen grease-proof printing.
                </p>
                <div className="grid grid-cols-3 gap-2 pt-2 text-center text-xs font-bold text-foreground">
                  <div className="p-2.5 rounded-xl bg-background border border-border">
                    <div>80mm & 58mm</div>
                    <div className="text-[11px] text-muted-foreground font-normal">Paper Roll Support</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-background border border-border">
                    <div>Port 9100</div>
                    <div className="text-[11px] text-muted-foreground font-normal">LAN Direct Socket</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-background border border-border">
                    <div>Web Bluetooth</div>
                    <div className="text-[11px] text-muted-foreground font-normal">Mobile SPP Pairing</div>
                  </div>
                </div>
              </div>

              {/* Card 2: WhatsApp */}
              <div className="p-7 rounded-2xl bg-surface border border-border space-y-4 shadow-sm">
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 rounded-2xl bg-primary/15 text-primary grid place-items-center shrink-0">
                    <MessageSquare className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-foreground">Official Meta WhatsApp Cloud API</h3>
                    <p className="text-xs text-muted-foreground">Instant Paperless Invoicing</p>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Send digital PDF tax invoices straight to customers on WhatsApp immediately after order settlement.
                  Compliant with customer consent requirements, official Meta utility message templates, and instant wa.me fallback links.
                </p>
                <div className="grid grid-cols-3 gap-2 pt-2 text-center text-xs font-bold text-foreground">
                  <div className="p-2.5 rounded-xl bg-background border border-border">
                    <div>100% Paperless</div>
                    <div className="text-[11px] text-muted-foreground font-normal">Eco & Cost Efficient</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-background border border-border">
                    <div>Meta Verified</div>
                    <div className="text-[11px] text-muted-foreground font-normal">Cloud API Gateway</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-background border border-border">
                    <div>wa.me Fallback</div>
                    <div className="text-[11px] text-muted-foreground font-normal">1-Click Direct Link</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ========================================================= */}
        {/* SECTION 13: INDUSTRY RATINGS & CLIENT TESTIMONIALS        */}
        {/* ========================================================= */}
        <IndustryRatingsSection />

        {/* ========================================================= */}
        {/* SECTION 14: PRICING (₹99 / ₹199 / ₹299)                   */}
        {/* ========================================================= */}
        <section className="py-16 bg-background border-b border-border" id="pricing">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-2xl mx-auto">
              <span className="text-xs font-bold tracking-widest text-primary uppercase">SIMPLE PRICING</span>
              <h2 className="mt-2 text-2xl sm:text-3xl font-black text-foreground">
                Transparent Restaurant Subscription Plans
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Clear limits, zero hidden fees, and instantaneous online onboarding via Razorpay checkout.
              </p>
            </div>

            <div className="mt-12 grid md:grid-cols-3 gap-6 items-stretch">
              {pricingPlans.map((plan) => (
                <div
                  key={plan.id}
                  className={`rounded-3xl border p-6 flex flex-col justify-between transition ${
                    plan.highlighted
                      ? "border-2 border-primary bg-surface shadow-lg relative"
                      : "border-border bg-surface shadow-2xs hover:shadow-xs"
                  }`}
                >
                  {plan.highlighted && (
                    <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 rounded-full bg-primary px-3.5 py-0.5 text-[11px] font-black uppercase text-primary-foreground tracking-wider shadow-2xs">
                      Recommended
                    </div>
                  )}

                  <div className="space-y-4">
                    <div>
                      <h3 className="text-lg font-bold text-foreground">{plan.name}</h3>
                      <p className="text-xs text-muted-foreground mt-1">{plan.tagline}</p>
                    </div>

                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl sm:text-4xl font-black text-foreground">₹{plan.priceMonthly}</span>
                      <span className="text-xs font-semibold text-muted-foreground">/month</span>
                      <span className="text-[11px] text-muted-foreground ml-1">{platformGstSuffix()}</span>
                    </div>

                    <div className="pt-4 border-t border-border space-y-2 text-xs text-foreground">
                      {plan.features.map((feat) => (
                        <div key={feat} className="flex items-start gap-2">
                          <Check className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="mt-6 pt-4 border-t border-border">
                    <Link href={`/checkout?plan=${plan.slug}`}>
                      <button
                        className={`w-full py-3 rounded-full text-xs font-bold transition shadow-2xs cursor-pointer ${
                          plan.highlighted
                            ? "bg-primary hover:bg-primary-hover text-primary-foreground"
                            : "border border-border bg-background text-foreground hover:bg-primary/15 hover:text-primary"
                        }`}
                      >
                        Subscribe to {plan.name} →
                      </button>
                    </Link>
                  </div>
                </div>
              ))}
            </div>

            {/* Feature Comparison Table */}
            <div className="mt-12 rounded-2xl border border-border bg-surface overflow-hidden shadow-2xs">
              <div className="p-5 border-b border-border bg-background">
                <h3 className="font-extrabold text-sm text-foreground">Detailed Feature Comparison</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-background/50">
                      <th className="p-3.5 font-bold text-muted-foreground">Capability</th>
                      <th className="p-3.5 font-bold text-foreground text-center">{starterPlan.name} (₹{starterPlan.priceMonthly})</th>
                      <th className="p-3.5 font-bold text-primary text-center">{growthPlan.name} (₹{growthPlan.priceMonthly})</th>
                      <th className="p-3.5 font-bold text-foreground text-center">{businessPlan.name} (₹{businessPlan.priceMonthly})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {pricingComparison.rows.map((row, i) => (
                      <tr key={i} className="hover:bg-background/50">
                        <td className="p-3.5 font-semibold text-foreground">{row.feature}</td>
                        {row.values.map((v, idx) => (
                          <td key={idx} className="p-3.5 text-center">
                            {typeof v === "boolean" ? (
                              v ? (
                                <Check className="h-4 w-4 text-primary mx-auto font-bold" />
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )
                            ) : (
                              <span className="font-bold text-foreground">{v}</span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        {/* ========================================================= */}
        {/* SECTION 15: FREQUENTLY ASKED QUESTIONS                    */}
        {/* ========================================================= */}
        <section className="py-16 bg-surface border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-2xl mx-auto">
              <span className="text-xs font-bold tracking-widest text-primary uppercase">FREQUENT QUESTIONS</span>
              <h2 className="mt-2 text-2xl sm:text-3xl font-black text-foreground">
                Everything You Need to Know
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Direct answers to common questions about hardware, GST compliance, and operations.
              </p>
            </div>

            <div className="mt-12 max-w-3xl mx-auto space-y-4">
              {faqs.map((faq, idx) => (
                <div key={idx} className="p-5 rounded-2xl bg-background border border-border space-y-2">
                  <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                    <HelpCircle className="h-4 w-4 text-primary shrink-0" />
                    <span>{faq.q}</span>
                  </h3>
                  <p className="text-xs text-muted-foreground leading-relaxed pl-6">{faq.a}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ========================================================= */}
        {/* SECTION 16: SECURITY & COMPLIANCE                         */}
        {/* ========================================================= */}
        <section className="py-12 bg-background border-b border-border">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
            <div className="p-8 rounded-2xl bg-surface border border-border grid sm:grid-cols-4 gap-6 text-center">
              <div>
                <ShieldCheck className="h-8 w-8 text-primary mx-auto mb-2" />
                <h3 className="text-xs font-bold text-foreground">Tenant Isolation</h3>
                <p className="text-[11px] text-muted-foreground mt-1">Strict database row isolation per restaurant entity.</p>
              </div>
              <div>
                <Receipt className="h-8 w-8 text-primary mx-auto mb-2" />
                <h3 className="text-xs font-bold text-foreground">Paise Integer Math</h3>
                <p className="text-[11px] text-muted-foreground mt-1">Zero floating point discrepancies on tax calculations.</p>
              </div>
              <div>
                <CreditCard className="h-8 w-8 text-primary mx-auto mb-2" />
                <h3 className="text-xs font-bold text-foreground">HMAC Payment Security</h3>
                <p className="text-[11px] text-muted-foreground mt-1">Cryptographically verified Razorpay webhooks.</p>
              </div>
              <div>
                <Layers className="h-8 w-8 text-primary mx-auto mb-2" />
                <h3 className="text-xs font-bold text-foreground">Audit Logged</h3>
                <p className="text-[11px] text-muted-foreground mt-1">Immutable ledger for all bill voiding & staff edits.</p>
              </div>
            </div>
          </div>
        </section>

        {/* CTA & Public Contact Banner */}
        <section className="py-16 border-t border-border bg-surface-secondary text-foreground" id="contact">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8 text-center space-y-5">
            <h2 className="text-2xl sm:text-3xl font-black">Ready to Modernize Your Restaurant Operations?</h2>
            <p className="max-w-xl mx-auto text-xs sm:text-sm text-muted-foreground leading-relaxed">
              Join modern restaurants, cafes, and QSRs running high-speed billing, tableside QR ordering, and paperless WhatsApp invoices.
            </p>
            <div className="pt-1 flex flex-wrap justify-center gap-3">
              <Link href="/get-started">
                <button className="rounded-xl bg-primary text-primary-foreground px-8 py-3 text-xs font-black hover:bg-primary-hover shadow-sm transition cursor-pointer">
                  Create Restaurant Workspace →
                </button>
              </Link>
              <Link href="/contact">
                <button className="rounded-xl border border-border bg-surface-elevated text-foreground px-7 py-3 text-xs font-bold hover:bg-surface-hover transition cursor-pointer">
                  Contact Sales
                </button>
              </Link>
            </div>
            <div className="pt-4 flex flex-wrap items-center justify-center gap-4 sm:gap-6 text-xs text-muted-foreground">
              <a
                href={brand.contact.telUrl}
                className="inline-flex items-center gap-1.5 hover:underline font-semibold"
              >
                <Phone className="h-3.5 w-3.5" />
                <span>{brand.contact.phone}</span>
              </a>
              <span className="text-border">•</span>
              <a
                href={brand.contact.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 hover:underline font-semibold"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>WhatsApp: {brand.contact.whatsapp}</span>
              </a>
              <span className="text-border">•</span>
              <a
                href={brand.contact.mailtoUrl}
                className="inline-flex items-center gap-1.5 hover:underline font-semibold"
              >
                <Mail className="h-3.5 w-3.5" />
                <span>{brand.contact.email}</span>
              </a>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </>
  );
}
