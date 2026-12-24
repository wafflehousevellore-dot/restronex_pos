import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { withRlsTransaction } from "@/lib/rls-context";
import { assertOutletOwnedByTenant, getAuthenticatedUser, requireStaffContext } from "@/lib/server-auth";
import { assertMayGrantAccess } from "@/lib/staff-grants";
import { clerkClient } from "@clerk/nextjs/server";

/**
 * Hash a plain invitation token using SHA-256 for secure database storage.
 */
function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * GET /api/staff/invitations?token=... or (authenticated) ?email=...
 * Validates an invitation token or retrieves active pending invitation for the authenticated user's own email.
 */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token");
  const email = req.nextUrl.searchParams.get("email");

  if (!token && !email) {
    return NextResponse.json({ error: "Invitation token or email required" }, { status: 400 });
  }

  if (token) {
    const tokenHash = hashToken(token.trim());
    const caller = await getAuthenticatedUser().catch(() => null);

    const lookupResult = await withRlsTransaction(
      {
        userId: caller?.id ?? null,
        clerkUserId: caller?.clerkUserId ?? null,
        userEmail: caller?.email ? caller.email.toLowerCase().trim() : null,
        inviteTokenHash: tokenHash,
        accessMode: "invitation_flow",
      },
      async (tx) => {
        const invitation = await tx.staffInvitation.findUnique({
          where: { tokenHash },
          include: {
            tenant: { select: { id: true, name: true, slug: true, logoUrl: true, status: true } },
            outlet: { select: { id: true, name: true, tenantId: true } },
          },
        });

        if (!invitation) {
          return { kind: "not_found" as const };
        }
        if (invitation.revokedAt) {
          return { kind: "revoked" as const };
        }
        if (invitation.acceptedAt) {
          if (
            caller &&
            caller.email.toLowerCase().trim() === invitation.email.toLowerCase().trim()
          ) {
            const activeMembership = await tx.membership.findFirst({
              where: {
                tenantId: invitation.tenantId,
                userId: caller.id,
                status: "ACTIVE",
              },
            });
            if (activeMembership) {
              return {
                kind: "already_member" as const,
                tenantName: invitation.tenant?.name,
                role: activeMembership.role,
              };
            }
          }
          return { kind: "already_accepted" as const };
        }
        if (new Date() > invitation.expiresAt) {
          return { kind: "expired" as const };
        }
        // Checked last: RLS hides the restaurant from a withdrawn or expired link, so it reads as null there.
        if (invitation.tenant?.status !== "ACTIVE") {
          return { kind: "not_found" as const };
        }

        const outletNames: string[] = [];
        if (invitation.outlet && invitation.outlet.tenantId === invitation.tenantId) {
          outletNames.push(invitation.outlet.name);
        }
        if (invitation.outletIdsJson) {
          try {
            const ids: string[] = JSON.parse(invitation.outletIdsJson);
            if (Array.isArray(ids) && ids.length > 0) {
              const extraOutlets = await tx.outlet.findMany({
                where: { id: { in: ids }, tenantId: invitation.tenantId },
                select: { name: true },
              });
              for (const o of extraOutlets) {
                if (!outletNames.includes(o.name)) outletNames.push(o.name);
              }
            }
          } catch {
            // ignore parse err
          }
        }

        return { kind: "valid" as const, invitation, outletNames };
      }
    );

    if (lookupResult.kind === "not_found") {
      return NextResponse.json(
        { error: "Invalid invitation token or link not found" },
        { status: 404 }
      );
    }
    if (lookupResult.kind === "revoked") {
      return NextResponse.json(
        { error: "This invitation has been revoked by the restaurant owner" },
        { status: 410 }
      );
    }
    if (lookupResult.kind === "already_member") {
      return NextResponse.json({
        valid: true,
        alreadyMember: true,
        tenantName: lookupResult.tenantName,
        role: lookupResult.role,
        redirectTo: "/staff/auth-callback",
      });
    }
    if (lookupResult.kind === "already_accepted") {
      return NextResponse.json(
        { error: "This invitation has already been accepted" },
        { status: 409 }
      );
    }
    if (lookupResult.kind === "expired") {
      return NextResponse.json(
        { error: "This invitation has expired. Please ask your manager for a new invite." },
        { status: 410 }
      );
    }

    const { invitation, outletNames } = lookupResult;
    return NextResponse.json({
      valid: true,
      email: invitation.email,
      fullName: invitation.fullName,
      role: invitation.role,
      tenantName: invitation.tenant.name,
      tenantSlug: invitation.tenant.slug,
      tenantLogoUrl: invitation.tenant.logoUrl,
      outlets: outletNames,
      expiresAt: invitation.expiresAt,
    });
  }

  // Email-based lookup strictly requires authenticated session matching the requested email
  const caller = await getAuthenticatedUser();
  const requestedEmail = email!.trim().toLowerCase();
  if (!caller || caller.email.toLowerCase().trim() !== requestedEmail) {
    return NextResponse.json(
      { error: "Authentication required to query invitations by email" },
      { status: caller ? 403 : 401 }
    );
  }

  const emailLookup = await withRlsTransaction(
    {
      userId: caller.id,
      clerkUserId: caller.clerkUserId ?? null,
      userEmail: requestedEmail,
      accessMode: "invitation_flow",
    },
    async (tx) => {
      const invitation = await tx.staffInvitation.findFirst({
        where: {
          email: requestedEmail,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: "desc" },
        include: {
          tenant: { select: { id: true, name: true, slug: true, logoUrl: true, status: true } },
          outlet: { select: { id: true, name: true, tenantId: true } },
        },
      });

      if (!invitation || invitation.tenant?.status !== "ACTIVE") {
        const activeMemberships = await tx.membership.findMany({
          where: { userId: caller.id, status: "ACTIVE" },
          include: { tenant: { select: { id: true, name: true, slug: true, logoUrl: true, status: true } } },
        });
        const activeMem = activeMemberships.find((m: any) => m.tenant?.status === "ACTIVE");
        if (activeMem) {
          return {
            kind: "already_member" as const,
            tenantName: activeMem.tenant.name,
            role: activeMem.role,
          };
        }
        return { kind: "not_found" as const };
      }

      if (invitation.revokedAt) {
        return { kind: "revoked" as const };
      }
      if (new Date() > invitation.expiresAt) {
        return { kind: "expired" as const };
      }

      const outletNames: string[] = [];
      if (invitation.outlet && invitation.outlet.tenantId === invitation.tenantId) {
        outletNames.push(invitation.outlet.name);
      }
      if (invitation.outletIdsJson) {
        try {
          const ids: string[] = JSON.parse(invitation.outletIdsJson);
          if (Array.isArray(ids) && ids.length > 0) {
            const extraOutlets = await tx.outlet.findMany({
              where: { id: { in: ids }, tenantId: invitation.tenantId },
              select: { name: true },
            });
            for (const o of extraOutlets) {
              if (!outletNames.includes(o.name)) outletNames.push(o.name);
            }
          }
        } catch {
          // ignore parse err
        }
      }

      return { kind: "valid" as const, invitation, outletNames };
    }
  );

  if (emailLookup.kind === "already_member") {
    return NextResponse.json({
      valid: true,
      alreadyMember: true,
      tenantName: emailLookup.tenantName,
      role: emailLookup.role,
      redirectTo: "/staff/auth-callback",
    });
  }
  if (emailLookup.kind === "not_found") {
    return NextResponse.json(
      { error: "Invalid invitation token or link not found" },
      { status: 404 }
    );
  }
  if (emailLookup.kind === "revoked") {
    return NextResponse.json(
      { error: "This invitation has been revoked by the restaurant owner" },
      { status: 410 }
    );
  }
  if (emailLookup.kind === "expired") {
    return NextResponse.json(
      { error: "This invitation has expired. Please ask your manager for a new invite." },
      { status: 410 }
    );
  }

  const { invitation, outletNames } = emailLookup;
  return NextResponse.json({
    valid: true,
    email: invitation.email,
    fullName: invitation.fullName,
    role: invitation.role,
    tenantName: invitation.tenant.name,
    tenantSlug: invitation.tenant.slug,
    tenantLogoUrl: invitation.tenant.logoUrl,
    outlets: outletNames,
    expiresAt: invitation.expiresAt,
  });
}

/**
 * POST /api/staff/invitations
 * Creates and dispatches a secure single-use staff invitation or resends an existing one.
 * Requires 'staff.invite' permission.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = req.nextUrl.searchParams.get("action") || body.action;
    const requestedTenantId =
      typeof body?.tenantId === "string"
        ? body.tenantId
        : req.nextUrl.searchParams.get("tenantId") || undefined;

    // Require staff.invite permission
    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: requestedTenantId,
      permission: "staff.invite",
    });
    const rlsContext = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId: membership.tenantId,
      accessMode: "tenant_member" as const,
    };

    const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "www.restronexpos.com";
    const proto = req.headers.get("x-forwarded-proto") || (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");

    // Handle COPY_LINK or RESEND action (never returns rawToken separately; requires staff.invite)
    if (action === "resend" || action === "copy_link") {
      const invitationId = body.id || req.nextUrl.searchParams.get("id");
      if (!invitationId) {
        return NextResponse.json({ error: "Invitation ID required" }, { status: 400 });
      }

      const inviteLookup = await withRlsTransaction(rlsContext, async (tx) => {
        const inv = await tx.staffInvitation.findFirst({
          where: { id: invitationId, tenantId: membership.tenantId, acceptedAt: null, revokedAt: null },
        });

        if (!inv) {
          return null;
        }

        let tokenToUse = inv.rawToken;
        if (!tokenToUse) {
          tokenToUse = crypto.randomBytes(32).toString("hex");
          const tokenHash = hashToken(tokenToUse);
          await tx.staffInvitation.update({
            where: { id: inv.id },
            data: { rawToken: tokenToUse, tokenHash, expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
          });
        }

        return { email: inv.email, tokenToUse };
      });

      if (!inviteLookup) {
        return NextResponse.json({ error: "Active invitation not found" }, { status: 404 });
      }

      const inviteUrl = `${proto}://${host}/staff/accept-invitation/${inviteLookup.tokenToUse}`;

      if (action === "copy_link") {
        return NextResponse.json({
          ok: true,
          inviteUrl,
        });
      }

      let emailSent = false;
      try {
        const client = await clerkClient();
        await client.invitations.createInvitation({
          emailAddress: inviteLookup.email,
          redirectUrl: inviteUrl,
          ignoreExisting: true,
        });
        emailSent = true;
      } catch (clerkErr: any) {
        console.warn("[POST /api/staff/invitations/resend] Clerk notice:", clerkErr?.errors || clerkErr?.message);
      }

      if (membership.tenant.clerkOrgId) {
        try {
          const client = await clerkClient();
          await client.organizations.createOrganizationInvitation({
            organizationId: membership.tenant.clerkOrgId,
            emailAddress: inviteLookup.email,
            role: "org:member",
            redirectUrl: inviteUrl,
          });
        } catch (orgInvErr: any) {
          console.warn("[POST /api/staff/invitations/resend] Clerk org invitation notice:", orgInvErr?.errors || orgInvErr?.message);
        }
      }

      return NextResponse.json({
        ok: true,
        emailSent,
        inviteUrl,
        message: emailSent
          ? `Invitation email successfully resent to ${inviteLookup.email}`
          : `Invitation link regenerated for ${inviteLookup.email}`,
      });
    }

    const { email, fullName, phone, role, outletId, outletIds, permissions } = body;

    if (!email || !role) {
      return NextResponse.json(
        { error: "Email and staff role are required" },
        { status: 400 }
      );
    }

    const normalizedRole = String(role).toUpperCase();
    // Only OWNER can grant OWNER or HEAD_OFFICE privileges
    if ((normalizedRole === "OWNER" || normalizedRole === "HEAD_OFFICE") && membership.role !== "OWNER") {
      return NextResponse.json(
        { error: "Only the primary owner can assign the Owner or Head Office role" },
        { status: 403 }
      );
    }

    const normalizedEmail = String(email).trim().toLowerCase();

    // Generate single-use unguessable cryptographically random token (32 bytes = 64 hex chars)
    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashToken(rawToken);

    // 7-day expiration
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const invitation = await withRlsTransaction(rlsContext, async (tx) => {
      if (outletId) {
        await assertOutletOwnedByTenant(String(outletId), membership.tenantId, { tx });
      }
      if (Array.isArray(outletIds)) {
        for (const oid of outletIds) {
          await assertOutletOwnedByTenant(String(oid), membership.tenantId, { tx });
        }
      }

      await assertMayGrantAccess(tx, membership, {
        role: normalizedRole,
        permissions,
        outletIds: [outletId, ...(Array.isArray(outletIds) ? outletIds : [])].filter(Boolean).map(String),
      });

      const created = await tx.staffInvitation.create({
        data: {
          tenantId: membership.tenantId,
          email: normalizedEmail,
          fullName: fullName?.trim() || null,
          phone: phone?.trim() || null,
          role: normalizedRole,
          outletId: outletId || null,
          outletIdsJson: Array.isArray(outletIds) ? JSON.stringify(outletIds) : null,
          permissionsJson: Array.isArray(permissions) ? JSON.stringify(permissions) : null,
          tokenHash,
          rawToken,
          invitedBy: user.id,
          expiresAt,
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId: membership.tenantId,
          userId: user.id,
          action: "STAFF_INVITATION_SENT",
          entity: "StaffInvitation",
          entityId: created.id,
          metadataJson: JSON.stringify({
            recipientEmail: normalizedEmail,
            role: normalizedRole,
            invitedBy: user.email,
          }),
        },
      });

      return created;
    });

    const inviteUrl = `${proto}://${host}/staff/accept-invitation/${rawToken}`;

    // Dispatch official email invitation via Clerk outside DB transaction
    let emailSent = false;
    try {
      const client = await clerkClient();
      await client.invitations.createInvitation({
        emailAddress: normalizedEmail,
        redirectUrl: inviteUrl,
        ignoreExisting: true,
      });
      emailSent = true;
    } catch (clerkErr: any) {
      console.warn("[POST /api/staff/invitations] Clerk email dispatch notice:", clerkErr?.errors || clerkErr?.message);
    }

    if (membership.tenant.clerkOrgId) {
      try {
        const client = await clerkClient();
        await client.organizations.createOrganizationInvitation({
          organizationId: membership.tenant.clerkOrgId,
          emailAddress: normalizedEmail,
          role: "org:member",
          redirectUrl: inviteUrl,
        });
      } catch (orgInvErr: any) {
        console.warn("[POST /api/staff/invitations] Clerk org invitation notice:", orgInvErr?.errors || orgInvErr?.message);
      }
    }

    return NextResponse.json({
      ok: true,
      invitationId: invitation.id,
      inviteUrl,
      emailSent,
      expiresAt,
      message: emailSent
        ? `Invitation email successfully sent to ${normalizedEmail}`
        : `Invitation generated successfully for ${normalizedEmail}`,
    });
  } catch (err: any) {
    console.error("[POST /api/staff/invitations] error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to create staff invitation" },
      { status: err.status || 500 }
    );
  }
}

/**
 * DELETE /api/staff/invitations?id=...
 * Revokes an existing invitation.
 */
export async function DELETE(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Invitation ID required" }, { status: 400 });
    }

    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "staff.manage",
    });
    const rlsContext = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId: membership.tenantId,
      accessMode: "tenant_member" as const,
    };

    const revoked = await withRlsTransaction(rlsContext, async (tx) => {
      const invitation = await tx.staffInvitation.findFirst({
        where: { id, tenantId: membership.tenantId },
      });

      if (!invitation) {
        return false;
      }

      await tx.staffInvitation.update({
        where: { id },
        data: { revokedAt: new Date() },
      });

      await tx.auditLog.create({
        data: {
          tenantId: membership.tenantId,
          userId: user.id,
          action: "STAFF_INVITATION_REVOKED",
          entity: "StaffInvitation",
          entityId: id,
          metadataJson: JSON.stringify({ email: invitation.email, role: invitation.role }),
        },
      });

      return true;
    });

    if (!revoked) {
      return NextResponse.json({ error: "Invitation not found" }, { status: 404 });
    }

    return NextResponse.json({ ok: true, message: "Invitation revoked successfully" });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to revoke invitation" },
      { status: err.status || 500 }
    );
  }
}
