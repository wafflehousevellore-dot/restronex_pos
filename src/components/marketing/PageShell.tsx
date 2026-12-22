
import Navbar from "./Navbar";
import Footer from "./Footer";
import Link from "next/link";

export function PageShell({ title, subtitle, children, badge }: { title: string; subtitle?: string; children: React.ReactNode; badge?: string }) {
  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <Navbar />
      <main className="flex-1 bg-surface-secondary text-foreground">
        {/* Hero */}
        <section className="relative overflow-hidden border-b border-border bg-gradient-to-b from-primary/10 via-background to-background">
          <div className="absolute -top-40 -right-40 h-[600px] w-[600px] rounded-full bg-primary/5 blur-[100px] pointer-events-none" />
          <div className="absolute -bottom-40 -left-40 h-[500px] w-[500px] rounded-full bg-primary/5 blur-[100px] pointer-events-none" />
          <div className="relative mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
            {badge && (
              <div className="inline-flex items-center gap-2 rounded-full border border-border bg-primary/12 px-3.5 py-1 text-xs font-semibold text-primary">
                <span className="h-2 w-2 rounded-full bg-primary animate-pulse" /> {badge}
              </div>
            )}
            <h1 className="mt-3 text-[32px] sm:text-[40px] lg:text-[46px] font-black tracking-tight leading-[1.05] text-foreground">
              {title}
            </h1>
            {subtitle && <p className="mt-3 max-w-2xl text-[15px] leading-7 text-muted-foreground">{subtitle}</p>}
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/sign-up" className="rounded-xl bg-primary px-6 py-2.5 text-sm font-bold text-primary-foreground hover:bg-primary-hover shadow-sm transition">
                Get Started →
              </Link>
              <Link href="/book-demo" className="rounded-xl border border-border bg-surface-elevated px-6 py-2.5 text-sm font-semibold text-foreground hover:bg-surface-hover shadow-xs transition">
                Book Demo
              </Link>
            </div>
          </div>
        </section>

        {/* Platform capability highlights — genuine technology badges */}
        <div className="bg-surface border-b border-border">
          <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8 py-3.5">
            <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-8 text-xs font-semibold text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-primary" /> Cloud POS Billing
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-primary" /> ESC/POS Thermal Printing (LAN / USB / BT)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-primary" /> Meta WhatsApp Cloud API
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-primary" /> Paise-Precision GST Math
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-primary" /> Multi-Tenant Data Isolation
              </span>
            </div>
          </div>
        </div>

        {/* Content */}
        <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8 py-10">{children}</div>
      </main>
      <Footer />
    </div>
  );
}
