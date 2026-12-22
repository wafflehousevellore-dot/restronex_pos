import Link from "next/link";
import { ArrowRight, Building2, UtensilsCrossed } from "lucide-react";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { authPrimaryButton, authSecondaryButton } from "@/components/auth/auth-styles";

export const metadata = {
  title: "Sign In to RestroNex — Select Portal",
  description: "Choose your RestroNex portal: Restaurant Owner & Admin or Staff Workspace (POS & KDS).",
};

const PORTALS = [
  {
    icon: Building2,
    title: "Restaurant Owner",
    text: "Menu, outlets, team, payments and reports.",
    href: "/owner/login",
    cta: "Sign In as Owner",
    button: authPrimaryButton,
    ask: "New restaurant owner?",
    askHref: "/owner/signup",
    askCta: "Sign up free",
  },
  {
    icon: UtensilsCrossed,
    title: "Staff Member",
    text: "POS billing, kitchen display, tables and stock.",
    href: "/staff/login",
    cta: "Sign In to Staff Portal",
    button: authSecondaryButton,
    ask: "Have an invitation code?",
    askHref: "/staff/accept-invitation",
    askCta: "Accept invitation",
  },
];

export default function LoginPage() {
  return (
    <AuthScreen
      wide
      title="Choose Your Portal"
      subtitle="Pick how you work in the restaurant."
      footer={
        <nav aria-label="More" className="flex flex-wrap gap-x-6 gap-y-2">
          {[
            ["Home", "/"],
            ["Pricing", "/pricing"],
            ["Contact Support", "/contact"],
            ["Platform Admin", "/platform"],
          ].map(([label, href]) => (
            <Link key={href} href={href} className="py-1 hover:text-foreground">
              {label}
            </Link>
          ))}
        </nav>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {PORTALS.map((p) => (
          <section key={p.href} className="flex flex-col rounded-2xl border border-border bg-surface p-5 sm:p-6">
            <div className="flex items-center gap-3 sm:block">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
                <p.icon className="h-6 w-6" />
              </span>
              <h2 className="text-lg font-bold sm:mt-4">{p.title}</h2>
            </div>
            <p className="mt-2 flex-1 text-sm leading-relaxed text-muted-foreground">{p.text}</p>
            <Link href={p.href} className={`mt-5 ${p.button}`}>
              {p.cta} <ArrowRight className="h-4 w-4" />
            </Link>
            <p className="mt-3 text-sm text-muted-foreground">
              {p.ask}{" "}
              <Link href={p.askHref} className="font-semibold text-primary hover:underline">
                {p.askCta}
              </Link>
            </p>
          </section>
        ))}
      </div>
    </AuthScreen>
  );
}
