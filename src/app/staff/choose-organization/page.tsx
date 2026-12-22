export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import Link from "next/link";
import { getAuthenticatedUser } from "@/lib/server-auth";
import { withRlsTransaction } from "@/lib/rls-context";
import { ArrowRight, Building2 } from "lucide-react";
import { AuthScreen } from "@/components/auth/AuthScreen";

export default async function ChooseOrganizationPage() {
  const user = await getAuthenticatedUser();
  if (!user) {
    redirect("/staff/login");
  }

  const memberships = await withRlsTransaction(
    {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email?.toLowerCase() ?? null,
      accessMode: "tenant_discovery",
    },
    (tx) =>
      tx.membership.findMany({
        where: { userId: user.id, status: "ACTIVE", tenant: { status: "ACTIVE" } },
        include: {
          tenant: { select: { id: true, name: true, slug: true, status: true } },
          outletMembers: {
            where: { status: "ACTIVE", outlet: { status: "ACTIVE" } },
            include: { outlet: { select: { name: true } } },
          },
        },
        orderBy: { createdAt: "asc" },
      })
  );

  if (memberships.length === 0) {
    redirect("/staff/auth-callback");
  }

  if (memberships.length === 1) {
    redirect(`/staff/auth-callback?org=${memberships[0].tenantId}`);
  }

  return (
    <AuthScreen
      title="Select Restaurant"
      subtitle="You have access to more than one restaurant. Choose where you want to work today."
      footer={
        <>
          Signed in as <b className="text-foreground">{user.email}</b>.{" "}
          <Link href="/staff/login" className="font-semibold text-primary hover:underline">
            Sign out or switch user
          </Link>
        </>
      }
    >
      <ul className="space-y-3">
        {memberships.map((m) => {
          const outlets = m.outletMembers.map((om) => om.outlet.name);
          return (
            <li key={m.id}>
              <Link
                href={`/staff/auth-callback?org=${m.tenantId}`}
                className="group flex items-center gap-4 rounded-2xl border border-border bg-surface p-4 transition hover:border-primary hover:bg-surface-elevated"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
                  <Building2 className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-bold text-foreground">{m.tenant.name}</span>
                  <span className="block truncate text-sm text-muted-foreground">{[m.role, ...outlets].join(", ")}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
                  Enter <ArrowRight className="h-4 w-4" />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </AuthScreen>
  );
}
