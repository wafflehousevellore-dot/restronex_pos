import BoxlyPricingRestroNex from "@/components/ui/boxly-pricing-restronex";
import Link from "next/link";

export const metadata = {
  title: "Pricing — Boxly Integration Demo | RestroNex",
  description: "Boxly pricing integrated and RestroNex-themed variant — on the shared RestroNex theme.",
};

export default function BoxlyPricingDemoPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="sticky top-0 z-50 border-b border-border bg-surface/90 backdrop-blur px-6 py-3.5 flex items-center justify-between shadow-xs">
        <div className="flex items-center gap-3">
          <Link
            href="/pricing"
            className="text-xs font-semibold text-muted-foreground hover:text-foreground border border-border bg-surface-elevated rounded-xl px-3.5 py-1.5 transition"
          >
            ← Back to Pricing
          </Link>
          <span className="text-xs text-muted-foreground">Boxly Layout Demo</span>
        </div>
        <span className="hidden sm:inline text-xs text-primary border border-primary/30 bg-primary/12 rounded-full px-3.5 py-1 font-medium">
          Shared RestroNex theme
        </span>
      </div>

      {/* RestroNex Boxly layout */}
      <div className="py-8">
        <div className="mx-auto max-w-6xl px-4 pb-6">
          <p className="text-xs font-bold tracking-widest text-primary uppercase">RESTRONEX ADAPTED (BOXLY COMPONENT)</p>
          <p className="text-xs text-muted-foreground mt-1">
            src/components/ui/boxly-pricing-restronex.tsx — wired to pricingPlans + formatINR
          </p>
        </div>
        <BoxlyPricingRestroNex />
      </div>

      <div className="mx-auto max-w-3xl px-4 py-12 text-xs leading-6 text-muted-foreground border-t border-border">
        <p className="font-bold text-foreground text-sm">Design & Integration Notes</p>
        <ul className="mt-3 list-disc pl-4 space-y-1.5">
          <li>Uses the shared design tokens for background, cards, coral accent and text.</li>
          <li>Dependencies: <code>lucide-react</code>, <code>src/components/ui/button.tsx</code>.</li>
          <li>Responsive: 3-column desktop grid with stacked mobile view; highlighted popular card elevated with border and subtle tint.</li>
          <li>Links directly to unified checkout and registration flows.</li>
        </ul>
      </div>
    </div>
  );
}
