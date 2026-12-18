import { NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { resolveTenantId } from "@/lib/auth";
import {
  getAuthenticatedUser,
  requireOrganizationAccess,
  type OrganizationMembership,
} from "@/lib/server-auth";

const MANAGER_ROLES = new Set([
  "OWNER",
  "MANAGER",
  "HEAD_OFFICE",
  "ORG_ADMIN",
  "OUTLET_MANAGER",
]);

export type AuthenticatedUserEntity = NonNullable<
  Awaited<ReturnType<typeof getAuthenticatedUser>>
>;

export type MarketplaceAccessContext = {
  user: AuthenticatedUserEntity;
  tenantId: string;
  membership: OrganizationMembership | null;
  outletId: string | null;
  accessMode: "platform_admin" | "tenant_member";
  isOwnerOrManager: boolean;
  rlsCtx: {
    userId: string;
    clerkUserId: string | null;
    userEmail: string;
    tenantId: string;
    outletId: string | null;
    accessMode: "platform_admin" | "tenant_member";
  };
};

export type MarketplaceAccessResult =
  | { ok: true; ctx: MarketplaceAccessContext; response?: undefined }
  | { ok: false; ctx?: undefined; response: NextResponse };

export async function resolveMarketplaceAccess(
  requestedTenantId: string | null,
  options?: {
    user?: AuthenticatedUserEntity | null;
    requireManager?: boolean;
    forbiddenMessage?: string;
  }
): Promise<MarketplaceAccessResult> {
  const user =
    options?.user !== undefined ? options.user : await getAuthenticatedUser();
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthenticated" }, { status: 401 }),
    };
  }

  const tenantId = await resolveTenantId(user.id, requestedTenantId, {
    allowPlatformAdmin: true,
    verifiedPlatformAdmin: user.isPlatformAdmin,
  });
  if (!tenantId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "No active restaurant organization context" },
        { status: 400 }
      ),
    };
  }

  let membership: OrganizationMembership | null = null;
  let accessMode: "platform_admin" | "tenant_member" = "tenant_member";
  let outletId: string | null = null;

  if (user.isPlatformAdmin) {
    const adminMembership = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId,
        accessMode: "platform_admin",
      },
      (tx) =>
        tx.membership.findFirst({
          where: { userId: user.id, tenantId, status: "ACTIVE" },
          select: { outletId: true, role: true },
        })
    );
    accessMode = "platform_admin";
    outletId = adminMembership?.outletId ?? null;
  } else {
    membership = await requireOrganizationAccess(
      user.id,
      tenantId,
      user.clerkUserId ?? null
    );
    outletId = membership.outletId ?? null;
  }

  const isOwnerOrManager = Boolean(
    user.isPlatformAdmin || (membership && MANAGER_ROLES.has(membership.role))
  );

  if (options?.requireManager && !isOwnerOrManager) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error:
            options.forbiddenMessage ||
            "Insufficient permissions. Only Restaurant Owners and Managers can modify marketplace services.",
        },
        { status: 403 }
      ),
    };
  }

  return {
    ok: true,
    ctx: {
      user,
      tenantId,
      membership,
      outletId,
      accessMode,
      isOwnerOrManager,
      rlsCtx: {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId,
        outletId,
        accessMode,
      },
    },
  };
}
