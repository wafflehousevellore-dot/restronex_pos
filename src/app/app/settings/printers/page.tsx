import PrinterSettingsPanel from "@/components/app/PrinterSettingsPanel";
import Link from "next/link";

export default function PrintersSettingsPage() {
  return (
    <div className="space-y-6 text-foreground">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-foreground">Devices &amp; Thermal Printers</h1>
          <p className="text-sm text-muted-foreground">
            ESC/POS hardware • USB / LAN / BLE / Local Print Bridge • 58mm &amp; 80mm per-outlet defaults
          </p>
        </div>
        <Link
          href="/app/settings/integrations"
          className="rounded-xl border border-border bg-surface-elevated px-4 py-2 text-xs font-bold text-primary hover:bg-surface-hover"
        >
          Unified WhatsApp &amp; Printing Hub →
        </Link>
      </div>
      <PrinterSettingsPanel />
    </div>
  );
}
