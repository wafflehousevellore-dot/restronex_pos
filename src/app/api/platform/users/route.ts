import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  getPlatformAdminRlsContext,
  logPlatformAdminAction,
  PRIMARY_PLATFORM_OWNER_EMAIL,
  requirePlatformPermissionApi,
} from "@/lib/platform-auth";
import { ALL_PLATFORM_ROLES, PlatformRole } from "@/lib/platform-roles";
import { STAFF_ROLES } from "@/lib/permissions";

export async function GET() {
  const guard = await requirePlatformPermissionApi("platform.admins.manage");
  if (!guard.ok) return guard.response;

  const users = await withRlsTransaction(
    getPlatformAdminRlsContext(guard.auth.user),
    (tx) =>
      tx.user.findMany({
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          isPlatformAdmin: true,
          clerkId: true,
          createdAt: true,
          updatedAt: true,
          platformMfa: {
            select: {
              enabled: true,
              enrolledAt: true,
              lastVerifiedAt: true,
            },
          },
          memberships: {
            include: {
              tenant: { select: { id: true, name: true, slug: true } },
              outlet: { select: { id: true, name: true } },
            },
          },
        },
      })
  );

  return NextResponse.json({ users, availableRoles: ALL_PLATFORM_ROLES });
}

export async function PATCH(req: NextRequest) {
  const guard = await requirePlatformPermissionApi("platform.admins.manage");
  if (!guard.ok) return guard.response;

  try {
    const body = await req.json();
    const { action, userId, role, isPlatformAdmin, membershipId, reason } = body as {
      action?: "UPDATE_PLATFORM_USER" | "UPDATE_MEMBERSHIP_ROLE" | "REMOVE_MEMBERSHIP";
      userId?: string;
      role?: string;
      isPlatformAdmin?: boolean;
      membershipId?: string;
      reason?: string;
    };

    const rlsContext = getPlatformAdminRlsContext(guard.auth.user);

    // Platform user role update
    if (action === "UPDATE_PLATFORM_USER") {
      if (!userId) return NextResponse.json({ error: "userId required" }, { status: 400 });
      if (role && !ALL_PLATFORM_ROLES.includes(role as PlatformRole)) {
        return NextResponse.json({ error: "Invalid platform role" }, { status: 400 });
      }

      const result = await withRlsTransaction(rlsContext, async (tx) => {
        const targetUser = await tx.user.findUnique({ where: { id: userId } });
        if (!targetUser) return { error: "User not found", status: 404 as const };

        // Protect primary owner
        if (
          targetUser.email.toLowerCase() === PRIMARY_PLATFORM_OWNER_EMAIL &&
          (isPlatformAdmin === false || role !== "PLATFORM_OWNER")
        ) {
          return {
            error: "Cannot revoke or change primary Platform Owner status.",
            status: 400 as const,
          };
        }

        const updated = await tx.user.update({
          where: { id: userId },
          data: {
            ...(role ? { role } : {}),
            ...(typeof isPlatformAdmin === "boolean" ? { isPlatformAdmin } : {}),
          },
        });

        await logPlatformAdminAction({
          userId: guard.auth.user.id,
          action: "PLATFORM_ADMIN_ROLE_UPDATED",
          entity: "User",
          entityId: userId,
          metadata: {
            targetEmail: targetUser.email,
            previousRole: targetUser.role,
            newRole: updated.role,
            previousAdminStatus: targetUser.isPlatformAdmin,
            newAdminStatus: updated.isPlatformAdmin,
            reason: reason || "Administrative staff assignment",
          },
          tx,
        });

        return { ok: true as const, user: updated };
      });

      if ("error" in result) {
        return NextResponse.json({ error: result.error }, { status: result.status });
      }
      return NextResponse.json({ ok: true, user: result.user });
    }

    // Tenant membership update
    if (!membershipId) {
      return NextResponse.json({ error: "membershipId required" }, { status: 400 });
    }

    // FRD-AUTH-02: only roles that have a permission set (HEAD_OFFICE / OUTLET_MANAGER have none,
    // so a member given them could sign in but use nothing; MANAGER etc. were missing).
    const allowedTenantRoles: readonly string[] = STAFF_ROLES;
    if (action !== "REMOVE_MEMBERSHIP" && (!role || !allowedTenantRoles.includes(role))) {
      return NextResponse.json({ error: "Invalid organization role" }, { status: 400 });
    }

    const result = await withRlsTransaction(rlsContext, async (tx) => {
      const membership = await tx.membership.findUnique({
        where: { id: membershipId },
        include: { user: true, tenant: true },
      });
      if (!membership) {
        return { error: "Membership not found", status: 404 as const };
      }

      if (action === "REMOVE_MEMBERSHIP") {
        if (membership.user.email.toLowerCase() === PRIMARY_PLATFORM_OWNER_EMAIL && membership.role === "OWNER") {
          return {
            error: "Cannot remove primary owner membership from platform control.",
            status: 400 as const,
          };
        }

        await tx.membership.delete({ where: { id: membershipId } });
        await logPlatformAdminAction({
          userId: guard.auth.user.id,
          tenantId: membership.tenantId,
          action: "PLATFORM_MEMBERSHIP_REMOVED",
          entity: "Membership",
          entityId: membershipId,
          metadata: {
            targetUserEmail: membership.user.email,
            tenantName: membership.tenant.name,
            previousRole: membership.role,
            reason: reason || "Administrative cleanup",
          },
          tx,
        });
        return { ok: true as const };
      }

      const updated = await tx.membership.update({
        where: { id: membershipId },
        data: { role: role! },
      });

      await logPlatformAdminAction({
        userId: guard.auth.user.id,
        tenantId: membership.tenantId,
        action: "PLATFORM_USER_MEMBERSHIP_UPDATED",
        entity: "Membership",
        entityId: membershipId,
        metadata: {
          targetUserEmail: membership.user.email,
          tenantName: membership.tenant.name,
          previousRole: membership.role,
          newRole: updated.role,
          reason: reason || "Administrative role change",
        },
        tx,
      });

      return { ok: true as const, membership: updated };
    });

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Update failed" }, { status: 500 });
  }
}
