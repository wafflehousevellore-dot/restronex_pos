import WhatsAppSettingsPanel from "@/components/app/WhatsAppSettingsPanel";
import Link from "next/link";

export default function WhatsAppSettingsPage() {
  return (
    <div className="space-y-6 text-foreground">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">WhatsApp Business Invoicing</h1>
          <p className="text-sm text-muted-foreground">
            Official Meta Cloud API • Automated invoice delivery • Utility templates &amp; opt-out enforcement
          </p>
        </div>
        <Link
          href="/app/settings/integrations"
          className="rounded-xl border border-border bg-surface-elevated px-4 py-2 text-xs font-bold text-primary hover:bg-surface-hover"
        >
          Unified WhatsApp &amp; Printing Hub →
        </Link>
      </div>
      <WhatsAppSettingsPanel />
    </div>
  );
}
