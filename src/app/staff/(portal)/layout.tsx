export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { listActiveOrganizationsForUser } from "@/lib/organization-discovery";
import { getAuthenticatedUser, getOrganizationMembership } from "@/lib/server-auth";
import { getEffectivePermissions } from "@/lib/permissions";
import { StaffShell } from "@/components/staff/StaffShell";
import { ClerkActiveOrgSync } from "@/components/staff/ClerkActiveOrgSync";

export const metadata = {
  title: "RestroNex Staff Workspace",
  description: "Secure role-based staff application for restaurant operations.",
};

export default async function StaffLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getAuthenticatedUser();
  if (!user) {
    redirect("/staff/login");
  }

  const membership = await getOrganizationMembership(user.id);
  if (!membership) {
    redirect("/staff/login?error=no_membership");
  }

  if (membership.status !== "ACTIVE") {
    redirect("/staff/login?error=suspended");
  }

  // Fetch all user's active memberships strictly via tenant_discovery RLS helper
  const allMemberships = await listActiveOrganizationsForUser({
    userId: user.id,
    clerkUserId: user.clerkUserId ?? null,
    userEmail: user.email?.toLowerCase() ?? null,
  });

  const c = await cookies();
  const activeOutletCookie = c.get("restronex_outlet")?.value;
  const activeOutletId = membership.authorizedOutlets.some((o) => o.id === activeOutletCookie)
    ? activeOutletCookie
    : membership.authorizedOutlets[0]?.id || null;

  return (
    <>
      <ClerkActiveOrgSync clerkOrgId={membership.tenant.clerkOrgId} />
      <StaffShell
        user={{
          id: user.id,
          name: user.name,
          email: user.email,
          avatarUrl: user.avatarUrl,
        }}
        membership={{
          id: membership.id,
          role: membership.role,
          permissions: getEffectivePermissions(membership.role, membership.permissions),
          tenant: {
            id: membership.tenant.id,
            name: membership.tenant.name,
          },
          authorizedOutlets: membership.authorizedOutlets,
        }}
        activeOutletId={activeOutletId}
        allMemberships={allMemberships.map((m) => ({
          id: m.id,
          role: m.role,
          tenant: {
            id: m.tenant.id,
            name: m.tenant.name,
          },
        }))}
      >
        {children}
      </StaffShell>
    </>
  );
}
