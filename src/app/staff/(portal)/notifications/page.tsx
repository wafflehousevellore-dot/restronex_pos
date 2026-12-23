export const dynamic = "force-dynamic";

import { normalizeTimeZone } from "@/lib/timezone";
import { requireStaffContext } from "@/lib/server-auth";
import { withRlsTransaction } from "@/lib/rls-context";
import { Bell, CheckCircle2, Clock, ChefHat, ShoppingCart } from "lucide-react";

export const metadata = {
  title: "Staff Notifications — RestroNex Staff",
};

export default async function StaffNotificationsPage() {
  const { user, membership } = await requireStaffContext();

  const auditLogs = await withRlsTransaction(
    {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email?.toLowerCase() ?? null,
      tenantId: membership.tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member",
    },
    (tx) =>
      tx.auditLog.findMany({
        where: { tenantId: membership.tenantId },
        orderBy: { createdAt: "desc" },
        take: 20,
      })
  );

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="bg-surface rounded-2xl p-6 sm:p-8 border border-border shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-primary/12 text-primary flex items-center justify-center shrink-0">
            <Bell className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-2xl font-black text-foreground">Station Activity & Notifications</h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              Live updates and operational audit alerts for {membership.tenant.name}.
            </p>
          </div>
        </div>
      </div>

      <div className="bg-surface rounded-2xl p-6 border border-border shadow-xs space-y-3">
        <h2 className="text-sm font-bold text-foreground mb-4">Recent Station Events</h2>

        {auditLogs.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted-foreground">
            No recent activity logged for this workspace.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {auditLogs.map((log) => {
              const isKitchen = log.action.includes("KITCHEN") || log.action.includes("KOT");
              const isOrder = log.action.includes("ORDER");
              const isStaff = log.action.includes("STAFF");

              return (
                <div key={log.id} className="py-3.5 flex items-start gap-3">
                  <div className="p-2 rounded-xl bg-surface-secondary border border-border text-muted-foreground mt-0.5">
                    {isKitchen ? (
                      <ChefHat className="w-4 h-4 text-warning" />
                    ) : isOrder ? (
                      <ShoppingCart className="w-4 h-4 text-primary" />
                    ) : isStaff ? (
                      <CheckCircle2 className="w-4 h-4 text-info" />
                    ) : (
                      <Clock className="w-4 h-4 text-muted-foreground" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-foreground">
                      {log.action.replace(/_/g, " ")}
                    </p>
                    <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                      {log.entity} {log.entityId ? `• ${log.entityId}` : ""}
                    </p>
                  </div>
                  <div className="text-[11px] text-muted-foreground whitespace-nowrap">
                    {new Date(log.createdAt).toLocaleTimeString("en-IN", {
                      timeZone: normalizeTimeZone(membership.tenant.timeZone),
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
