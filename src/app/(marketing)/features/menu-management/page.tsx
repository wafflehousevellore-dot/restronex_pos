import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "One menu, single source of truth across dining and aggregators",
  description: "One menu, single source of truth across dining and aggregators Built for restaurants, cafes, and food businesses across India.",
  alternates: {
    canonical: "https://www.restronexpos.com/features/menu-management",
  },
  openGraph: {
    title: "One menu, single source of truth across dining and aggregators | RestroNex",
    description: "One menu, single source of truth across dining and aggregators Built for restaurants, cafes, and food businesses across India.",
    url: "https://www.restronexpos.com/features/menu-management",
  },
};

import { PageShell } from "@/components/marketing/PageShell";
import Link from "next/link";

export default function Page() {
  const bullets = [
    "Hierarchical category and sub-category builder",
    "Modifiers, variants, and addon groups with min/max rules",
    "One-click 86 / Out of Stock toggle across channels",
    "Tax category assignment and dietary badges (Veg, Non-Veg, Vegan)",
    "Happy hour and dynamic time-based pricing rules",
    "Full recipe linking for real-time inventory deduction",
  ] as const;
  const flows = [
    "Create category → add item with photo & pricing → assign tax & modifiers → link raw ingredients → publish live",
  ] as const;

  return (
    <PageShell title="Menu Management" subtitle="One menu, single source of truth across dining and aggregators" badge="Feature • RestroNex">
      <div className="grid lg:grid-cols-[1.2fr_0.8fr] gap-6">
        <div className="rounded-2xl border border-border bg-surface p-6 sm:p-8 shadow-xs">
          <div className="text-base font-bold text-foreground">What&apos;s included</div>
          <ul className="mt-4 space-y-3 text-sm text-muted-foreground">
            {bullets.map((b) => (
              <li key={b} className="flex items-center gap-3">
                <span className="text-primary font-bold">✓</span>
                <span>{b}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-2xl border border-border bg-surface p-6 sm:p-8 shadow-xs flex flex-col justify-between">
          <div>
            <div className="text-base font-bold text-foreground">How it works</div>
            <ol className="mt-4 list-decimal pl-5 space-y-2 text-sm text-muted-foreground">
              {flows.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </div>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/sign-up"
              className="rounded-xl bg-primary px-6 py-2.5 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition shadow-xs"
            >
              Get started
            </Link>
            <Link
              href="/book-demo"
              className="rounded-xl border border-border bg-surface-elevated px-6 py-2.5 text-sm font-semibold text-foreground hover:bg-surface-hover transition shadow-xs"
            >
              Book demo
            </Link>
          </div>
        </div>
      </div>
      <div className="mt-6 rounded-2xl border border-border bg-surface p-5 text-sm text-muted-foreground shadow-xs">
        Menu changes sync instantly to POS terminals, QR digital menus, and third-party delivery partners without restarting apps.
      </div>
    </PageShell>
  );
}
