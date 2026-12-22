import type { Prisma } from "@/generated/prisma/client";
import { ALL_PERMISSIONS, type PermissionKey } from "@/lib/permissions";
import { hasPermission, type OrganizationMembership } from "@/lib/server-auth";

function forbidden(message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status: 403 });
}

/**
 * Nobody may hand out more access than they hold. Used wherever staff access is created or changed.
 *
 *  - Custom permissions: Owner and Head Office may grant any; everyone else only ones they have.
 *  - Outlets: a non-owner may assign only outlets they can use themselves. A Manager with no outlet
 *    assigned covers the whole restaurant, so only someone who covers it all may create one.
 */
export async function assertMayGrantAccess(
  tx: Prisma.TransactionClient,
  granter: OrganizationMembership,
  grant: { role: string; permissions?: unknown; outletIds: string[] }
): Promise<void> {
  if (granter.role === "OWNER") return;

  if (Array.isArray(grant.permissions) && granter.role !== "HEAD_OFFICE") {
    const missing = grant.permissions.filter(
      (p) => ALL_PERMISSIONS.includes(p as PermissionKey) && !hasPermission(granter, p as PermissionKey)
    );
    if (missing.length > 0) {
      throw forbidden(`You cannot grant permissions you do not have: ${missing.join(", ")}`);
    }
  }

  const own = new Set(granter.authorizedOutlets.map((o) => o.id));
  if (grant.outletIds.some((id) => !own.has(id))) {
    throw forbidden("You can only assign staff to outlets you have access to");
  }
  if (grant.outletIds.length === 0 && ["MANAGER", "HEAD_OFFICE"].includes(grant.role)) {
    // Same rule as getOrganizationMembership. Counting outlets would not work: RLS hides the others.
    const coversEveryOutlet =
      ["MANAGER", "HEAD_OFFICE"].includes(granter.role) &&
      !granter.outletId &&
      (await tx.outletMember.count({ where: { membershipId: granter.id, status: "ACTIVE" } })) === 0;
    if (!coversEveryOutlet) {
      throw forbidden("Choose at least one of your outlets for this manager");
    }
  }
}
