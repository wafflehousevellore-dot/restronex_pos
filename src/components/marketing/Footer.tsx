import Link from "next/link";
import { brand } from "@/lib/brand";
import { Logo } from "@/components/Logo";

export default function Footer() {
  return (
    <footer className="bg-surface text-foreground border-t border-border">
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid md:grid-cols-4 gap-8">
          <div className="md:col-span-1">
            <Link href="/" className="inline-block"><Logo variant="light" /></Link>
            <p className="mt-3 text-sm text-muted-foreground leading-6">{brand.description} Built for India&apos;s restaurants — secure, fast, and offline-ready.</p>
            <div className="mt-4 text-xs text-muted-foreground leading-relaxed space-y-1">
              <div>{brand.contact.address}</div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <a href={brand.contact.mailtoUrl} className="hover:text-primary underline-offset-2 hover:underline font-medium">
                  {brand.contact.email}
                </a>
                <span>•</span>
                <a href={brand.contact.telUrl} className="hover:text-primary underline-offset-2 hover:underline font-medium">
                  {brand.contact.phone}
                </a>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              <span className="rounded-full border border-border bg-primary/15 text-primary px-3 py-1 font-medium">POS • Billing • KOT/KDS</span>
              <span className="rounded-full border border-border bg-primary/15 text-primary px-3 py-1 font-medium">Inventory • Reports</span>
              <span className="rounded-full border border-border bg-primary/15 text-primary px-3 py-1 font-medium">Multi-outlet</span>
            </div>
          </div>
          <div>
            <div className="text-sm font-bold text-foreground">Product</div>
            <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
              <li><Link href="/poss" className="hover:text-primary transition-colors">POS Overview</Link></li>
              <li><Link href="/invoice" className="hover:text-primary transition-colors">GST Invoicing</Link></li>
              <li><Link href="/features" className="hover:text-primary transition-colors">Features</Link></li>
              <li><Link href="/integrations" className="hover:text-primary transition-colors">Integrations</Link></li>
              <li><Link href="/pricing" className="hover:text-primary transition-colors">Pricing</Link></li>
              <li><Link href="/solutions" className="hover:text-primary transition-colors">Solutions</Link></li>
              <li><Link href="/owner/login" className="hover:text-primary transition-colors font-medium">Owner Portal</Link></li>
              <li><Link href="/staff/login" className="hover:text-primary transition-colors font-medium">Staff Portal</Link></li>
            </ul>
          </div>
          <div>
            <div className="text-sm font-bold text-foreground">Company</div>
            <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
              <li><Link href="/about" className="hover:text-primary transition-colors">About Us</Link></li>
              <li><Link href="/contact" className="hover:text-primary transition-colors">Contact</Link></li>
              <li><Link href="/book-demo" className="hover:text-primary transition-colors">Book Demo</Link></li>
              <li><Link href="/faq" className="hover:text-primary transition-colors">FAQ</Link></li>
            </ul>
          </div>
          <div>
            <div className="text-sm font-bold text-foreground">Subscribe Newsletter</div>
            <div className="mt-3 flex flex-col xl:flex-row gap-2">
              <input placeholder="Enter Your Email..." className="min-w-0 w-full flex-1 rounded-xl border border-border bg-background px-4 py-2.5 text-sm placeholder:text-muted-foreground text-foreground outline-none focus:border-primary focus:bg-surface" />
              <button className="shrink-0 rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-primary-foreground hover:bg-primary-hover transition-colors shadow-xs">Subscribe</button>
            </div>
            <div className="mt-4 text-xs text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>Support:</span>
              <a href={brand.contact.mailtoUrl} className="hover:text-primary underline-offset-2 hover:underline font-medium">
                {brand.contact.supportEmail}
              </a>
              <span>•</span>
              <a href={brand.contact.telUrl} className="hover:text-primary underline-offset-2 hover:underline font-medium">
                {brand.contact.phone}
              </a>
              <span>•</span>
              <a
                href={brand.contact.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline font-semibold"
              >
                WhatsApp Support
              </a>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <a
                href={brand.contact.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-background text-xs font-semibold text-primary hover:bg-primary/15 transition-colors"
              >
                💬 WhatsApp Chat
              </a>
              <a
                href={brand.contact.telUrl}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-background text-xs font-semibold text-foreground hover:bg-surface transition-colors"
              >
                📞 Direct Call
              </a>
              <a
                href={brand.contact.mailtoUrl}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-background text-xs font-semibold text-foreground hover:bg-surface transition-colors"
              >
                ✉ Email Desk
              </a>
            </div>
          </div>
        </div>
        <div className="mt-10 border-t border-border pt-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 text-xs text-muted-foreground">
          <div>© {new Date().getFullYear()} RestroNex. All rights reserved.</div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Link href="/terms" className="hover:text-primary transition-colors">Terms &amp; Conditions</Link>
            <Link href="/privacy" className="hover:text-primary transition-colors">Privacy Policy</Link>
            <Link href="/refund-policy" className="hover:text-primary transition-colors">Refund Policy</Link>
            <Link href="/faq" className="hover:text-primary transition-colors">FAQ</Link>
            <span className="text-foreground" aria-hidden="true">|</span>
            <Link href="/owner/login" className="text-muted-foreground hover:text-primary transition-colors font-medium">
              Owner Login
            </Link>
            <Link href="/staff/login" className="text-muted-foreground hover:text-primary transition-colors font-medium">
              Staff Login
            </Link>
            <Link href="/platform" className="text-muted-foreground hover:text-primary transition-colors font-medium">
              Platform Admin
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
