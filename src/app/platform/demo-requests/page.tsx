export const dynamic = "force-dynamic";
import { normalizeTimeZone } from "@/lib/timezone";
import { platformQuery } from "@/lib/platform-query";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export default async function DemoRequestsAdmin(){
  const list = await platformQuery("platform.organizations.view", (tx) => tx.demoRequest.findMany({ orderBy: { createdAt: "desc" } }));

  return (
    <div className="space-y-6 text-foreground">
      <div>
        <h1 className="text-2xl font-black text-foreground">Demo Requests Pipeline</h1>
        <p className="text-sm text-muted-foreground">Prospective restaurant operators requesting platform walkthroughs.</p>
      </div>

      <div className="grid gap-3.5">
        {list.map(d=> (
          <Card key={d.id} className="bg-surface border-border shadow-xs">
            <CardContent className="pt-5 pb-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-foreground text-base">{d.name} • {d.restaurantName}</div>
                  <div className="text-sm text-muted-foreground mt-0.5">{d.email} • {d.phone} • {d.city}</div>
                  <div className="text-xs text-muted-foreground mt-1 italic">{d.message||"—"}</div>
                </div>
                <Badge variant="secondary" className="bg-primary/12 text-primary border-border self-start sm:self-center">
                  {d.status}
                </Badge>
              </div>
              <div className="text-xs text-muted-foreground mt-2 pt-2 border-t border-border">
                Requested: {new Date(d.createdAt).toLocaleString("en-IN", { timeZone: normalizeTimeZone() })}
              </div>
            </CardContent>
          </Card>
        ))}
        {list.length===0 && (
          <Card className="p-8 text-center bg-surface border-border">
            <CardContent className="text-sm text-muted-foreground">No demo requests recorded yet.</CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
