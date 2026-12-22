import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { applyTransactionRlsContext, withRlsTransaction } from "@/lib/rls-context";
import { getAuthenticatedUser, type AuthenticatedUser } from "@/lib/server-auth";
import { createSession, getSession } from "@/lib/auth";
import { clerkClient } from "@clerk/nextjs/server";
import { cookies } from "next/headers";
import { decideClerkLink } from "@/lib/security/legacy-credentials";
import { clerkPrimaryEmail } from "@/lib/security/clerk-email";

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function httpError(status: number, message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

function resolveRoleRedirect(rawRole: string | null | undefined): string {
  const role = (rawRole || "").toUpperCase();
  if (role === "CASHIER") return "/staff/pos";
  if (role === "KITCHEN_STAFF") return "/staff/kitchen";
  if (role === "WAITER") return "/staff/tables";
  if (role === "INVENTORY_MANAGER") return "/staff/inventory";
  return "/staff/dashboard";
}

/**
 * FRD-SEC-01: the RestroNex user for a Clerk ID whose session was already verified, using the same
 * linking rule as getSession, the staff callback and the Clerk webhook. Returns null when the email
 * belongs to a row bound to another Clerk user, or is not verified, so nobody is signed in as that row.
 */
async function resolveUserForClerkId(clerkUserId: string): Promise<AuthenticatedUser | null> {
  const client = await clerkClient();
  const clerkUser = await client.users.getUser(clerkUserId);
  const { email, verified } = clerkPrimaryEmail(clerkUser);
  const name = clerkUser.fullName || email.split("@")[0] || "Staff Member";

  const dbUser = await withRlsTransaction(
    { clerkUserId, userEmail: email || null, accessMode: "invitation_flow" },
    async (tx) => {
      const byClerkId = await tx.user.findUnique({ where: { clerkId: clerkUserId } });
      const byEmail = !byClerkId && email ? await tx.user.findUnique({ where: { email } }) : null;
      const decision = decideClerkLink({ byClerkId, byEmail, clerkUserId, emailVerified: verified });

      if (decision.action === "use") return decision.user;
      if (decision.action === "refuse") {
        console.warn("[Accept Invitation] refused to link Clerk user to an existing account:", decision.reason);
        return null;
      }
      if (decision.action === "create") {
        return tx.user.create({
          data: {
            clerkId: clerkUserId,
            email: verified ? email : `${clerkUserId}@clerk.local`,
            name,
            role: "STAFF",
            isPlatformAdmin: false,
          },
        });
      }
      await applyTransactionRlsContext(tx, {
        userId: decision.user.id,
        clerkUserId: null,
        userEmail: email,
        accessMode: "invitation_flow",
      });
      return tx.user.update({
        where: { id: decision.user.id },
        data: { clerkId: clerkUserId, name, passwordHash: null },
      });
    }
  );
  if (!dbUser) return null;
  return {
    id: dbUser.id,
    email: dbUser.email,
    name: dbUser.name,
    clerkUserId,
    isPlatformAdmin: Boolean(dbUser.isPlatformAdmin),
  };
}

/** Does Clerk report this user's stored email as the verified primary address of their account? */
async function isEmailVerifiedByClerk(user: AuthenticatedUser): Promise<boolean> {
  if (!user.clerkUserId) return false;
  try {
    const client = await clerkClient();
    const { email, verified } = clerkPrimaryEmail(await client.users.getUser(user.clerkUserId));
    return verified && email === user.email.toLowerCase().trim();
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    // Never trust client-provided clerkUserId or email as identity proof
    const token = typeof body?.token === "string" ? body.token : undefined;

    let user: AuthenticatedUser | null = await getAuthenticatedUser().catch(() => null);
    // The Clerk ID this request proved, as opposed to the one merely stored on the user's row.
    const session = user ? await getSession().catch(() => null) : null;
    let provenClerkId = session?.userId === user?.id ? session?.clerkUserId : undefined;

    // Strategy 1: Clerk verifyToken from Authorization header
    const authHeader = req.headers.get("authorization") || "";
    const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

    if (!user && bearerToken) {
      try {
        const { verifyToken } = await import("@clerk/nextjs/server");
        const payload = await verifyToken(bearerToken, { secretKey: process.env.CLERK_SECRET_KEY });
        if (payload?.sub) provenClerkId = (user = await resolveUserForClerkId(String(payload.sub)))?.clerkUserId;
      } catch (jwtErr) {
        console.warn("[Accept Invitation] verifyToken notice:", jwtErr);
      }
    }

    // Strategy 2: Authenticate via Clerk request state from Authorization header or cookies
    if (!user) {
      try {
        const client = await clerkClient();
        const reqState = await client.authenticateRequest(req);
        const authedClerkId = reqState.isSignedIn ? reqState.toAuth().userId : null;
        if (authedClerkId) provenClerkId = (user = await resolveUserForClerkId(authedClerkId))?.clerkUserId;
      } catch (authErr) {
        console.warn("[Accept Invitation] Clerk authenticateRequest notice:", authErr);
      }
    }

    if (!user) {
      return NextResponse.json(
        { error: "Please sign in to your Clerk account before accepting an invitation" },
        { status: 401 }
      );
    }

    const normalizedUserEmail = (user.email || "").toLowerCase().trim();
    const tokenHash = token?.trim() ? hashToken(token.trim()) : null;
    // Without the emailed token, the email address is the only proof, so it must be a verified one.
    const mayClaimByEmail = !tokenHash && (await isEmailVerifiedByClerk(user));

    const outcome = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: normalizedUserEmail || null,
        inviteTokenHash: tokenHash,
        accessMode: "invitation_flow",
      },
      async (tx) => {
        let invitation: any = null;
        if (tokenHash) {
          invitation = await tx.staffInvitation.findUnique({
            where: { tokenHash },
            include: {
              tenant: true,
              outlet: true,
            },
          });
        }

        // Fallback: only when the token is omitted, find a pending invitation for the user's verified email
        if (!invitation && mayClaimByEmail && normalizedUserEmail) {
          invitation = await tx.staffInvitation.findFirst({
            where: {
              email: normalizedUserEmail,
              acceptedAt: null,
              revokedAt: null,
              expiresAt: { gt: new Date() },
            },
            orderBy: { createdAt: "desc" },
            include: {
              tenant: true,
              outlet: true,
            },
          });
        }

        if (!invitation) {
          const existingMembership = await tx.membership.findFirst({
            where: {
              status: "ACTIVE",
              userId: user.id,
              tenant: { status: "ACTIVE" },
            },
            include: { tenant: true },
            orderBy: { updatedAt: "desc" },
          });

          if (existingMembership) {
            return {
              alreadyAccepted: true as const,
              membershipId: existingMembership.id,
              tenantId: existingMembership.tenantId,
              tenantName: existingMembership.tenant.name,
              clerkOrgId: existingMembership.tenant.clerkOrgId || null,
              role: existingMembership.role,
              message: `Active workspace found! Entering ${existingMembership.tenant.name}...`,
            };
          }

          throw httpError(404, "Invalid invitation token or link not found");
        }

        if (!invitation.tenant || invitation.tenant.status !== "ACTIVE") {
          throw httpError(403, "Organization is inactive");
        }

        // Require authenticated user's verified email to match the invited email
        if (!normalizedUserEmail || normalizedUserEmail !== invitation.email.toLowerCase().trim()) {
          throw httpError(403, "Forbidden: this invitation is issued to a different email address");
        }

        if (invitation.revokedAt) {
          throw httpError(410, "This invitation was revoked by the restaurant administrator");
        }

        const inviteRole = (invitation.role || "").toUpperCase();
        if (inviteRole === "OWNER" || inviteRole === "HEAD_OFFICE") {
          throw httpError(403, "Forbidden: Owner and Head Office roles cannot be granted through self-service invitation acceptance");
        }

        if (invitation.acceptedAt) {
          const existingMembership = await tx.membership.findFirst({
            where: {
              tenantId: invitation.tenantId,
              status: "ACTIVE",
              userId: user.id,
            },
            include: { tenant: true },
          });

          if (existingMembership) {
            return {
              alreadyAccepted: true as const,
              membershipId: existingMembership.id,
              tenantId: invitation.tenantId,
              tenantName: invitation.tenant.name,
              clerkOrgId: invitation.tenant.clerkOrgId || null,
              role: existingMembership.role,
              message: `Workspace already active. Entering ${invitation.tenant.name}...`,
            };
          }

          throw httpError(409, "This invitation has already been accepted");
        }

        const now = new Date();
        if (now > invitation.expiresAt) {
          throw httpError(410, "This invitation has expired. Please ask your administrator to send a new invite.");
        }

        // Atomic single-use claim to prevent concurrent acceptance races
        const claimed = await tx.staffInvitation.updateMany({
          where: {
            id: invitation.id,
            acceptedAt: null,
            revokedAt: null,
            expiresAt: { gt: now },
          },
          data: { acceptedAt: now },
        });

        if (claimed.count === 0) {
          const existingMembership = await tx.membership.findFirst({
            where: {
              tenantId: invitation.tenantId,
              status: "ACTIVE",
              userId: user.id,
            },
            include: { tenant: true },
          });

          if (existingMembership) {
            return {
              alreadyAccepted: true as const,
              membershipId: existingMembership.id,
              tenantId: invitation.tenantId,
              tenantName: invitation.tenant.name,
              clerkOrgId: invitation.tenant.clerkOrgId || null,
              role: existingMembership.role,
              message: `Workspace already active. Entering ${invitation.tenant.name}...`,
            };
          }

          throw httpError(409, "This invitation has already been accepted");
        }

        // Bind any candidate outlet assignments strictly to active outlets owned by the invitation's tenant
        const candidateOutletIds: string[] = [];
        if (invitation.outletId) candidateOutletIds.push(invitation.outletId);
        let parsedExtraOutletIds: string[] = [];
        if (invitation.outletIdsJson) {
          try {
            const parsed = JSON.parse(invitation.outletIdsJson);
            if (Array.isArray(parsed)) {
              parsedExtraOutletIds = parsed.map((oid) => String(oid));
              for (const oid of parsedExtraOutletIds) {
                if (!candidateOutletIds.includes(oid)) candidateOutletIds.push(oid);
              }
            }
          } catch {
            // ignore parse error
          }
        }

        const validOutletSet = new Set<string>();
        if (candidateOutletIds.length > 0) {
          const validOutlets = await tx.outlet.findMany({
            where: {
              id: { in: candidateOutletIds },
              tenantId: invitation.tenantId,
              status: "ACTIVE",
            },
            select: { id: true },
          });
          for (const o of validOutlets) validOutletSet.add(o.id);
        }

        const verifiedPrimaryOutletId =
          invitation.outletId && validOutletSet.has(invitation.outletId) ? invitation.outletId : null;
        const verifiedExtraOutletIds = parsedExtraOutletIds.filter((oid) => validOutletSet.has(oid));

        // 1. Check/create membership while guarding suspended memberships
        const existingMembership = await tx.membership.findFirst({
          where: {
            userId: user.id,
            tenantId: invitation.tenantId,
          },
        });

        if (existingMembership && existingMembership.status === "SUSPENDED") {
          throw httpError(403, "Forbidden: your staff membership in this organization is suspended");
        }

        // RLS lets an invitee insert their membership but not change one. The Clerk webhook can create a
        // plain STAFF row before the invitation is accepted, so change it as the system, for this tenant
        // only: the invitation was validated and claimed above. The context is replaced again below.
        if (existingMembership) {
          await applyTransactionRlsContext(tx, { tenantId: invitation.tenantId, accessMode: "webhook_system" });
        }
        const membership = existingMembership
          ? await tx.membership.update({
              where: { id: existingMembership.id },
              data: {
                role: inviteRole,
                outletId: verifiedPrimaryOutletId,
                status: "ACTIVE",
                permissionsJson: invitation.permissionsJson,
              },
            })
          : await tx.membership.create({
              data: {
                userId: user.id,
                tenantId: invitation.tenantId,
                role: inviteRole,
                outletId: verifiedPrimaryOutletId,
                status: "ACTIVE",
                permissionsJson: invitation.permissionsJson,
              },
            });

        // Switch transaction context to include invitation's tenantId for profile & outlet linking
        await applyTransactionRlsContext(tx, {
          userId: user.id,
          clerkUserId: user.clerkUserId ?? null,
          userEmail: normalizedUserEmail,
          tenantId: invitation.tenantId,
          inviteTokenHash: tokenHash,
          accessMode: "invitation_flow",
        });

        // 2. Upsert StaffProfile
        await tx.staffProfile.upsert({
          where: { membershipId: membership.id },
          create: {
            membershipId: membership.id,
            fullName: invitation.fullName || user.name || "Staff Member",
            phone: invitation.phone || null,
            status: "ACTIVE",
          },
          update: {
            fullName: invitation.fullName || user.name || undefined,
            phone: invitation.phone || undefined,
            status: "ACTIVE",
          },
        });

        // 3. Multi-outlet assignments (tenant-verified)
        for (const oid of verifiedExtraOutletIds) {
          await tx.outletMember.upsert({
            where: {
              membershipId_outletId: {
                membershipId: membership.id,
                outletId: oid,
              },
            },
            create: {
              membershipId: membership.id,
              outletId: oid,
              status: "ACTIVE",
            },
            update: { status: "ACTIVE" },
          });
        }

        // 4. Switch to tenant_member before inserting tenant AuditLog row
        await applyTransactionRlsContext(tx, {
          userId: user.id,
          clerkUserId: user.clerkUserId ?? null,
          userEmail: normalizedUserEmail,
          tenantId: invitation.tenantId,
          accessMode: "tenant_member",
        });

        await tx.auditLog.create({
          data: {
            tenantId: invitation.tenantId,
            userId: user.id,
            action: "STAFF_INVITATION_ACCEPTED",
            entity: "StaffInvitation",
            entityId: invitation.id,
            metadataJson: JSON.stringify({
              acceptedByUserId: user.id,
              acceptedByEmail: user.email,
              role: inviteRole,
              tenantName: invitation.tenant.name,
            }),
          },
        });

        return {
          alreadyAccepted: false as const,
          membershipId: membership.id,
          tenantId: invitation.tenantId,
          tenantName: invitation.tenant.name,
          clerkOrgId: invitation.tenant.clerkOrgId || null,
          role: inviteRole,
          message: `Welcome to ${invitation.tenant.name}! Your staff workspace is active.`,
        };
      }
    );

    // Sync Clerk Organization Membership outside DB transaction
    if (!outcome.alreadyAccepted && outcome.clerkOrgId && user.clerkUserId) {
      try {
        const client = await clerkClient();
        await client.organizations.createOrganizationMembership({
          organizationId: outcome.clerkOrgId,
          userId: user.clerkUserId,
          role: "org:member",
        });
      } catch (clerkOrgErr: any) {
        console.warn("[Accept Invitation] Clerk Org membership sync notice:", clerkOrgErr?.errors || clerkOrgErr?.message);
      }
    }

    // Set active organization cookie & session
    const c = await cookies();
    c.set("restronex_org", outcome.tenantId, {
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
      sameSite: "lax",
    });

    // A request that came in on an existing password session keeps that session.
    if (provenClerkId) try {
      await createSession(
        {
          id: user.id,
          email: user.email,
          name: user.name,
          isPlatformAdmin: user.isPlatformAdmin,
        },
        { clerkUserId: provenClerkId }
      );
    } catch (sessionErr) {
      console.warn("[Accept Invitation] createSession notice:", sessionErr);
    }

    return NextResponse.json({
      ok: true,
      ...(outcome.alreadyAccepted ? { alreadyAccepted: true } : {}),
      membershipId: outcome.membershipId,
      tenantName: outcome.tenantName,
      role: outcome.role,
      redirectTo: resolveRoleRedirect(outcome.role),
      message: outcome.message,
    });
  } catch (err: any) {
    console.error("[POST /api/staff/invitations/accept] error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to accept staff invitation" },
      { status: err.status || 500 }
    );
  }
}

