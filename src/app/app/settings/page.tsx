import Link from "next/link";
import { GstRateCard } from "@/components/app/settings/GstRateCard";
import { RestaurantDetailsCard } from "@/components/app/settings/RestaurantDetailsCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MessageSquare, Printer, ArrowRight } from "lucide-react";

export default function Settings() {
  return (
    <div className="space-y-6 text-foreground">
      <div>
        <h1 className="text-2xl font-black tracking-tight text-foreground">Restaurant Settings</h1>
        <p className="text-sm text-muted-foreground">Tenant configurations, WhatsApp &amp; Thermal Printer integrations, and security policies.</p>
      </div>

      <Link
        href="/app/settings/integrations"
        className="block rounded-2xl border border-primary/30 bg-primary/12 p-5 hover:bg-primary/20 transition shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-xl bg-primary text-primary-foreground grid place-items-center shrink-0">
              <MessageSquare className="h-5 w-5" />
            </div>
            <div>
              <div className="text-base font-black text-foreground">
                Integrations → WhatsApp Business &amp; Thermal Printing
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">
                Configure per-outlet Meta WhatsApp Cloud API invoice delivery, default printers (58mm/80mm), retry queues, and test runs.
              </div>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-5 py-2 text-xs font-bold text-primary-foreground">
            Open Integrations <ArrowRight className="h-3.5 w-3.5" />
          </span>
        </div>
      </Link>

      <div className="grid sm:grid-cols-3 gap-4">
        <Link href="/app/settings/appearance" className="rounded-2xl border border-border bg-surface p-5 hover:border-primary transition shadow-xs">
          <div className="flex items-center gap-2 font-bold text-sm text-foreground">
            Appearance &amp; Theme
          </div>
          <p className="text-xs text-muted-foreground mt-1">Switch Light, Dark, or System mode, density, and text scale.</p>
        </Link>
        <Link href="/app/settings/whatsapp" className="rounded-2xl border border-border bg-surface p-5 hover:border-primary transition shadow-xs">
          <div className="flex items-center gap-2 font-bold text-sm text-foreground">
            <MessageSquare className="h-4 w-4 text-primary" /> WhatsApp Invoicing Settings
          </div>
          <p className="text-xs text-muted-foreground mt-1">Manage Meta Cloud API tokens, templates, test pings, and delivery logs.</p>
        </Link>
        <Link href="/app/settings/printers" className="rounded-2xl border border-border bg-surface p-5 hover:border-primary transition shadow-xs">
          <div className="flex items-center gap-2 font-bold text-sm text-foreground">
            <Printer className="h-4 w-4 text-primary" /> Thermal Printer Devices
          </div>
          <p className="text-xs text-muted-foreground mt-1">Configure USB, LAN, BLE, or Local Bridge receipt printers per outlet.</p>
        </Link>
      </div>

      <RestaurantDetailsCard />

      <GstRateCard />

      <Card className="bg-surface border-border shadow-xs">
        <CardHeader>
          <CardTitle className="text-foreground">Restaurant Settings &amp; Legal</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-2 leading-relaxed">
          <div>GST and FSSAI numbers, receipt header and footer notes, service charge percentages, KOT, and table layout preferences are saved directly to your RestaurantSetting record.</div>
          <div>Country, time zone, and currency are tenant-level attributes that feed into tax calculations, report time-bucketing, and minor-unit currency formatting.</div>
        </CardContent>
      </Card>

      <Card className="bg-surface border-border shadow-xs">
        <CardHeader>
          <CardTitle className="text-foreground">Security &amp; Tenant Isolation</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground leading-relaxed">
          Your tenant ID is derived securely from server-authenticated session tokens. All monetary and stock movements run in atomic PostgreSQL transactions.
        </CardContent>
      </Card>
    </div>
  );
}
