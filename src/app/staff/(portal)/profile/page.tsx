export const dynamic = "force-dynamic";

import { requireStaffContext } from "@/lib/server-auth";
import { ShieldCheck, Store, Building2, Check, Key } from "lucide-react";
import { ALL_PERMISSIONS, getEffectivePermissions } from "@/lib/permissions";

export const metadata = {
  title: "My Staff Profile — RestroNex Staff",
};

export default async function StaffProfilePage() {
  const { user, membership } = await requireStaffContext();
  const permissions: string[] = getEffectivePermissions(membership.role, membership.permissions);
  const isOwner = membership.role === "OWNER";

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="bg-surface rounded-2xl p-6 sm:p-8 border border-border shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center gap-5">
          <div className="w-16 h-16 rounded-2xl bg-primary/12 border border-primary/30 flex items-center justify-center text-primary font-bold text-2xl shadow-xs shrink-0">
            {user.name.slice(0, 2).toUpperCase()}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-black text-foreground">{user.name}</h1>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-primary/12 text-primary">
                {membership.role}
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">{user.email}</p>
            <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
              <Building2 className="w-3.5 h-3.5 text-primary" />
              {membership.tenant.name}
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Organization & Outlets */}
        <div className="bg-surface rounded-2xl p-6 border border-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-border">
            <Store className="w-4 h-4 text-primary" />
            <h2 className="text-sm font-bold text-foreground">Assigned Outlets</h2>
          </div>

          <div className="space-y-2">
            {membership.authorizedOutlets.length > 0 ? (
              membership.authorizedOutlets.map((o) => (
                <div
                  key={o.id}
                  className="p-3 rounded-xl bg-surface-secondary border border-border flex items-center justify-between text-xs"
                >
                  <span className="font-semibold text-foreground">{o.name}</span>
                  <span className="text-[11px] text-muted-foreground">ID: {o.id.slice(0, 8)}...</span>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground">All organization outlets accessible.</p>
            )}
          </div>
        </div>

        {/* Security & Authentication */}
        <div className="bg-surface rounded-2xl p-6 border border-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-border">
            <ShieldCheck className="w-4 h-4 text-primary" />
            <h2 className="text-sm font-bold text-foreground">Security & Session Status</h2>
          </div>

          <div className="space-y-2.5 text-xs text-muted-foreground">
            <div className="flex justify-between py-1.5 border-b border-border">
              <span className="text-muted-foreground">Account Status</span>
              <span className="font-bold text-primary capitalize">{membership.status}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-border">
              <span className="text-muted-foreground">Authentication Provider</span>
              <span className="font-medium text-foreground">Clerk Enterprise Auth</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-border">
              <span className="text-muted-foreground">Multi-Tenant Isolation</span>
              <span className="font-medium text-success">Enforced & Active</span>
            </div>
            <div className="flex justify-between py-1.5">
              <span className="text-muted-foreground">User ID</span>
              <span className="font-mono text-[11px] text-muted-foreground">{user.id}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Granted Permissions List */}
      <div className="bg-surface rounded-2xl p-6 sm:p-8 border border-border shadow-xs space-y-4">
        <div className="flex items-center gap-2 pb-3 border-b border-border">
          <Key className="w-4 h-4 text-primary" />
          <h2 className="text-sm font-bold text-foreground">Role Capabilities & Permissions</h2>
        </div>

        <p className="text-xs text-muted-foreground">
          The following system capabilities are authorized for your employee role:
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {ALL_PERMISSIONS.map((perm) => {
            const has = isOwner || permissions.includes(perm);
            return (
              <div
                key={perm}
                className={`p-2.5 rounded-xl border text-xs flex items-center justify-between ${
                  has
                    ? "bg-success/12 border-success/30 text-foreground"
                    : "bg-surface-secondary border-border text-muted-foreground"
                }`}
              >
                <span className="font-mono text-[11px]">{perm}</span>
                {has ? (
                  <Check className="w-3.5 h-3.5 text-success" />
                ) : (
                  <span className="text-[11px] text-muted-foreground">—</span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
