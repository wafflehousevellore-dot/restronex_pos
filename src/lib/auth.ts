// Clerk-first auth with JWT fallback (legacy demo/JWT still supported for API tests)
// Prisma User has clerkId, Tenant has clerkOrgId for mapping
import { cookies, headers } from "next/headers";
import { cache } from "react";
import type { Prisma } from "@/generated/prisma/client";
import { applyTransactionRlsContext, withOptionalRlsTransaction, withRlsTransaction } from "./rls-context";
import { signLegacySession, verifyLegacySession } from "./security/jwt";
import { effectiveClerkId, isLegacySessionAllowedFor } from "./security/legacy-credentials";
import { ensureTenantDefaults, provisionTenantWithDefaults } from "./tenant-provisioning";

const COOKIE_NAME = "restronex_session";
const ORG_COOKIE = "restronex_org";

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  avatarUrl?: string | null;
  isPlatformAdmin?: boolean;
};

// ---------- helpers ----------
export async function isHttpsFromHeaders(): Promise<boolean> {
  try {
    const h = await headers();
    return h.get("x-forwarded-proto") === "https" || (h.get("host") || "").includes("e2b.app") || (h.get("x-forwarded-host") || "").includes("e2b.app");
  } catch { return false; }
}
export function isHttpsFromRequest(req: { headers: { get: (k: string) => string | null }; url: string }): boolean {
  return req.headers.get("x-forwarded-proto") === "https" || req.url.startsWith("https://") || (req.headers.get("host") || "").includes("e2b.app");
}

export function getSessionCookieOptions(isHttps: boolean) {
  return {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? ("none" as const) : ("lax" as const),
    ...(isHttps ? { partitioned: true } : {}),
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  };
}

export function getOrgCookieOptions(isHttps: boolean) {
  return {
    httpOnly: false,
    secure: isHttps,
    sameSite: isHttps ? ("none" as const) : ("lax" as const),
    ...(isHttps ? { partitioned: true } : {}),
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  };
}

export function getPreferenceCookieOptions(isHttps: boolean) {
  return {
    httpOnly: false,
    secure: isHttps,
    sameSite: "lax" as const,
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  };
}

/** `clerkUserId`: pass it only when this request itself proved a Clerk sign-in (see isLegacySessionAllowedFor). */
export async function createSession(user: SessionUser, opts?: { secure?: boolean; clerkUserId?: string }) {
  const token = signLegacySession({
    sub: user.id,
    email: user.email,
    name: user.name,
    isPlatformAdmin: user.isPlatformAdmin,
    ...(opts?.clerkUserId ? { clk: opts.clerkUserId } : {}),
  });
  const c = await cookies();
  let isHttps = opts?.secure;
  if (isHttps === undefined) isHttps = await isHttpsFromHeaders();
  c.set(COOKIE_NAME, token, getSessionCookieOptions(isHttps) as unknown as Record<string, unknown>);
  return token;
}

export const AUTH_HTTPONLY_COOKIES = [
  COOKIE_NAME,
  ORG_COOKIE,
  "restronex_platform_mfa",
] as const;

export const AUTH_CLIENT_COOKIES = [
  "restronex_outlet",
  "restronex_session_js",
] as const;

const EPOCH_EXPIRY = "Thu, 01 Jan 1970 00:00:00 GMT";

/**
 * Builds Set-Cookie deletion headers across unpartitioned Lax, unpartitioned
 * SameSite=None, and HTTPS CHIPS Partitioned scopes so cookies minted in either
 * local HTTP or HTTPS iframe/Preview contexts are deterministically evicted.
 */
export function buildClearCookieHeaders(isHttps: boolean): string[] {
  const headers: string[] = [];

  for (const name of AUTH_HTTPONLY_COOKIES) {
    headers.push(
      `${name}=; Path=/; Max-Age=0; Expires=${EPOCH_EXPIRY}; SameSite=Lax; HttpOnly${isHttps ? "; Secure" : ""}`
    );
    if (isHttps) {
      headers.push(
        `${name}=; Path=/; Max-Age=0; Expires=${EPOCH_EXPIRY}; SameSite=None; Secure; HttpOnly`
      );
      headers.push(
        `${name}=; Path=/; Max-Age=0; Expires=${EPOCH_EXPIRY}; SameSite=None; Secure; Partitioned; HttpOnly`
      );
    }
  }

  for (const name of AUTH_CLIENT_COOKIES) {
    headers.push(
      `${name}=; Path=/; Max-Age=0; Expires=${EPOCH_EXPIRY}; SameSite=Lax`
    );
    if (isHttps) {
      headers.push(
        `${name}=; Path=/; Max-Age=0; Expires=${EPOCH_EXPIRY}; SameSite=Lax; Secure`
      );
    }
  }

  return headers;
}

export async function clearSession() {
  const c = await cookies();
  let isHttps = false;
  try {
    isHttps = await isHttpsFromHeaders();
  } catch {}

  const epoch = new Date(0);
  for (const name of AUTH_HTTPONLY_COOKIES) {
    const isPartitionedCandidate = name === COOKIE_NAME || name === ORG_COOKIE;
    if (isHttps && isPartitionedCandidate) {
      c.set(name, "", {
        httpOnly: true,
        secure: true,
        sameSite: "none",
        partitioned: true,
        path: "/",
        maxAge: 0,
        expires: epoch,
      } as unknown as Record<string, unknown>);
    } else {
      c.set(name, "", {
        httpOnly: true,
        secure: isHttps,
        sameSite: "lax",
        path: "/",
        maxAge: 0,
        expires: epoch,
      });
    }
  }

  for (const name of AUTH_CLIENT_COOKIES) {
    c.set(name, "", {
      httpOnly: false,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
      expires: epoch,
    });
  }
}

// ---------- Clerk-first getSession ----------
export type AuthDiagnosticCode =
  | "AUTH_MISSING_HEADER"
  | "AUTH_EMPTY_TOKEN"
  | "AUTH_JWT_EXPIRED"
  | "AUTH_JWT_INVALID"
  | "AUTH_WRONG_INSTANCE"
  | "AUTH_CLERK_USER_LOOKUP_FAILED"
  | "AUTH_IDENTITY_MISMATCH"
  | "AUTH_NO_MEMBERSHIP";

/** The RestroNex user already linked to a verified Clerk user ID (RLS: signup_flow, by clerkId). */
function findUserByClerkId(clerkUserId: string) {
  return withRlsTransaction({ clerkUserId, userEmail: null, accessMode: "signup_flow" }, (tx) =>
    tx.user.findUnique({ where: { clerkId: clerkUserId } })
  );
}

/**
 * The platform owner's Clerk email check, remembered per Clerk user for a few minutes. Without it
 * every page and API request of that login waited for a Clerk Backend API call. Only a verified
 * answer is kept. The platform admin portal does not use this: it asks Clerk every time
 * (verifyPlatformAdminClerkIdentity), and the database flags are read on every request.
 */
const OWNER_EMAIL_CHECK_MS = 5 * 60 * 1000;
const ownerEmailChecks = new Map<string, { email: string; until: number }>();

function recentOwnerEmail(clerkUserId: string): string | null {
  const hit = ownerEmailChecks.get(clerkUserId);
  if (!hit) return null;
  if (hit.until > Date.now()) return hit.email;
  ownerEmailChecks.delete(clerkUserId);
  return null;
}

async function getSessionUncached(): Promise<{
  user: SessionUser | null;
  userId: string | null;
  clerkUserId?: string | null;
  /** The Clerk ID stored on the user row read for this request (may be a placeholder: use effectiveClerkId). */
  clerkId?: string | null;
  orgId?: string | null;
  authErrorCode?: AuthDiagnosticCode;
}> {
  let authErrorCode: AuthDiagnosticCode | undefined;

  // 1) Try Clerk (cookie session via auth() OR mobile Authorization: Bearer <jwt>)
  try {
    // dynamic import so build doesn't fail if Clerk env missing in some contexts
    const { auth, currentUser, verifyToken, clerkClient } = await import("@clerk/nextjs/server");
    const authResult = await auth().catch(() => ({ userId: null, orgId: null }));
    let clerkUserId: string | null = authResult?.userId ?? null;
    let orgId: string | null = (authResult as any)?.orgId ?? null;
    let clerkUser: Awaited<ReturnType<typeof currentUser>> = null;
    // Returning user already linked to this Clerk ID (looked up by the verified session claim).
    let knownUser: Awaited<ReturnType<typeof findUserByClerkId>> = null;

    if (clerkUserId) {
      // Phase 9: currentUser() is an HTTP call to the Clerk Backend API (~200-400 ms) that ran on
      // every page render and API request. Its profile data is only needed to provision or link
      // a user, and for the platform-owner email-verification check, so skip it for a linked,
      // non-admin user. The session itself is still verified by auth() above.
      knownUser = await findUserByClerkId(clerkUserId).catch(() => null);
      if (!knownUser || (knownUser.isPlatformAdmin && !recentOwnerEmail(clerkUserId))) {
        clerkUser = await currentUser();
      }
    } else {
      const h = await headers();
      const authHeader = h.get("authorization") || h.get("Authorization") || "";
      if (!authHeader) {
        authErrorCode = "AUTH_MISSING_HEADER";
      } else {
        const bearerMatch = authHeader.match(/^Bearer\s*(.*)$/i);
        const bearerToken = bearerMatch?.[1]?.trim() || "";
        if (!bearerToken) {
          authErrorCode = "AUTH_EMPTY_TOKEN";
        } else if (!process.env.CLERK_SECRET_KEY) {
          authErrorCode = "AUTH_WRONG_INSTANCE";
        } else {
          try {
            const verified = await verifyToken(bearerToken, {
              secretKey: process.env.CLERK_SECRET_KEY,
            });
            if (verified?.sub) {
              clerkUserId = verified.sub;
              orgId = (verified as any)?.org_id ?? null;
              try {
                // Same fast path as the cookie session: skip the Clerk Backend API call for a
                // linked, non-admin user (the JWT signature was just verified locally).
                knownUser = await findUserByClerkId(clerkUserId).catch(() => null);
                if (!knownUser || (knownUser.isPlatformAdmin && !recentOwnerEmail(clerkUserId))) {
                  const client = await clerkClient();
                  clerkUser = await client.users.getUser(clerkUserId);
                }
              } catch {
                // Non-fatal if user already exists in Postgres; fallback handled below
                clerkUser = null;
              }
            } else {
              authErrorCode = "AUTH_JWT_INVALID";
            }
          } catch (verifyErr: any) {
            const reason = String(verifyErr?.reason || verifyErr?.message || "").toLowerCase();
            if (reason.includes("expired")) {
              authErrorCode = "AUTH_JWT_EXPIRED";
            } else if (
              reason.includes("key") ||
              reason.includes("signature") ||
              reason.includes("issuer") ||
              reason.includes("jwk")
            ) {
              authErrorCode = "AUTH_WRONG_INSTANCE";
            } else {
              authErrorCode = "AUTH_JWT_INVALID";
            }
            console.warn("[Auth Bearer Verify Failed]:", { code: authErrorCode, reason });
          }
        }
      }
    }

    if (clerkUserId) {
      const userPrimaryEmailObj =
        clerkUser?.emailAddresses?.find((e) => e.id === clerkUser.primaryEmailAddressId) ||
        clerkUser?.emailAddresses?.[0];
      const email = userPrimaryEmailObj?.emailAddress || clerkUser?.primaryEmailAddress?.emailAddress || "";
      const isEmailVerified = userPrimaryEmailObj?.verification?.status === "verified";
      const name = clerkUser?.fullName || [clerkUser?.firstName, clerkUser?.lastName].filter(Boolean).join(" ") || clerkUser?.username || email.split("@")[0] || "User";
      const avatarUrl = clerkUser?.imageUrl || null;

      // Resolve or provision User record under transaction-scoped signup_flow RLS
      const provisionOrFindUser = () =>
        withRlsTransaction(
          {
            clerkUserId,
            userEmail: email ? email.toLowerCase() : null,
            accessMode: "signup_flow",
          },
          async (tx) => {
            let u = await tx.user.findUnique({ where: { clerkId: clerkUserId } });
            if (!u && email) {
              const emailMatch = await tx.user.findUnique({ where: { email } });
              if (emailMatch) {
                const realClerkId = effectiveClerkId(emailMatch.clerkId);
                if (realClerkId && realClerkId !== clerkUserId) {
                  console.warn("[getSession] Refusing email-only linkage for mismatched Clerk ID", {
                    userId: emailMatch.id,
                  });
                  authErrorCode = "AUTH_IDENTITY_MISMATCH";
                  throw new Error("AUTH_IDENTITY_MISMATCH");
                }
                if (!realClerkId) {
                  if (!isEmailVerified) {
                    console.warn("[getSession] Refusing linkage for unverified Clerk email", {
                      userId: emailMatch.id,
                    });
                    authErrorCode = "AUTH_IDENTITY_MISMATCH";
                    throw new Error("AUTH_IDENTITY_MISMATCH");
                  }
                  await applyTransactionRlsContext(tx, {
                    userId: emailMatch.id,
                    clerkUserId: null,
                    userEmail: email.toLowerCase(),
                    accessMode: "signup_flow",
                  });
                  // FRD-SEC-01: the row may have been registered with a password by someone
                  // else before this verified Clerk owner arrived; drop any password so only
                  // Clerk can sign in to the linked account.
                  u = await tx.user.update({
                    where: { id: emailMatch.id },
                    data: { clerkId: clerkUserId, avatarUrl, name, passwordHash: null },
                  });
                } else {
                  u = emailMatch;
                }
              }
            }
            if (!u) {
              u = await tx.user.create({
                data: {
                  clerkId: clerkUserId,
                  email: isEmailVerified ? email : `${clerkUserId}@clerk.local`,
                  name,
                  avatarUrl,
                  role: "OWNER",
                  isPlatformAdmin: false,
                },
              });
              await applyTransactionRlsContext(tx, {
                userId: u.id,
                clerkUserId,
                userEmail: email ? email.toLowerCase() : null,
                accessMode: "signup_flow",
              });
              await tx.auditLog.createMany({
                data: [
                  {
                    userId: u.id,
                    action: "USER_CREATED_VIA_CLERK",
                    entity: "User",
                    entityId: u.id,
                    metadataJson: JSON.stringify({ clerkUserId, email }),
                  },
                ],
              });
            }
            return u;
          }
        );

      let dbUser: Awaited<ReturnType<typeof provisionOrFindUser>>;
      try {
        dbUser = knownUser ?? (await provisionOrFindUser());
      } catch (userErr: any) {
        if (userErr?.code !== "P2002") throw userErr;
        dbUser = await withRlsTransaction(
          {
            clerkUserId,
            userEmail: email ? email.toLowerCase() : null,
            accessMode: "signup_flow",
          },
          async (tx) => {
            const existing = await tx.user.findUnique({ where: { clerkId: clerkUserId } });
            if (!existing) throw userErr;
            return existing;
          }
        );
      }

      // If orgId present, discover/map tenant under transaction-scoped RLS without holding DB locks across Clerk HTTP calls
      if (orgId) {
        const discovery = await withRlsTransaction(
          {
            userId: dbUser.id,
            clerkUserId,
            userEmail: dbUser.email.toLowerCase(),
            accessMode: "tenant_discovery",
          },
          async (tx) => {
            const tenant = await tx.tenant.findUnique({ where: { clerkOrgId: orgId } }).catch(() => null);
            if (tenant) {
              const existingMem = await tx.membership.findFirst({
                where: { userId: dbUser.id, tenantId: tenant.id },
              });
              return { tenant, existingOwnedTenant: null, existingMem };
            }
            const existingOwnedTenant = await tx.tenant.findFirst({
              where: { memberships: { some: { userId: dbUser.id, role: "OWNER" } } },
              orderBy: { createdAt: "asc" },
            });
            return { tenant: null, existingOwnedTenant, existingMem: null };
          }
        );

        let tenantByClerk = discovery.tenant;
        // One-time Clerk org name sync is only needed when an existing owned
        // tenant is first linked to this Clerk org (initial org sync). The
        // per-request Clerk organizations.getOrganization() HTTP call was
        // removed for already-linked tenants.
        let needsInitialClerkNameSync = false;

        if (!tenantByClerk) {
          if (discovery.existingOwnedTenant && !discovery.existingOwnedTenant.clerkOrgId) {
            tenantByClerk = await withRlsTransaction(
              {
                userId: dbUser.id,
                clerkUserId,
                tenantId: discovery.existingOwnedTenant.id,
                accessMode: "tenant_member",
              },
              (tx) =>
                tx.tenant.update({
                  where: { id: discovery.existingOwnedTenant!.id },
                  data: { clerkOrgId: orgId },
                })
            );
            needsInitialClerkNameSync = true;
            // Heal any missing defaults (e.g. outlet-less legacy tenants) once,
            // at link time — not on every request.
            try {
              const { ensureSeedPlans } = await import("./seed");
              await ensureSeedPlans({
                rlsContext: {
                  userId: dbUser.id,
                  clerkUserId,
                  tenantId: tenantByClerk.id,
                  accessMode: "tenant_member",
                },
              }).catch(() => undefined);
              await withRlsTransaction(
                {
                  userId: dbUser.id,
                  clerkUserId,
                  tenantId: tenantByClerk.id,
                  accessMode: "tenant_member",
                },
                (tx) => ensureTenantDefaults(tx, tenantByClerk!.id, { ensurePendingSubscription: true })
              );
            } catch {
              // Non-blocking: defaults heal again via provisioning paths.
            }
          } else if (!discovery.existingOwnedTenant) {
            try {
              const { clerkClient } = await import("@clerk/nextjs/server");
              const client = await clerkClient();
              const org = await client.organizations.getOrganization({ organizationId: orgId });
              const slugBase = org.slug || org.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 30);
              const slug = slugBase + "-" + Math.random().toString(36).slice(2, 6);

              // Best-effort plan seeding so the canonical PENDING subscription
              // record can be created; never blocks session resolution.
              try {
                const { ensureSeedPlans } = await import("./seed");
                await ensureSeedPlans({
                  rlsContext: {
                    userId: dbUser.id,
                    clerkUserId,
                    userEmail: dbUser.email.toLowerCase(),
                    accessMode: "signup_flow",
                  },
                }).catch(() => undefined);
              } catch {}

              const newTenantId = `ten_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
              tenantByClerk = await withRlsTransaction(
                {
                  userId: dbUser.id,
                  clerkUserId,
                  userEmail: dbUser.email.toLowerCase(),
                  tenantId: newTenantId,
                  accessMode: "signup_flow",
                },
                async (tx) => {
                  const provisioned = await provisionTenantWithDefaults(tx, {
                    tenantId: newTenantId,
                    clerkOrgId: orgId,
                    name: org.name || "My Restaurant",
                    slug,
                    businessType: "Restaurant",
                    email: email || dbUser.email || "owner@restronex.local",
                    phone: "+91 90000 00000",
                    ownerUserId: dbUser.id,
                    ensurePendingSubscription: true,
                  });
                  const tenant = provisioned.tenant;
                  await applyTransactionRlsContext(tx, {
                    userId: dbUser.id,
                    clerkUserId,
                    tenantId: tenant.id,
                    accessMode: "tenant_member",
                  });
                  await tx.auditLog.create({
                    data: {
                      tenantId: tenant.id,
                      userId: dbUser.id,
                      action: "TENANT_CREATED_FROM_CLERK_ORG",
                      entity: "Tenant",
                      entityId: tenant.id,
                      metadataJson: JSON.stringify({ orgId, orgName: org.name }),
                    },
                  });
                  return tenant;
                }
              );
            } catch (e: any) {
              if (e?.code === "P2002") {
                tenantByClerk = await withRlsTransaction(
                  {
                    userId: dbUser.id,
                    clerkUserId,
                    accessMode: "tenant_discovery",
                  },
                  (tx) => tx.tenant.findUnique({ where: { clerkOrgId: orgId } })
                ).catch(() => null);
              }
              if (!tenantByClerk) {
                console.warn("[getSession] Clerk org lazy create failed", orgId, e);
              }
            }
          }
        }

        if (tenantByClerk) {
          if (!discovery.existingMem) {
            await withRlsTransaction(
              {
                userId: dbUser.id,
                clerkUserId,
                userEmail: dbUser.email.toLowerCase(),
                accessMode: "signup_flow",
              },
              async (tx) => {
                const existing = await tx.membership.findFirst({
                  where: { userId: dbUser.id, tenantId: tenantByClerk!.id },
                });
                if (!existing) {
                  const memberCount = await tx.membership.count({
                    where: { tenantId: tenantByClerk!.id },
                  });
                  if (memberCount === 0) {
                    await tx.membership.create({
                      data: { userId: dbUser.id, tenantId: tenantByClerk!.id, role: "OWNER" },
                    });
                  }
                }
              }
            );
          }

          // One-time initial org name sync only (when an existing tenant was
          // just linked to this Clerk org above). Already-linked tenants skip
          // the per-request Clerk HTTP call entirely.
          if (needsInitialClerkNameSync) try {
            const { clerkClient } = await import("@clerk/nextjs/server");
            const client = await clerkClient();
            const org = await client.organizations.getOrganization({ organizationId: orgId });
            if (org?.name && org.name !== tenantByClerk.name) {
              await withRlsTransaction(
                {
                  userId: dbUser.id,
                  clerkUserId,
                  tenantId: tenantByClerk.id,
                  accessMode: "tenant_member",
                },
                async (tx) => {
                  await tx.tenant.update({
                    where: { id: tenantByClerk!.id },
                    data: { name: org.name },
                  });
                  await tx.restaurantSetting.updateMany({
                    where: { tenantId: tenantByClerk!.id },
                    data: { receiptHeader: org.name },
                  });
                }
              );
              tenantByClerk.name = org.name;
            }
          } catch {
            // non-blocking
          }
        }
      }

      const primaryEmailObj =
        clerkUser?.emailAddresses?.find((e) => e.id === clerkUser.primaryEmailAddressId) ||
        clerkUser?.emailAddresses?.[0];
      const checkedEmail =
        primaryEmailObj?.verification?.status === "verified"
          ? primaryEmailObj.emailAddress.toLowerCase()
          : null;
      if (dbUser.isPlatformAdmin && checkedEmail) {
        ownerEmailChecks.set(clerkUserId, { email: checkedEmail, until: Date.now() + OWNER_EMAIL_CHECK_MS });
      }
      const verifiedPlatformOwner =
        dbUser.isPlatformAdmin &&
        dbUser.role === "PLATFORM_OWNER" &&
        dbUser.email.toLowerCase() === "wafflehousevellore@gmail.com" &&
        (clerkUser ? checkedEmail : recentOwnerEmail(clerkUserId)) === "wafflehousevellore@gmail.com";

      return {
        user: {
          id: dbUser.id,
          email: dbUser.email,
          name: dbUser.name,
          avatarUrl: dbUser.avatarUrl,
          isPlatformAdmin: Boolean(verifiedPlatformOwner),
        },
        userId: dbUser.id,
        clerkUserId,
        clerkId: dbUser.clerkId,
        orgId,
      };
    }
  } catch {
    // Clerk not configured or not authenticated - fall through to JWT
  }

  // 2) Fallback: JWT cookie (never grants Platform Admin privileges)
  try {
    const c = await cookies();
    const token = c.get(COOKIE_NAME)?.value;
    if (!token) return { user: null, userId: null, authErrorCode: authErrorCode || "AUTH_MISSING_HEADER" };
    const decoded = verifyLegacySession(token);
    if (!decoded) return { user: null, userId: null, authErrorCode: authErrorCode || "AUTH_JWT_INVALID" };
    const dbUser = await withRlsTransaction(
      { userId: decoded.sub, accessMode: "tenant_discovery" },
      (tx) => tx.user.findUnique({ where: { id: decoded.sub } })
    );
    if (!dbUser) return { user: null, userId: null };
    // FRD-SEC-01: a legacy session never acts for a Clerk-linked account (see isLegacySessionAllowedFor).
    if (!isLegacySessionAllowedFor(dbUser, decoded)) {
      return { user: null, userId: null, authErrorCode: authErrorCode || "AUTH_JWT_INVALID" };
    }
    return {
      user: {
        id: dbUser.id,
        email: dbUser.email,
        name: dbUser.name,
        avatarUrl: dbUser.avatarUrl,
        isPlatformAdmin: false,
      },
      userId: dbUser.id,
      clerkId: dbUser.clerkId,
    };
  } catch { return { user: null, userId: null }; }
}

/**
 * Request-scoped memoization: layout + page + server-auth helpers in a single
 * RSC render share one Clerk/DB session resolution instead of repeating it.
 * React.cache is strictly per-request (no cross-request/user leakage) and is
 * a pass-through outside RSC rendering (route handlers, test scripts).
 */
export const getSession = cache(getSessionUncached);

async function getActiveOrgIdUncached(): Promise<string | null> {
  // Clerk org takes precedence
  try {
    const { auth } = await import("@clerk/nextjs/server");
    const { userId: clerkUserId, orgId } = await auth();
    if (orgId) {
      if (clerkUserId) {
        const t = await withRlsTransaction(
          { clerkUserId, accessMode: "tenant_discovery" },
          (tx) => tx.tenant.findUnique({ where: { clerkOrgId: orgId } })
        ).catch(() => null);
        if (t) return t.id;
      }
      return orgId; // fallback raw clerk id (resolveTenantId will handle)
    }
  } catch { }
  const c = await cookies();
  return c.get(ORG_COOKIE)?.value ?? null;
}

/** Request-scoped memoization (see getSession note). Read-only resolution. */
export const getActiveOrgId = cache(getActiveOrgIdUncached);

export async function setActiveOrgId(orgId: string) {
  const c = await cookies();
  try {
    const isHttps = await isHttpsFromHeaders();
    if (isHttps) {
      c.set(ORG_COOKIE, orgId, { httpOnly: true, secure: true, sameSite: "none", partitioned: true, path: "/", maxAge: 60 * 60 * 24 * 7 } as unknown as Record<string, unknown>);
      return;
    }
  } catch { }
  c.set(ORG_COOKIE, orgId, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 7 });
}

async function mapToActiveTenant(
  candidateId: string,
  tx: Prisma.TransactionClient
): Promise<{ id: string; status: string } | null> {
  if (!candidateId) return null;
  const byId = await tx.tenant.findUnique({
    where: { id: candidateId },
    select: { id: true, status: true },
  }).catch(() => null);
  if (byId) return byId;
  const byClerk = await tx.tenant.findUnique({
    where: { clerkOrgId: candidateId },
    select: { id: true, status: true },
  }).catch(() => null);
  return byClerk || null;
}

function forbiddenAuthError(message: string): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = 403;
  return err;
}

export interface ResolveTenantOptions {
  roles?: string[];
  allowPlatformAdmin?: boolean;
  verifiedPlatformAdmin?: boolean;
  skipCache?: boolean;
}

/**
 * Resolves the authorized active tenant ID for an authenticated user.
 * - Never trusts an arbitrary explicit or cookie-provided tenant ID without active membership verification.
 * - Rejects unauthorized explicit overrides with HTTP 403 (never silently falls back to another tenant).
 */
export async function resolveTenantId(
  userId: string,
  explicit?: string | null,
  options?: ResolveTenantOptions
): Promise<string | null> {
  if (!userId) return null;
  const explicitKey = explicit?.trim() ? explicit.trim() : "";
  const rolesCsv = (options?.roles ?? []).join(",");
  const allowPlatformAdmin = Boolean(options?.allowPlatformAdmin);
  const verifiedPlatformAdmin = Boolean(options?.verifiedPlatformAdmin);
  if (options?.skipCache) {
    return resolveTenantIdUncached(
      userId,
      explicitKey,
      rolesCsv,
      allowPlatformAdmin,
      verifiedPlatformAdmin
    );
  }
  // Primitive cache keys (roles joined to a CSV) so React.cache can dedupe
  // repeated resolutions within one RSC request (layout + page).
  return resolveTenantIdCached(
    userId,
    explicitKey,
    rolesCsv,
    allowPlatformAdmin,
    verifiedPlatformAdmin
  );
}

async function resolveTenantIdUncached(
  userId: string,
  explicit: string,
  rolesCsv: string,
  allowPlatformAdmin: boolean,
  verifiedPlatformAdmin: boolean
): Promise<string | null> {
  const roleList = rolesCsv ? rolesCsv.split(",").filter(Boolean) : [];
  const options = { roles: roleList, allowPlatformAdmin, verifiedPlatformAdmin };

  // Read Clerk org / cookie BEFORE opening a DB transaction
  let clerkOrgId: string | null = null;
  try {
    const { auth } = await import("@clerk/nextjs/server");
    const { orgId } = await auth();
    clerkOrgId = orgId || null;
  } catch {
    // Clerk absent in non-Clerk test/JWT contexts
  }

  let cookieActiveOrg: string | null = null;
  if (!explicit && !clerkOrgId) {
    cookieActiveOrg = await getActiveOrgId();
  }

  const accessMode =
    options.allowPlatformAdmin && options.verifiedPlatformAdmin
      ? "platform_admin"
      : "tenant_discovery";

  return withRlsTransaction({ userId, accessMode }, async (tx) => {
    // Takes the tenant row the caller just resolved in this same transaction instead of
    // re-reading it by id (two identical queries = two wasted database round trips per page).
    // Same checks: tenant must exist and be ACTIVE, and the user needs an ACTIVE membership.
    const verifyActiveMembership = async (
      tenant: { id: string; status: string } | null
    ): Promise<boolean> => {
      if (!tenant || tenant.status !== "ACTIVE") return false;

      if (options?.allowPlatformAdmin && options?.verifiedPlatformAdmin) {
        return true;
      }

      const mem = await tx.membership.findFirst({
        where: {
          userId,
          tenantId: tenant.id,
          status: "ACTIVE",
          ...(options?.roles?.length ? { role: { in: options.roles } } : {}),
        },
      });
      return Boolean(mem);
    };

    // 1. Explicit override: MUST validate active membership and reject with 403 if unauthorized
    if (explicit && explicit.trim()) {
      const mapped = await mapToActiveTenant(explicit.trim(), tx);
      if (!mapped || mapped.status !== "ACTIVE") {
        throw forbiddenAuthError("Forbidden: requested organization does not exist or is inactive");
      }
      const allowed = await verifyActiveMembership(mapped);
      if (!allowed) {
        throw forbiddenAuthError("Forbidden: unauthorized tenant access");
      }
      return mapped.id;
    }

    // 2. Clerk active orgId: validate active membership; do NOT trust unverified orgId or silently fall back
    if (clerkOrgId) {
      const mapped = await mapToActiveTenant(clerkOrgId, tx);
      if (mapped && (await verifyActiveMembership(mapped))) {
        return mapped.id;
      }
      return null;
    }

    // 3. Active org cookie: validate active membership; do NOT silently fall back if forged/unauthorized
    if (cookieActiveOrg) {
      const mapped = await mapToActiveTenant(cookieActiveOrg, tx);
      if (mapped && (await verifyActiveMembership(mapped))) {
        return mapped.id;
      }
      return null;
    }

    // 4. Default organization resolution strictly across ACTIVE memberships and ACTIVE tenants
    const roleFilter = options?.roles?.length ? { role: { in: options.roles } } : {};
    const paidMem = await tx.membership.findFirst({
      where: {
        userId,
        status: "ACTIVE",
        ...roleFilter,
        tenant: {
          status: "ACTIVE",
          subscriptions: {
            some: { status: "ACTIVE", currentPeriodEnd: { gte: new Date() } },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }).catch(() => null);
    if (paidMem) return paidMem.tenantId;

    const mem = await tx.membership.findFirst({
      where: {
        userId,
        status: "ACTIVE",
        ...roleFilter,
        tenant: { status: "ACTIVE" },
      },
      orderBy: { createdAt: "asc" },
    });
    return mem?.tenantId || null;
  });
}

const resolveTenantIdCached = cache(resolveTenantIdUncached);

export async function requireAuth(): Promise<SessionUser> {
  const { user } = await getSession();
  if (!user) throw new Error("UNAUTHENTICATED");
  return user;
}

export async function getTenantContext(tenantId: string, userId: string, tx?: Prisma.TransactionClient) {
  return withOptionalRlsTransaction(
    { userId, accessMode: "tenant_discovery" },
    async (db) => {
      const mapped = await mapToActiveTenant(tenantId, db);
      if (!mapped || mapped.status !== "ACTIVE") {
        throw forbiddenAuthError("FORBIDDEN: Organization not found or inactive");
      }
      const membership = await db.membership.findFirst({
        where: { tenantId: mapped.id, userId, status: "ACTIVE" },
        include: { tenant: true },
      });
      if (!membership || membership.tenant.status !== "ACTIVE") {
        throw forbiddenAuthError("FORBIDDEN: Not an active member of this organization");
      }
      return { membership, tenant: membership.tenant };
    },
    { tx }
  );
}

export async function assertCan(
  userId: string,
  tenantId: string,
  allowedRoles: string[],
  tx?: Prisma.TransactionClient
) {
  return withOptionalRlsTransaction(
    { userId, accessMode: "tenant_discovery" },
    async (db) => {
      const mapped = await mapToActiveTenant(tenantId, db);
      if (!mapped || mapped.status !== "ACTIVE") {
        throw forbiddenAuthError("FORBIDDEN");
      }
      const m = await db.membership.findFirst({
        where: { tenantId: mapped.id, userId, status: "ACTIVE" },
      });
      if (!m) throw forbiddenAuthError("FORBIDDEN");
      if (allowedRoles.length && !allowedRoles.includes(m.role) && !allowedRoles.includes("*")) {
        if (m.role !== "OWNER") throw forbiddenAuthError("FORBIDDEN: insufficient role");
      }
      return m;
    },
    { tx }
  );
}
