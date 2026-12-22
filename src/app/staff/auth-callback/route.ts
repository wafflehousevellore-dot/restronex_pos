export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { applyTransactionRlsContext, withRlsTransaction } from "@/lib/rls-context";
import { signLegacySession, verifyLegacySession } from "@/lib/security/jwt";
import { decideClerkLink, isLegacySessionAllowedFor } from "@/lib/security/legacy-credentials";
import { clerkPrimaryEmail } from "@/lib/security/clerk-email";
import { sanitizeNextPath } from "@/lib/security/safe-redirect";

const COOKIE_NAME = "restronex_session";
const ORG_COOKIE = "restronex_org";

export async function GET(req: NextRequest) {
  try {
    const searchParams = req.nextUrl.searchParams;
    const selectedOrgParam = searchParams.get("org") || req.cookies.get(ORG_COOKIE)?.value;
    const nextParam = searchParams.get("next");

    let userId: string | null = null;
    let userEmail: string = "";
    let userName: string = "";
    let isPlatformAdmin = false;
    let clerkUserId: string | null = null;
    let signedInWithClerk = false;
    let storedEmailVerified = false;

    // 1. Authenticate via Clerk first
    try {
      const { auth, currentUser } = await import("@clerk/nextjs/server");
      const { userId: clerkId } = await auth();
      if (clerkId) {
        clerkUserId = clerkId;
        const clerkUser = await currentUser();
        // The address that is matched and the address that is checked must be the same one.
        const { email: normalizedEmail, verified: emailVerified } = clerkPrimaryEmail(clerkUser);
        const name = clerkUser?.fullName || (normalizedEmail ? normalizedEmail.split("@")[0] : "Staff Member");

        const foundUser = await withRlsTransaction(
          {
            clerkUserId,
            userEmail: normalizedEmail || null,
            accessMode: "invitation_flow",
          },
          async (tx) => {
            // FRD-SEC-01: look up by Clerk id first, then by email, and decide with the shared rule
            // (never adopt a row bound to another Clerk user; bind an unbound row only for a verified email).
            const byClerkId = await tx.user.findUnique({ where: { clerkId: clerkUserId! } });
            const byEmail =
              !byClerkId && normalizedEmail ? await tx.user.findUnique({ where: { email: normalizedEmail } }) : null;
            const decision = decideClerkLink({ byClerkId, byEmail, clerkUserId: clerkUserId!, emailVerified });

            if (decision.action === "use") return decision.user;
            if (decision.action === "refuse") {
              console.warn("[Staff Auth Callback] refused to link Clerk user to an existing account:", decision.reason);
              return null;
            }
            if (decision.action === "create") {
              if (!normalizedEmail || !emailVerified) return null;
              return tx.user.create({
                data: {
                  clerkId: clerkUserId,
                  email: normalizedEmail,
                  name,
                  role: "STAFF",
                  isPlatformAdmin: false,
                },
              });
            }
            await applyTransactionRlsContext(tx, {
              userId: decision.user.id,
              clerkUserId: null,
              userEmail: normalizedEmail || decision.user.email.toLowerCase(),
              accessMode: "invitation_flow",
            });
            return tx.user.update({
              where: { id: decision.user.id },
              data: { clerkId: clerkUserId, passwordHash: null },
            });
          }
        );

        if (foundUser) {
          userId = foundUser.id;
          userEmail = foundUser.email;
          userName = foundUser.name;
          isPlatformAdmin = Boolean(foundUser.isPlatformAdmin);
          signedInWithClerk = true;
          storedEmailVerified = emailVerified && normalizedEmail === foundUser.email.toLowerCase();
        }
      }
    } catch (clerkErr) {
      console.warn("[Staff Auth Callback] Clerk lookup:", clerkErr);
    }

    // 2. JWT fallback if no Clerk user
    if (!userId) {
      clerkUserId = null; // a refused Clerk identity must not travel with someone else's session
      const existingToken = req.cookies.get(COOKIE_NAME)?.value;
      if (existingToken) {
        try {
          const decoded = verifyLegacySession(existingToken);
          if (decoded?.sub) {
            const dbUser = await withRlsTransaction(
              { userId: decoded.sub, accessMode: "tenant_discovery" },
              (tx) => tx.user.findUnique({ where: { id: decoded.sub } })
            );
            // FRD-SEC-01: a legacy session never acts for a Clerk-linked account, and carries no
            // platform-admin rights (same rule as getSession).
            if (dbUser && isLegacySessionAllowedFor(dbUser, decoded)) {
              userId = dbUser.id;
              userEmail = dbUser.email;
              userName = dbUser.name;
              isPlatformAdmin = false;
            }
          }
        } catch {}
      }
    }

    // If still unauthenticated, redirect to staff login
    if (!userId) {
      const loginUrl = new URL("/staff/login", req.url);
      if (nextParam) loginUrl.searchParams.set("next", nextParam);
      return NextResponse.redirect(loginUrl);
    }

    const normalizedUserEmail = userEmail ? userEmail.toLowerCase() : null;

    // 3. Fetch all active memberships for this authenticated user via tenant_discovery RLS
    const discoveryResult = await withRlsTransaction(
      {
        userId,
        clerkUserId: clerkUserId ?? null,
        userEmail: normalizedUserEmail,
        accessMode: "tenant_discovery",
      },
      async (tx) => {
        const activeMemberships = await tx.membership.findMany({
          where: {
            userId,
            status: "ACTIVE",
            tenant: { status: "ACTIVE" },
          },
          include: {
            tenant: { select: { id: true, name: true, slug: true, clerkOrgId: true, status: true } },
          },
          orderBy: { createdAt: "asc" },
        });

        let ownerMembership: { id: string } | null = null;
        if (activeMemberships.length === 0) {
          ownerMembership = await tx.membership.findFirst({
            where: { userId, role: "OWNER" },
            select: { id: true },
          });
        }

        return { activeMemberships, ownerMembership };
      }
    );

    const allActiveMemberships = discoveryResult.activeMemberships;

    // 4. Handle zero active memberships
    if (allActiveMemberships.length === 0) {
      if (discoveryResult.ownerMembership || isPlatformAdmin) {
        return NextResponse.redirect(new URL("/app/auth-callback", req.url));
      }

      // The redirect carries the invitation token, so only a verified owner of the address gets it.
      if (normalizedUserEmail && storedEmailVerified) {
        const pendingInvite = await withRlsTransaction(
          {
            userId,
            clerkUserId: clerkUserId ?? null,
            userEmail: normalizedUserEmail,
            accessMode: "invitation_flow",
          },
          (tx) =>
            tx.staffInvitation.findFirst({
              where: {
                email: normalizedUserEmail,
                acceptedAt: null,
                revokedAt: null,
                expiresAt: { gt: new Date() },
              },
              orderBy: { createdAt: "desc" },
            })
        );
        if (pendingInvite) {
          return NextResponse.redirect(new URL(`/staff/accept-invitation?token=${pendingInvite.rawToken || ""}`, req.url));
        }
      }

      return NextResponse.redirect(new URL("/staff/login?error=no_membership", req.url));
    }

    // 6. Handle multiple active memberships
    if (allActiveMemberships.length > 1 && !searchParams.get("org")) {
      return NextResponse.redirect(new URL("/staff/choose-organization", req.url));
    }

    // 7. Resolve target membership
    const targetMembership =
      (selectedOrgParam
        ? allActiveMemberships.find((m) => m.tenantId === selectedOrgParam)
        : null) || allActiveMemberships[0];

    if (!targetMembership) {
      return NextResponse.redirect(new URL("/staff/choose-organization", req.url));
    }

    if (
      targetMembership.status !== "ACTIVE" ||
      (targetMembership.tenant && targetMembership.tenant.status !== "ACTIVE")
    ) {
      return NextResponse.redirect(new URL("/staff/login?error=suspended", req.url));
    }

    // 8. Role-based immediate landing station routing
    const role = (targetMembership.role || "").toUpperCase();
    const safeNextParam = nextParam ? sanitizeNextPath(nextParam, "/staff/dashboard") : null;
    let destination = "/staff/dashboard";
    if (role === "CASHIER") {
      destination = "/staff/pos";
    } else if (role === "KITCHEN_STAFF" || role === "KITCHEN") {
      destination = "/staff/kitchen";
    } else if (role === "WAITER") {
      destination = "/staff/tables";
    } else if (role === "INVENTORY_MANAGER" || role === "INVENTORY") {
      destination = "/staff/inventory";
    } else if (role === "OWNER" || role === "PLATFORM_OWNER") {
      destination = safeNextParam || "/staff/dashboard";
    }

    if (
      safeNextParam &&
      safeNextParam.startsWith("/staff") &&
      safeNextParam !== "/staff/login" &&
      safeNextParam !== "/staff/auth-callback" &&
      safeNextParam !== "/staff/choose-organization"
    ) {
      destination = safeNextParam;
    }

    // 9. Retroactive Clerk Org link (safe, non-blocking)
    if (targetMembership.tenant?.clerkOrgId && clerkUserId) {
      try {
        const { clerkClient } = await import("@clerk/nextjs/server");
        const client = await clerkClient();
        await client.organizations.createOrganizationMembership({
          organizationId: targetMembership.tenant.clerkOrgId,
          userId: clerkUserId,
          role: "org:member",
        }).catch(() => null);
      } catch {}
    }

    // 10. Create response and safely set both session and org cookies
    const redirectUrl = new URL(destination, req.url);
    const res = NextResponse.redirect(redirectUrl);

    const isSecure = process.env.NODE_ENV === "production" || req.headers.get("x-forwarded-proto") === "https";

    // Only a Clerk sign-in earns a new session. An existing password session stays as it is: renewing
    // it here would let a copied cookie outlive its 7 days for ever.
    if (signedInWithClerk && clerkUserId) {
      const token = signLegacySession(
        { sub: userId, email: userEmail, name: userName, isPlatformAdmin, clk: clerkUserId },
        "7d"
      );
      res.cookies.set(COOKIE_NAME, token, {
        httpOnly: true,
        secure: isSecure,
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 7,
      });
    }

    res.cookies.set(ORG_COOKIE, targetMembership.tenantId, {
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
      sameSite: "lax",
      secure: isSecure,
    });

    return res;
  } catch (error) {
    console.error("[Staff Auth Callback Error]", error);
    return NextResponse.redirect(new URL("/staff/login?error=sync_delay", req.url));
  }
}
