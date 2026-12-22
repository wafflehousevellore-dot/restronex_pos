"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Building2, ChevronRight, Users } from "lucide-react";

export default function OrganizationClient({ initialOrgs }: { initialOrgs: any[] }) {
  const router = useRouter();
  const [orgs, setOrgs] = useState<any[]>(initialOrgs);
  const [creating, setCreating] = useState(false);
  const [msg, setMsg] = useState<string|null>(null);

  async function refresh(){
    const j = await apiFetch("/api/tenants").then(r=>r.json()).catch(()=>[]);
    if (Array.isArray(j)) setOrgs(j);
  }

  async function selectOrg(tenantId: string){
    setMsg(null);
    const res = await fetch("/api/tenants/select", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tenantId }),
      credentials: "same-origin",
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      setMsg(errBody.error || "Not authorized to switch to this organization.");
      return;
    }
    router.push("/app/dashboard");
  }

  async function createOrg(e: React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    setCreating(true); setMsg(null);
    const fd = new FormData(e.currentTarget);
    const body = Object.fromEntries(fd.entries());
    const res = await apiFetch("/api/tenants", { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify(body) });
    const j = await res.json();
    if (!res.ok) setMsg(j.error || "Failed");
    else {
      setMsg(`Created ${j.slug} — ${j.tenantId}`);
      await refresh();
      setTimeout(()=> selectOrg(j.tenantId), 500);
    }
    setCreating(false);
  }

  return (
    <div className="space-y-6 text-foreground">
      <div>
        <h1 className="text-2xl font-black text-foreground">Your Restaurants</h1>
        <p className="text-sm text-muted-foreground">Tenant isolated • Switch restaurant context anytime</p>
      </div>

      {msg && (
        <div className="rounded-xl bg-primary/12 border border-primary/30 text-primary p-3 text-sm font-semibold">
          {msg}
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-6">
        <Card className="bg-surface border-border shadow-xs">
          <CardHeader>
            <CardTitle className="text-foreground flex items-center gap-2">
              <Building2 className="h-4 w-4 text-primary" /> Your Restaurants
            </CardTitle>
            <p className="text-xs text-muted-foreground">Select an outlet to enter its workspace</p>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {orgs.length===0 ? (
              <div className="text-sm text-muted-foreground py-8 border border-dashed border-border rounded-xl text-center bg-surface-secondary">
                No restaurant businesses found. Create your first restaurant in the form to the right.
              </div>
            ) : (
              orgs.map((m:any)=> (
                <div key={m.tenant?.id || m.id} className="flex items-center justify-between rounded-xl border border-border bg-surface-secondary px-4 py-3 hover:bg-surface-elevated hover:shadow-xs transition">
                  <div>
                    <div className="text-sm font-bold text-foreground">{m.tenant?.name || m.name}</div>
                    <div className="text-xs text-muted-foreground">{m.tenant?.businessType || m.businessType} • {m.role} • {m.tenant?.slug || m.slug}</div>
                  </div>
                  <Button
                    onClick={()=>selectOrg(m.tenant?.id || m.tenantId)}
                    className="rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs px-4 py-1.5 h-8 shadow-xs"
                  >
                    Select <ChevronRight className="h-3 w-3 ml-1" />
                  </Button>
                </div>
              ))
            )}
            <div className="text-xs text-muted-foreground pt-2">Multi-tenant architecture enforces strict data isolation between restaurants.</div>
          </CardContent>
        </Card>

        <Card className="bg-surface border-border shadow-xs">
          <CardHeader>
            <CardTitle className="text-foreground flex items-center gap-2">
              <Users className="h-4 w-4 text-primary" /> Create New Restaurant
            </CardTitle>
            <p className="text-xs text-muted-foreground">Initializes Tenant + Owner Membership + GST defaults</p>
          </CardHeader>
          <CardContent>
            <form onSubmit={createOrg} className="space-y-3">
              <div>
                <Label className="text-muted-foreground text-xs font-semibold">Restaurant Name *</Label>
                <Input name="name" required placeholder="e.g. Spice Route" className="mt-1 bg-surface border-border text-foreground text-sm" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-muted-foreground text-xs font-semibold">Business Type</Label>
                  <Input name="businessType" defaultValue="Casual Dining" className="mt-1 bg-surface border-border text-foreground text-sm" />
                </div>
                <div>
                  <Label className="text-muted-foreground text-xs font-semibold">Phone</Label>
                  <Input name="phone" defaultValue="+91 98765 43210" className="mt-1 bg-surface border-border text-foreground text-sm" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-muted-foreground text-xs font-semibold">Email</Label>
                  <Input name="email" placeholder="owner@restaurant.com" className="mt-1 bg-surface border-border text-foreground text-sm" />
                </div>
                <div>
                  <Label className="text-muted-foreground text-xs font-semibold">City</Label>
                  <Input name="city" defaultValue="Bengaluru" className="mt-1 bg-surface border-border text-foreground text-sm" />
                </div>
              </div>
              <div>
                <Label className="text-muted-foreground text-xs font-semibold">Address</Label>
                <Input name="address" defaultValue="Koramangala, Bengaluru" className="mt-1 bg-surface border-border text-foreground text-sm" />
              </div>
              <div>
                <Label className="text-muted-foreground text-xs font-semibold">GSTIN (Optional)</Label>
                <Input
                  name="gstNumber"
                  placeholder="Optional (15-character GSTIN)"
                  className="mt-1 bg-surface border-border text-foreground text-sm"
                />
              </div>
              <Button
                type="submit"
                disabled={creating}
                className="w-full rounded-full bg-primary hover:bg-primary-hover text-primary-foreground font-bold py-2.5 shadow-xs transition"
              >
                {creating ? "Creating..." : "Create Restaurant →"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
