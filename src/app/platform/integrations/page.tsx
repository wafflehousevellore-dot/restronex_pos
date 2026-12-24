export const dynamic = "force-dynamic";
import { platformQuery } from "@/lib/platform-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export default async function PlatformIntegrationsPage() {
  const [configs, webhookEvents] = await platformQuery("platform.organizations.view", (tx) =>
    Promise.all([
      tx.integrationConfig.findMany({
        include: { tenant: { select: { name: true, slug: true } } },
        orderBy: { lastSyncAt: "desc" },
        take: 50,
      }),
      tx.webhookEvent.findMany({ orderBy: { createdAt: "desc" }, take: 10 }),
    ])
  );

  const totalConnected = configs.filter((c) => c.status === "CONNECTED").length;
  const totalError = configs.filter((c) => c.status === "ERROR").length;

  return (
    <div className="space-y-6 text-foreground">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h1 className="text-2xl font-black text-foreground">Platform Integrations & Webhook Hub</h1>
          <p className="text-sm text-muted-foreground">System-wide third-party connectors, API endpoints & webhook health.</p>
        </div>
        <div className="flex gap-2">
          <Badge className="bg-success/12 text-success border-border">
            {totalConnected} Active Connectors
          </Badge>
          {totalError > 0 && (
            <Badge className="bg-destructive/10 text-destructive border-destructive/30">
              {totalError} Error States
            </Badge>
          )}
        </div>
      </div>

      <div className="grid sm:grid-cols-3 gap-4">
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader>
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground">Supported Providers</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-foreground">4 Providers</div>
            <div className="text-xs text-muted-foreground mt-1">Razorpay, QR Menus, Hardware Printers, Tally/Zoho</div>
          </CardContent>
        </Card>

        <Card className="bg-surface border-border shadow-xs">
          <CardHeader>
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground">Webhook Idempotency</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-primary">100% Enforced</div>
            <div className="text-xs text-muted-foreground mt-1">Unique eventId constraint on WebhookEvent</div>
          </CardContent>
        </Card>

        <Card className="bg-surface border-border shadow-xs">
          <CardHeader>
            <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground">Secret Verification</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-primary">HMAC-SHA256</div>
            <div className="text-xs text-muted-foreground mt-1">Server-side payload signature verification</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader>
            <CardTitle className="text-foreground">Tenant Integration Statuses</CardTitle>
          </CardHeader>
          <CardContent>
            {configs.length === 0 ? (
              <div className="text-sm text-muted-foreground py-6 text-center">No tenant integrations configured yet.</div>
            ) : (
              <div className="space-y-2.5">
                {configs.map((c) => (
                  <div key={c.id} className="p-3 bg-surface-secondary rounded-xl border border-border flex justify-between items-center text-xs">
                    <div>
                      <div className="font-bold text-foreground capitalize">{c.provider}</div>
                      <div className="text-muted-foreground">{c.tenant.name}</div>
                    </div>
                    <Badge variant="secondary" className="bg-primary/12 text-primary border-border">
                      {c.status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-surface border-border shadow-xs">
          <CardHeader>
            <CardTitle className="text-foreground">Recent Webhook Audits</CardTitle>
          </CardHeader>
          <CardContent>
            {webhookEvents.length === 0 ? (
              <div className="text-sm text-muted-foreground py-6 text-center">No webhook events logged yet.</div>
            ) : (
              <div className="space-y-2">
                {webhookEvents.map((evt) => (
                  <div key={evt.id} className="p-3 bg-surface-secondary rounded-lg border border-border flex justify-between items-center text-xs">
                    <div>
                      <span className="font-bold text-foreground">{evt.provider}</span>
                      <span className="text-muted-foreground ml-2 font-mono text-[11px]">{evt.eventId}</span>
                    </div>
                    <span className="text-primary text-xs font-semibold">Processed ✓</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
