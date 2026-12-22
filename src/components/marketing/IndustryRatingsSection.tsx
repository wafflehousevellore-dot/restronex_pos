import Link from "next/link";
import { CreditCard, MessageSquare, Printer, ShieldCheck, ArrowRight, CheckCircle2 } from "lucide-react";

export default function IndustryRatingsSection() {
  const integrations = [
    {
      name: "Razorpay Checkout & UPI",
      category: "Payments & Subscriptions",
      desc: "HMAC-SHA256 verified webhooks, dynamic UPI QR codes, card settlement, and outlet subscription billing.",
      icon: CreditCard,
    },
    {
      name: "Meta WhatsApp Cloud API",
      category: "Customer Receipts",
      desc: "Automated PDF tax invoice delivery after settlement with customer consent and 1-click wa.me fallback.",
      icon: MessageSquare,
    },
    {
      name: "ESC/POS Thermal Printers",
      category: "Counter & Kitchen Hardware",
      desc: "Direct 80mm and 58mm printing over Bluetooth SPP on Android/web, Ethernet LAN port 9100, and USB.",
      icon: Printer,
    },
    {
      name: "Clerk Organization Auth",
      category: "Access & Role Security",
      desc: "Role-scoped portals for Owners, Managers, Cashiers, Waiters, and Kitchen staff with audit logging.",
      icon: ShieldCheck,
    },
  ];

  const operationalHighlights = [
    {
      title: "Counter, Table QR & Waiter Ordering in Sync",
      desc: "Orders from the main POS counter, handheld waiter devices, and contactless table QR menus flow into one unified order queue and Kitchen Display System.",
      points: ["Dine-In, Takeaway & Delivery", "Split bills & table transfers", "Live KOT station routing"],
    },
    {
      title: "Mobile POS & Android Companion",
      desc: "Run counter billing, manage stock movements, inspect KDS status, and pair Bluetooth thermal printers directly from Android tablets and phones.",
      points: ["2-column mobile product grid", "Responsive tablet & phone layouts", "Consistent Light & Dark themes"],
    },
    {
      title: "Centralized Multi-Outlet Oversight",
      desc: "Switch between individual branches or consolidated multi-outlet views for sales analytics, purchase inwarding, and inter-branch stock transfers.",
      points: ["Branch-level stock valuation", "Purchase orders & receiving", "Low-stock reorder alerts"],
    },
  ];

  return (
    <section className="py-20 bg-background border-b border-border">
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-2xl mx-auto">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-primary/15 text-primary border border-primary/20">
            VERIFIED PLATFORM INTEGRATIONS
          </span>
          <h2 className="mt-3 text-2xl sm:text-4xl font-black text-foreground tracking-tight">
            Connected to the Tools Your Restaurant Uses Daily
          </h2>
          <p className="mt-3 text-sm sm:text-base text-muted-foreground leading-relaxed">
            Built-in integrations for digital payments, thermal hardware, WhatsApp invoicing, and role-based access control.
          </p>
        </div>

        <div className="mt-12 grid sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          {integrations.map((item, idx) => {
            const Icon = item.icon;
            return (
              <div
                key={idx}
                className="p-5 rounded-2xl bg-surface border border-border shadow-2xs hover:border-primary/30 hover:shadow-xs transition flex flex-col justify-between space-y-4"
              >
                <div>
                  <div className="h-10 w-10 rounded-xl bg-primary/15 text-primary flex items-center justify-center mb-3 shrink-0">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-primary">
                    {item.category}
                  </div>
                  <h3 className="mt-1 text-base font-bold text-foreground">{item.name}</h3>
                  <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed">{item.desc}</p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-10 grid lg:grid-cols-3 gap-6">
          {operationalHighlights.map((item, idx) => (
            <div
              key={idx}
              className="p-6 rounded-2xl bg-surface border border-border shadow-xs flex flex-col justify-between space-y-4"
            >
              <div>
                <h3 className="text-base font-bold text-foreground">{item.title}</h3>
                <p className="mt-2 text-xs text-muted-foreground leading-relaxed">{item.desc}</p>
              </div>
              <div className="pt-3 border-t border-border space-y-2">
                {item.points.map((pt) => (
                  <div key={pt} className="flex items-center gap-2 text-xs font-medium text-foreground">
                    <CheckCircle2 className="h-3.5 w-3.5 text-primary shrink-0" />
                    <span>{pt}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-10 text-center">
          <Link
            href="/integrations"
            className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface px-6 py-2.5 text-xs font-bold text-foreground hover:border-primary hover:text-primary transition"
          >
            <span>Explore All Integrations</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </section>
  );
}
