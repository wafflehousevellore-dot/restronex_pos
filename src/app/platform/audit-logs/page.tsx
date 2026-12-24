export const dynamic = "force-dynamic";
import { normalizeTimeZone } from "@/lib/timezone";
import { platformQuery } from "@/lib/platform-query";
import { Card, CardContent } from "@/components/ui/card";

export default async function PlatformAuditLogs(){
  const logs = await platformQuery("platform.audit.view", (tx) => tx.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 50 }));

  return (
    <div className="space-y-6 text-foreground">
      <div>
        <h1 className="text-2xl font-black text-foreground">Platform Audit Logs</h1>
        <p className="text-sm text-muted-foreground">Immutable system-wide events and tenant operations.</p>
      </div>

      <Card className="bg-surface border-border shadow-xs">
        <CardContent className="pt-5 pb-5 space-y-2 text-sm">
          {logs.map(l=> (
            <div key={l.id} className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-border py-2.5 text-xs">
              <span className="text-foreground">
                <strong className="text-primary font-bold">{l.action}</strong> • {l.entity} {l.entityId?.slice(0,8)}
              </span>
              <span className="text-muted-foreground mt-1 sm:mt-0 font-mono">
                {new Date(l.createdAt).toLocaleString("en-IN", { timeZone: normalizeTimeZone() })} {l.tenantId?`• tenant ${l.tenantId.slice(0,8)}`:""}
              </span>
            </div>
          ))}
          {logs.length===0 && <div className="text-muted-foreground py-4 text-center">No platform logs recorded yet.</div>}
        </CardContent>
      </Card>
    </div>
  );
}
