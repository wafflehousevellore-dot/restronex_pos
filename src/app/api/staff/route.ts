import { NextRequest, NextResponse } from "next/server";
import {
  requireStaffContext,
  assertOutletOwnedByTenant,
  authErrorResponse,
} from "@/lib/server-auth";
import { applyTransactionRlsContext, withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { assertMayGrantAccess } from "@/lib/staff-grants";
import crypto from "crypto";
import { clerkClient } from "@clerk/nextjs/server";

export const dynamic = "force-dynamic";

function httpError(status: number, message: string): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const { user, membership: currentMembership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "staff.view",
    });
    const tenantId = currentMembership.tenantId;
    const userId = user.id;

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const { memberships, outlets, pendingInvitations } = await withRlsTransaction(rlsCtx, async (tx) => {
      const memberships = await tx.membership.findMany({
        where: { tenantId },
        include: {
          user: { select: { id: true, name: true, email: true, avatarUrl: true, role: true, createdAt: true } },
          outlet: { select: { id: true, name: true } },
          staffProfile: true,
          outletMembers: {
            include: { outlet: { select: { id: true, name: true } } },
          },
        },
        orderBy: { createdAt: "asc" },
      });
      const outlets = await tx.outlet.findMany({
        where: { tenantId, status: "ACTIVE" },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      });
      const pendingInvitations = await tx.staffInvitation.findMany({
        where: { tenantId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        select: {
          id: true,
          tenantId: true,
          email: true,
          fullName: true,
          phone: true,
          role: true,
          outletId: true,
          outletIdsJson: true,
          invitedBy: true,
          expiresAt: true,
          createdAt: true,
          outlet: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "desc" },
      });
      return { memberships, outlets, pendingInvitations };
    });

    return NextResponse.json(
      {
        memberships,
        outlets,
        pendingInvitations,
        currentRole: currentMembership.role,
        currentUserId: userId,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, membership: currentMembership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = currentMembership.tenantId;
    const userId = user.id;

    const { email, name, role, outletId, outletIds, permissions, sendInvitation, phone, jobTitle, employeeCode } = body;
    if (!email || !role) {
      return NextResponse.json({ error: "Email and role are required" }, { status: 400 });
    }

    const requestedRole = String(role).trim().toUpperCase();
    if ((requestedRole === "OWNER" || requestedRole === "HEAD_OFFICE") && currentMembership.role !== "OWNER") {
      return NextResponse.json({ error: "Only owners can assign Owner or Head Office roles" }, { status: 403 });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const rawOutletIds = Array.isArray(outletIds)
      ? Array.from(new Set(outletIds.filter(Boolean).map((x) => String(x))))
      : [];

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const grant = {
      role: requestedRole,
      permissions,
      outletIds: outletId ? [String(outletId), ...rawOutletIds] : rawOutletIds,
    };

    // If sendInvitation requested, generate single-use invite token
    if (sendInvitation !== false) {
      const rawToken = crypto.randomBytes(32).toString("hex");
      const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      const invitation = await withRlsTransaction(rlsCtx, async (tx) => {
        if (outletId) {
          await assertOutletOwnedByTenant(String(outletId), tenantId, { tx, userId, clerkUserId: user.clerkUserId });
        }
        for (const oid of rawOutletIds) {
          await assertOutletOwnedByTenant(oid, tenantId, { tx, userId, clerkUserId: user.clerkUserId });
        }
        await assertMayGrantAccess(tx, currentMembership, grant);

        const createdInvite = await tx.staffInvitation.create({
          data: {
            tenantId,
            email: normalizedEmail,
            fullName: name?.trim() || null,
            phone: phone?.trim() || null,
            role: requestedRole,
            outletId: outletId ? String(outletId) : null,
            outletIdsJson: rawOutletIds.length > 0 ? JSON.stringify(rawOutletIds) : null,
            permissionsJson: Array.isArray(permissions) ? JSON.stringify(permissions) : null,
            tokenHash,
            rawToken,
            invitedBy: userId,
            expiresAt,
          },
          select: {
            id: true,
            tenantId: true,
            email: true,
            fullName: true,
            phone: true,
            role: true,
            outletId: true,
            outletIdsJson: true,
            expiresAt: true,
            createdAt: true,
          },
        });

        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "STAFF_INVITATION_SENT",
            entity: "StaffInvitation",
            entityId: createdInvite.id,
            metadataJson: JSON.stringify({ email: normalizedEmail, role: requestedRole, phone }),
          },
        });

        return createdInvite;
      });

      const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "www.restronexpos.com";
      const proto = req.headers.get("x-forwarded-proto") || "https";
      const inviteUrl = `${proto}://${host}/staff/accept-invitation?token=${rawToken}`;

      let emailSent = false;
      try {
        const clerk = await clerkClient();
        await clerk.invitations.createInvitation({
          emailAddress: normalizedEmail,
          redirectUrl: inviteUrl,
          ignoreExisting: true,
        });
        emailSent = true;
      } catch (clerkErr: any) {
        console.warn("[POST /api/staff] Clerk email dispatch notice:", clerkErr?.errors || clerkErr?.message);
      }

      return NextResponse.json({
        ok: true,
        invitation,
        inviteUrl,
        emailSent,
        message: emailSent
          ? `Invitation email sent to ${normalizedEmail}`
          : `Invitation generated successfully for ${normalizedEmail}`,
      });
    }

    // Direct user provisioning fallback inside atomic RLS transaction
    const newMembership = await withRlsTransaction(rlsCtx, async (tx) => {
      if (outletId) {
        await assertOutletOwnedByTenant(String(outletId), tenantId, { tx, userId, clerkUserId: user.clerkUserId });
      }
      for (const oid of rawOutletIds) {
        await assertOutletOwnedByTenant(oid, tenantId, { tx, userId, clerkUserId: user.clerkUserId });
      }
      await assertMayGrantAccess(tx, currentMembership, grant);

      // Look up or create the person under their own email. The owner's identity is left out on purpose:
      // with it, RLS compares against the owner's email and refuses every new person.
      await applyTransactionRlsContext(tx, { userEmail: normalizedEmail, accessMode: "invitation_flow" });
      const existingUser = await tx.user.findUnique({ where: { email: normalizedEmail }, select: { id: true } });
      const targetUser =
        existingUser ??
        (await tx.user.create({
          data: {
            email: normalizedEmail,
            name: (name || normalizedEmail.split("@")[0]).trim(),
            role: requestedRole,
            isPlatformAdmin: false,
          },
          select: { id: true },
        }));
      await applyTransactionRlsContext(tx, rlsCtx);

      if (existingUser) {
        const existingMember = await tx.membership.findFirst({
          where: { userId: existingUser.id, tenantId },
        });
        if (existingMember) {
          throw httpError(400, "This user is already a member of this organization");
        }
        // Someone with an account joins only by accepting an invitation, never without knowing.
        throw httpError(409, "This person already has a RestroNex account. Send them an invitation instead.");
      }

      const createdMembership = await tx.membership.create({
        data: {
          userId: targetUser.id,
          tenantId,
          role: requestedRole,
          outletId: outletId ? String(outletId) : null,
          status: "ACTIVE",
          permissionsJson: Array.isArray(permissions) ? JSON.stringify(permissions) : null,
        },
        include: {
          user: { select: { id: true, name: true, email: true } },
          outlet: { select: { id: true, name: true } },
        },
      });

      await tx.staffProfile.create({
        data: {
          membershipId: createdMembership.id,
          fullName: (name || normalizedEmail.split("@")[0]).trim(),
          phone: phone?.trim() || null,
          jobTitle: jobTitle?.trim() || null,
          employeeCode: employeeCode?.trim() || null,
          status: "ACTIVE",
        },
      });

      if (rawOutletIds.length > 0) {
        await tx.outletMember.createMany({
          data: rawOutletIds.map((oid) => ({
            membershipId: createdMembership.id,
            outletId: oid,
            status: "ACTIVE",
          })),
          skipDuplicates: true,
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "STAFF_CREATED",
          entity: "Membership",
          entityId: createdMembership.id,
          metadataJson: JSON.stringify({ email: normalizedEmail, name, role: requestedRole, outletId }),
        },
      });

      return createdMembership;
    });

    return NextResponse.json({ ok: true, membership: newMembership });
  } catch (err) {
    return authErrorResponse(err);
  }
}

function parsePermissions(json: string | null): string[] {
  try {
    const parsed = JSON.parse(json || "[]");
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function sameSet(next: unknown, stored: string[]): boolean {
  const a = new Set(Array.isArray(next) ? next.map(String) : []);
  return a.size === new Set(stored).size && stored.every((p) => a.has(p));
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { membershipId, role, outletId, outletIds, status, permissions, name, phone, jobTitle, employeeCode } = body;
    if (!membershipId) return NextResponse.json({ error: "membershipId required" }, { status: 400 });

    const { user, membership: currentMembership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const userId = user.id;
    const requestedRole = role ? String(role).trim().toUpperCase() : undefined;

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId: currentMembership.tenantId,
      accessMode: "tenant_member",
    };

    const updated = await withRlsTransaction(rlsCtx, async (tx) => {
      const targetMembership = await tx.membership.findUnique({
        where: { id: String(membershipId) },
        include: { user: true, staffProfile: true, outletMembers: { select: { outletId: true, status: true } } },
      });
      if (!targetMembership) throw httpError(404, "Membership not found");
      if (targetMembership.tenantId !== currentMembership.tenantId) {
        throw httpError(403, "Forbidden: membership does not belong to authorized organization");
      }

      if (
        (targetMembership.role === "OWNER" || requestedRole === "OWNER" || requestedRole === "HEAD_OFFICE") &&
        currentMembership.role !== "OWNER"
      ) {
        throw httpError(403, "Only owners can modify or assign owner/head-office accounts");
      }

      // The edit form always sends these fields, so compare with what is stored.
      const permissionsChanged =
        permissions !== undefined && !sameSet(permissions, parsePermissions(targetMembership.permissionsJson));

      if (
        permissionsChanged &&
        !["OWNER", "HEAD_OFFICE"].includes(currentMembership.role)
      ) {
        throw httpError(403, "Only owners or head-office can modify custom permissions");
      }

      if (
        targetMembership.userId === userId &&
        currentMembership.role !== "OWNER" &&
        (requestedRole !== undefined ||
          permissions !== undefined ||
          status !== undefined ||
          outletId !== undefined ||
          outletIds !== undefined)
      ) {
        throw httpError(403, "Self-modification of role, permissions, outlets, or status is not allowed");
      }

      if (outletId !== undefined && outletId) {
        await assertOutletOwnedByTenant(String(outletId), targetMembership.tenantId, { tx, userId, clerkUserId: user.clerkUserId });
      }
      const validOutletIds: string[] = [];
      if (Array.isArray(outletIds)) {
        for (const oid of Array.from(new Set(outletIds.filter(Boolean).map((x) => String(x))))) {
          await assertOutletOwnedByTenant(oid, targetMembership.tenantId, { tx, userId, clerkUserId: user.clerkUserId });
          validOutletIds.push(oid);
        }
      }

      if (requestedRole !== undefined || outletId !== undefined || Array.isArray(outletIds)) {
        const primary = outletId !== undefined ? outletId : targetMembership.outletId;
        const extra = Array.isArray(outletIds)
          ? validOutletIds
          : targetMembership.outletMembers.filter((m) => m.status === "ACTIVE").map((m) => m.outletId);
        await assertMayGrantAccess(tx, currentMembership, {
          role: requestedRole ?? targetMembership.role,
          outletIds: primary ? [String(primary), ...extra] : extra,
        });
      }

      const u = await tx.membership.update({
        where: { id: targetMembership.id },
        data: {
          ...(requestedRole ? { role: requestedRole } : {}),
          ...(status ? { status } : {}),
          ...(outletId !== undefined ? { outletId: outletId ? String(outletId) : null } : {}),
          ...(permissions !== undefined ? { permissionsJson: Array.isArray(permissions) ? JSON.stringify(permissions) : null } : {}),
        },
        include: {
          user: { select: { id: true, name: true, email: true } },
          outlet: { select: { id: true, name: true } },
          staffProfile: true,
          outletMembers: { include: { outlet: true } },
        },
      });

      if (name !== undefined || phone !== undefined || jobTitle !== undefined || employeeCode !== undefined || status !== undefined) {
        await tx.staffProfile.upsert({
          where: { membershipId: targetMembership.id },
          create: {
            membershipId: targetMembership.id,
            fullName: name?.trim() || targetMembership.user.name,
            phone: phone?.trim() || null,
            jobTitle: jobTitle?.trim() || null,
            employeeCode: employeeCode?.trim() || null,
            status: status || targetMembership.status,
          },
          update: {
            ...(name !== undefined ? { fullName: name.trim() } : {}),
            ...(phone !== undefined ? { phone: phone?.trim() || null } : {}),
            ...(jobTitle !== undefined ? { jobTitle: jobTitle?.trim() || null } : {}),
            ...(employeeCode !== undefined ? { employeeCode: employeeCode?.trim() || null } : {}),
            ...(status !== undefined ? { status } : {}),
          },
        });
      }

      if (Array.isArray(outletIds)) {
        await tx.outletMember.deleteMany({ where: { membershipId: targetMembership.id } });
        if (validOutletIds.length > 0) {
          await tx.outletMember.createMany({
            data: validOutletIds.map((oid) => ({
              membershipId: targetMembership.id,
              outletId: oid,
              status: "ACTIVE",
            })),
            skipDuplicates: true,
          });
        }
      }

      await tx.auditLog.create({
        data: {
          tenantId: targetMembership.tenantId,
          userId,
          action: status ? `STAFF_STATUS_${status}` : "STAFF_UPDATED",
          entity: "Membership",
          entityId: targetMembership.id,
          metadataJson: JSON.stringify({ role: requestedRole, status, outletId }),
        },
      });

      return u;
    });

    return NextResponse.json({ ok: true, membership: updated });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const membershipId = req.nextUrl.searchParams.get("membershipId");
    if (!membershipId) return NextResponse.json({ error: "membershipId required" }, { status: 400 });

    const { user, membership: currentMembership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      roles: ["OWNER"],
    });
    const userId = user.id;

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId: currentMembership.tenantId,
      accessMode: "tenant_member",
    };

    await withRlsTransaction(rlsCtx, async (tx) => {
      const targetMembership = await tx.membership.findUnique({
        where: { id: membershipId },
      });
      if (!targetMembership) throw httpError(404, "Membership not found");
      if (targetMembership.tenantId !== currentMembership.tenantId) {
        throw httpError(403, "Forbidden: membership does not belong to authorized organization");
      }

      if (targetMembership.userId === userId) {
        throw httpError(400, "You cannot remove your own primary owner account");
      }

      await tx.membership.delete({
        where: { id: targetMembership.id },
      });

      await tx.auditLog.create({
        data: {
          tenantId: targetMembership.tenantId,
          userId,
          action: "STAFF_REMOVED",
          entity: "Membership",
          entityId: targetMembership.id,
        },
      });
    });

    return NextResponse.json({ ok: true, message: "Staff member removed successfully" });
  } catch (err) {
    return authErrorResponse(err);
  }
}
