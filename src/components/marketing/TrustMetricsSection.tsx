import { Printer, Receipt, ShieldCheck, Layers } from "lucide-react";

export default function TrustMetricsSection() {
  const pillars = [
    {
      value: "100%",
      label: "Paise-Accurate Ledger",
      sublabel: "Strict minor-unit integer GST & tax arithmetic with zero rounding drift",
      icon: Receipt,
    },
    {
      value: "3-Mode",
      label: "ESC/POS Thermal Printing",
      sublabel: "Bluetooth SPP, Ethernet LAN port 9100 & USB across 80mm and 58mm rolls",
      icon: Printer,
    },
    {
      value: "RLS",
      label: "Tenant Data Isolation",
      sublabel: "PostgreSQL Row-Level Security enforced per restaurant organization",
      icon: ShieldCheck,
    },
    {
      value: "Real-Time",
      label: "KDS & BOM Stock Sync",
      sublabel: "Instant kitchen ticket routing with recipe-level ingredient deduction",
      icon: Layers,
    },
  ];

  const supportedFormats = [
    "Fine Dine & Bistros",
    "QSR & Fast-Food Counters",
    "Cafes & Roasteries",
    "Pizzerias & Italian",
    "Bakeries & Dessert Parlors",
    "Cloud & Ghost Kitchens",
    "Food Courts",
    "Multi-Outlet Chains",
  ];

  return (
    <section className="py-14 sm:py-16 bg-background border-b border-border">
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-xl mx-auto">
          <span className="text-xs font-bold tracking-widest text-primary uppercase">
            ENGINEERED FOR SERVICE RELIABILITY
          </span>
          <h2 className="mt-2 text-2xl sm:text-3xl font-black text-foreground">
            Built Around Real Restaurant Operations
          </h2>
          <p className="mt-2 text-xs sm:text-sm text-muted-foreground">
            Every workflow is designed for peak-hour speed, audit-ready GST accounting, and multi-branch visibility.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          {pillars.map((item, idx) => {
            const Icon = item.icon;
            return (
              <div
                key={idx}
                className="p-5 sm:p-6 rounded-2xl bg-surface border border-border shadow-xs text-center space-y-2 hover:border-primary transition-colors"
              >
                <div className="h-10 w-10 rounded-2xl bg-primary/15 text-primary mx-auto grid place-items-center shrink-0">
                  <Icon className="h-5 w-5" />
                </div>
                <div className="text-2xl sm:text-3xl font-black text-foreground tracking-tight">
                  {item.value}
                </div>
                <div className="text-xs sm:text-sm font-bold text-foreground">{item.label}</div>
                <div className="text-[11px] text-muted-foreground leading-snug">{item.sublabel}</div>
              </div>
            );
          })}
        </div>

        <div className="mt-10 pt-8 border-t border-border">
          <div className="text-center text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-4">
            Purpose-built workflows for every hospitality format
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3">
            {supportedFormats.map((format, idx) => (
              <span
                key={idx}
                className="px-4 py-2 rounded-full bg-surface border border-border text-xs font-bold text-foreground shadow-2xs hover:border-primary transition-colors"
              >
                {format}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
