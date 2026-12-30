/**
 * RestroNex Server-Side Authorization & Multi-Tenant Access Control
 * Enforces Clerk authentication, organization membership status, outlet scoping,
 * granular permission keys, and subscription entitlements on the server.
 */

import { cookies, headers } from "next/headers";
import { cache } from "react";
import { NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { getSession, type AuthDiagnosticCode } from "@/lib/auth";
import { hasPermission as checkHasPermission, PermissionKey } from "@/lib/permissions";
import { getEntitlements, Entitlements } from "@/lib/entitlements";
import { withOptionalRlsTransaction, withRlsTransaction } from "@/lib/rls-context";
import { effectiveClerkId } from "@/lib/security/legacy-credentials";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  avatarUrl?: string | null;
  clerkUserId?: string | null;
  isPlatformAdmin: boolean;
}

export interface OrganizationMembership {
  id: string;
  userId: string;
  tenantId: string;
  role: string;
  status: string;
  outletId: string | null;
  permissions: string[];
  tenant: {
    id: string;
    name: string;
    slug: string;
    status: string;
    onboardingComplete: boolean;
    clerkOrgId?: string | null;
    timeZone?: string | null;
  };
  staffProfile?: {
    id: string;
    fullName: string;
    jobTitle?: string | null;
    employeeCode?: string | null;
    phone?: string | null;
  } | null;
  authorizedOutlets: {
    id: string;
    name: string;
    slug: string;
  }[];
}

/**
 * 1. Resolves authenticated user using Clerk first, with local JWT session fallback.
 */
async function getAuthenticatedUserUncached(): Promise<AuthenticatedUser | null> {
  const session = await getSession();
  if (!session?.userId || !session.user) {
    return null;
  }

  // getSession read this user's row moments ago in this same request, so it is not read again.
  // Its isPlatformAdmin is already true only when the database flag is set too.
  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    avatarUrl: session.user.avatarUrl,
    clerkUserId: effectiveClerkId(session.clerkId) || session.clerkUserId,
    isPlatformAdmin: Boolean(session.user.isPlatformAdmin),
  };
}

/** Request-scoped memoization (see getSession note in lib/auth.ts). */
export const getAuthenticatedUser = cache(getAuthenticatedUserUncached);

/**
 * 2. Retrieves active organization membership for user and tenant context.
 * Resolves Clerk org IDs cleanly inside transaction-scoped `tenant_discovery` RLS,
 * never trusts unverified tenant selectors, and validates tenant ownership for every outlet.
 *
 * Tenant selector precedence (first present wins, then fail-closed):
 *   explicit tenantId argument > x-tenant-id header > Clerk auth().orgId >
 *   restronex_org / restronex_tenant cookies.
 * The Clerk orgId is only a *candidate*: it is always mapped to a DB tenant
 * and verified against an ACTIVE membership inside the transaction below.
 */
export async function getOrganizationMembership(
  userId: string,
  tenantId?: string | null,
  clerkUserId?: string | null
): Promise<OrganizationMembership | null> {
  if (!userId) return null;

  let targetTenantId = tenantId?.trim() || null;
  if (!targetTenantId) {
    try {
      const h = await headers();
      targetTenantId = h.get("x-tenant-id")?.trim() || null;
    } catch {
      targetTenantId = null;
    }
  }
  if (!targetTenantId) {
    try {
      const { auth } = await import("@clerk/nextjs/server");
      const { orgId } = await auth();
      targetTenantId = orgId?.trim() || null;
    } catch {
      targetTenantId = null;
    }
  }
  if (!targetTenantId) {
    try {
      const c = await cookies();
      targetTenantId = c.get("restronex_org")?.value || c.get("restronex_tenant")?.value || null;
    } catch {
      targetTenantId = null;
    }
  }

  return getOrganizationMembershipCached(userId, targetTenantId ?? "", clerkUserId ?? "");
}

const getOrganizationMembershipCached = cache(
  async (
    userId: string,
    targetTenantIdArg: string,
    clerkUserIdArg: string
  ): Promise<OrganizationMembership | null> => {
    const targetTenantId = targetTenantIdArg || null;
    const clerkUserId = clerkUserIdArg || null;
    return withRlsTransaction(
    {
      userId,
      clerkUserId: clerkUserId ?? null,
      accessMode: "tenant_discovery",
    },
    async (tx) => {
      let mappedTenantId: string | null = null;
      if (targetTenantId) {
        const tById = await tx.tenant.findUnique({
          where: { id: targetTenantId },
          select: { id: true, status: true },
        }).catch(() => null);
        if (tById) {
          if (tById.status !== "ACTIVE") return null;
          mappedTenantId = tById.id;
        } else {
          const tByClerk = await tx.tenant.findUnique({
            where: { clerkOrgId: targetTenantId },
            select: { id: true, status: true },
          }).catch(() => null);
          if (!tByClerk || tByClerk.status !== "ACTIVE") return null;
          mappedTenantId = tByClerk.id;
        }
      }

      const membershipWhere = mappedTenantId
        ? { userId, tenantId: mappedTenantId }
        : { userId };

      const membership = await tx.membership.findFirst({
        where: {
          ...membershipWhere,
          status: "ACTIVE",
          tenant: { status: "ACTIVE" },
        },
        include: {
          tenant: {
            select: {
              id: true,
              name: true,
              slug: true,
              status: true,
              onboardingComplete: true,
              clerkOrgId: true,
              timeZone: true,
            },
          },
          staffProfile: true,
          outletMembers: {
            where: { status: "ACTIVE" },
            include: {
              outlet: {
                select: { id: true, tenantId: true, name: true, slug: true, status: true },
              },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      });

      if (!membership || membership.status !== "ACTIVE" || !membership.tenant || membership.tenant.status !== "ACTIVE") {
        return null;
      }

      // Parse permissions
      let permissions: string[] = [];
      if (membership.permissionsJson) {
        try {
          permissions = JSON.parse(membership.permissionsJson);
        } catch {
          permissions = [];
        }
      }

      // Collect authorized outlets strictly owned by this tenant
      const outletMap = new Map<string, { id: string; name: string; slug: string }>();

      if (
        membership.role === "OWNER" ||
        (["MANAGER", "HEAD_OFFICE"].includes(membership.role) &&
          !membership.outletId &&
          membership.outletMembers.length === 0)
      ) {
        const allOutlets = await tx.outlet.findMany({
          where: { tenantId: membership.tenantId, status: "ACTIVE" },
          select: { id: true, name: true, slug: true },
        });
        for (const o of allOutlets) {
          outletMap.set(o.id, o);
        }
      } else {
        if (membership.outletId) {
          const primaryOutlet = await tx.outlet.findUnique({
            where: { id: membership.outletId },
            select: { id: true, tenantId: true, name: true, slug: true, status: true },
          });
          if (
            primaryOutlet &&
            primaryOutlet.status === "ACTIVE" &&
            primaryOutlet.tenantId === membership.tenantId
          ) {
            outletMap.set(primaryOutlet.id, {
              id: primaryOutlet.id,
              name: primaryOutlet.name,
              slug: primaryOutlet.slug,
            });
          }
        }
        for (const om of membership.outletMembers) {
          if (
            om.outlet &&
            om.outlet.status === "ACTIVE" &&
            (!om.outlet.tenantId || om.outlet.tenantId === membership.tenantId)
          ) {
            outletMap.set(om.outlet.id, {
              id: om.outlet.id,
              name: om.outlet.name,
              slug: om.outlet.slug,
            });
          }
        }
      }

      return {
        id: membership.id,
        userId: membership.userId,
        tenantId: membership.tenantId,
        role: membership.role,
        status: membership.status,
        outletId: membership.outletId,
        permissions,
        tenant: membership.tenant,
        staffProfile: membership.staffProfile,
        authorizedOutlets: Array.from(outletMap.values()),
      };
    }
    );
  }
);

/**
 * 3. Returns array of authorized outlet IDs for the current membership.
 */
export async function getAuthorizedOutlets(membership: OrganizationMembership): Promise<string[]> {
  return membership.authorizedOutlets.map((o) => o.id);
}

/**
 * 4. Checks if current membership possesses a specific permission.
 */
export function hasPermission(
  membership: OrganizationMembership,
  permission: PermissionKey
): boolean {
  if (membership.status !== "ACTIVE") return false;
  return checkHasPermission(membership.role, membership.permissions, permission);
}

/**
 * 5. Requires specific permission; throws 403 error response or error if forbidden.
 */
export function requirePermission(
  membership: OrganizationMembership,
  permission: PermissionKey
): void {
  if (!hasPermission(membership, permission)) {
    const err: any = new Error(`Forbidden: missing required permission '${permission}'`);
    err.status = 403;
    throw err;
  }
}

/**
 * 6. Validates that the user has an active membership in the target organization.
 */
export async function requireOrganizationAccess(
  userId: string,
  tenantId: string,
  clerkUserId?: string | null
): Promise<OrganizationMembership> {
  if (!tenantId || !tenantId.trim()) {
    const err: any = new Error("Forbidden: organization identifier is required");
    err.status = 403;
    throw err;
  }
  const membership = await getOrganizationMembership(userId, tenantId.trim(), clerkUserId);
  if (
    !membership ||
    membership.status !== "ACTIVE" ||
    membership.tenant.status !== "ACTIVE" ||
    (membership.tenantId !== tenantId.trim() && membership.tenant.clerkOrgId !== tenantId.trim())
  ) {
    const err: any = new Error("Forbidden: unauthorized organization access");
    err.status = 403;
    throw err;
  }
  return membership;
}

/**
 * 7. Validates that the user has authorized access to the requested outlet,
 * and that the outlet belongs to the membership's tenant.
 */
export async function requireOutletAccess(
  membership: OrganizationMembership,
  outletId: string,
  tx?: Prisma.TransactionClient
): Promise<void> {
  if (!outletId || !outletId.trim()) {
    const err: any = new Error("Bad Request: outletId is required");
    err.status = 400;
    throw err;
  }

  const authorized = membership.authorizedOutlets.some((o) => o.id === outletId);
  if (!authorized) {
    const err: any = new Error(`Forbidden: unauthorized outlet access for outlet '${outletId}'`);
    err.status = 403;
    throw err;
  }

  const outlet = await withOptionalRlsTransaction(
    {
      userId: membership.userId,
      tenantId: membership.tenantId,
      outletId,
      accessMode: "tenant_member",
    },
    (db) =>
      db.outlet.findFirst({
        where: { id: outletId, tenantId: membership.tenantId, status: "ACTIVE" },
        select: { id: true },
      }),
    { tx }
  );
  if (!outlet) {
    const err: any = new Error("Forbidden: outlet does not belong to authorized organization");
    err.status = 403;
    throw err;
  }
}

/**
 * Verifies an outlet belongs to the given tenant and is active.
 */
export async function assertOutletOwnedByTenant(
  outletId: string,
  tenantId: string,
  options?: { tx?: Prisma.TransactionClient; userId?: string | null; clerkUserId?: string | null }
) {
  if (!outletId || !outletId.trim()) {
    const err: any = new Error("Bad Request: outletId is required");
    err.status = 400;
    throw err;
  }
  const cleanOutletId = outletId.trim();
  const outlet =
    options?.tx || options?.userId
      ? await withOptionalRlsTransaction(
          {
            userId: options?.userId ?? null,
            clerkUserId: options?.clerkUserId ?? null,
            tenantId,
            outletId: cleanOutletId,
            accessMode: "tenant_member",
          },
          (db) =>
            db.outlet.findFirst({
              where: { id: cleanOutletId, tenantId, status: "ACTIVE" },
            }),
          { tx: options?.tx }
        )
      : await prisma.outlet.findFirst({
          where: { id: cleanOutletId, tenantId, status: "ACTIVE" },
        });
  if (!outlet) {
    const err: any = new Error("Forbidden: outlet does not belong to organization");
    err.status = 403;
    throw err;
  }
  return outlet;
}

/**
 * Resolves the safe list of outlet IDs a caller may query or act upon.
 * Enforces requireOutletAccess when an explicit outletId is requested,
 * and scopes omitted/"ALL" queries strictly to authorizedOutlets.
 */
export async function getTenantOutletScope(
  membership: OrganizationMembership,
  requestedOutletId?: string | null,
  tx?: Prisma.TransactionClient
): Promise<string[]> {
  const cleaned = requestedOutletId?.trim();
  if (cleaned && cleaned !== "ALL") {
    await requireOutletAccess(membership, cleaned, tx);
    return [cleaned];
  }
  return membership.authorizedOutlets.map((o) => o.id);
}

/**
 * Maps thrown authorization/validation errors into clean HTTP JSON responses.
 */
export function authErrorResponse(err: unknown): NextResponse {
  const status = typeof (err as any)?.status === "number" ? (err as any).status : 500;
  if (status >= 400 && status < 500) {
    return NextResponse.json(
      { error: (err as any)?.message || "Authorization error" },
      { status }
    );
  }
  if ((err as any)?.code === "P2003") {
    return NextResponse.json(
      { error: "Cannot delete or modify this record because historical records still reference it." },
      { status: 409 }
    );
  }
  console.error("[Auth/API Error]:", err);
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

/**
 * 8. Checks subscription entitlements for the organization.
 */
export async function checkSubscriptionEntitlement(
  tenantId: string,
  options?: { tx?: Prisma.TransactionClient; userId?: string | null; clerkUserId?: string | null }
): Promise<Entitlements> {
  return getEntitlements(tenantId, options);
}

/**
 * Combined high-level server-side guard for Staff & Owner Route Handlers.
 */
export async function requireStaffContext(options?: {
  tenantId?: string | null;
  outletId?: string | null;
  permission?: PermissionKey;
  roles?: string[];
  requireSubscription?: boolean;
}): Promise<{
  user: AuthenticatedUser;
  membership: OrganizationMembership;
  /** Read only when requireSubscription is set. */
  entitlements: Entitlements | null;
}> {
  const user = await getAuthenticatedUser();
  if (!user) {
    const err: any = new Error("Unauthorized: please sign in");
    err.status = 401;
    throw err;
  }

  const membership = options?.tenantId
    ? await requireOrganizationAccess(user.id, options.tenantId, user.clerkUserId)
    : await getOrganizationMembership(user.id, null, user.clerkUserId);

  if (!membership) {
    const err: any = new Error("Forbidden: no active organization membership found");
    err.status = 403;
    throw err;
  }

  if (membership.status !== "ACTIVE" || membership.tenant.status !== "ACTIVE") {
    const err: any = new Error(`Forbidden: your account is ${membership.status.toLowerCase()}`);
    err.status = 403;
    throw err;
  }

  if (options?.roles?.length && !options.roles.includes(membership.role)) {
    const err: any = new Error("Forbidden: insufficient role privileges");
    err.status = 403;
    throw err;
  }

  if (options?.permission) {
    requirePermission(membership, options.permission);
  }

  // Independent reads, so they run side by side. A refused outlet is still reported first.
  // The subscription is read only for the routes that ask for it.
  const entitlementsRead = options?.requireSubscription
    ? checkSubscriptionEntitlement(membership.tenantId, { userId: user.id, clerkUserId: user.clerkUserId })
    : null;
  entitlementsRead?.catch(() => {});
  if (options?.outletId) {
    await requireOutletAccess(membership, options.outletId);
  }
  const entitlements = entitlementsRead ? await entitlementsRead : null;
  if (options?.requireSubscription && !entitlements?.hasActiveSubscription) {
    const err: any = new Error("Payment Required: organization subscription is inactive or expired");
    err.status = 402;
    throw err;
  }

  return { user, membership, entitlements };
}
