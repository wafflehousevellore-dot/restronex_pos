"use client";

import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ShieldCheck, Users } from "lucide-react";
import { STAFF_ROLES } from "@/lib/permissions";

// Roles with a permission set (FRD-AUTH-02). A membership still holding an older role without
// permissions (e.g. OUTLET_MANAGER) is shown as-is so the admin can see it and change it.
const ROLE_OPTIONS: readonly string[] = STAFF_ROLES;

export default function UsersAdminClient({
  initialUsers,
  primaryOwnerEmail,
}: {
  initialUsers: any[];
  primaryOwnerEmail: string;
}) {
  const [users, setUsers] = useState(initialUsers);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function updateMembershipRole(userId: string, membershipId: string, role: string) {
    setBusyId(membershipId);
    setMsg(null);
    try {
      const res = await fetch("/api/platform/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_MEMBERSHIP_ROLE",
          membershipId,
          role,
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Failed to update role");
      setUsers((prev) =>
        prev.map((u) =>
          u.id === userId
            ? {
                ...u,
                memberships: u.memberships.map((m: any) =>
                  m.id === membershipId ? { ...m, role } : m
                ),
              }
            : u
        )
      );
      setMsg(`✓ Updated organization membership role to ${role} (audit logged).`);
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6 text-foreground">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-foreground flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" />
            <span>Platform Users &amp; Access Control</span>
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage user workspace memberships. Primary Platform Owner privileges are strictly bound to verified{" "}
            <b className="text-foreground">{primaryOwnerEmail}</b>.
          </p>
        </div>
        {msg && (
          <span className="text-xs font-bold text-primary bg-primary/12 border border-primary/30 px-3.5 py-1.5 rounded-full">
            {msg}
          </span>
        )}
      </div>

      <div className="grid gap-3.5">
        {users.map((u) => {
          const isPrimaryOwner =
            u.isPlatformAdmin &&
            u.role === "PLATFORM_OWNER" &&
            u.email.toLowerCase() === primaryOwnerEmail.toLowerCase();

          return (
            <Card key={u.id} className="bg-surface border-border shadow-xs">
              <CardContent className="pt-5 pb-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-foreground text-sm">{u.name}</span>
                      {isPrimaryOwner ? (
                        <Badge className="bg-primary text-primary-foreground text-[11px]">
                          <ShieldCheck className="h-3 w-3 mr-1" /> PLATFORM_OWNER
                        </Badge>
                      ) : (
                        <Badge variant="secondary" className="bg-surface-secondary text-muted-foreground border-border text-[11px]">
                          CUSTOMER ({u.role})
                        </Badge>
                      )}
                      {u.clerkId ? (
                        <span className="text-[11px] font-mono text-primary bg-primary/12 px-2 py-0.5 rounded-full">
                          Clerk Linked
                        </span>
                      ) : (
                        <span className="text-[11px] font-mono text-warning bg-warning/10 px-2 py-0.5 rounded-full">
                          Local Staff Account
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground mt-1">{u.email}</div>
                  </div>
                  <div className="text-[11px] font-mono text-muted-foreground">
                    Joined {new Date(u.createdAt).toLocaleDateString("en-IN")}
                  </div>
                </div>

                {u.memberships?.length > 0 && (
                  <div className="border-t border-border pt-3 space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Organization Memberships
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2">
                      {u.memberships.map((m: any) => (
                        <div
                          key={m.id}
                          className="rounded-xl border border-border bg-surface-secondary px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-foreground truncate">{m.tenant?.name}</div>
                            <div className="text-[11px] text-muted-foreground truncate">{m.tenant?.slug}</div>
                          </div>
                          <select
                            value={m.role}
                            disabled={busyId === m.id}
                            onChange={(e) => updateMembershipRole(u.id, m.id, e.target.value)}
                            className="rounded-lg border border-border bg-surface-secondary px-2 py-1 text-[11px] font-semibold text-foreground"
                          >
                            {!ROLE_OPTIONS.includes(m.role) ? (
                              <option value={m.role}>{m.role} (no permissions)</option>
                            ) : null}
                            {ROLE_OPTIONS.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
