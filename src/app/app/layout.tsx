export const dynamic = "force-dynamic";
import { RestaurantTimeZoneProvider } from "@/components/app/RestaurantTimeZone";
import { FirstOutletProvider } from "@/components/app/FirstOutlet";
import AppShell from "@/components/app/AppShell";
import { getSession, getActiveOrgId } from "@/lib/auth";
import { withRlsTransaction } from "@/lib/rls-context";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { verifyLegacySession } from "@/lib/security/jwt";
import { isLegacySessionAllowedFor } from "@/lib/security/legacy-credentials";

async function getSessionWithTokenFallback(): Promise<{ user: { id:string; email:string; name:string; avatarUrl?:string|null; isPlatformAdmin?:boolean }|null, userId:string|null }>{
  const base = await getSession();
  if(base.userId) return base;
  // Fallback for E2B iframe where HttpOnly cookie was blocked as third-party:
  // Try token from ?token=xxx or header x-auth-token
  try{
    const h = await headers();
    const c = await cookies();
    // Check URL token via headers (we can try to get it from referer? better check searchParams via headers not available here)
    // Instead check for js cookie fallback
    const jsToken = c.get("restronex_session_js")?.value;
    const token = jsToken || h.get("x-auth-token") || "";
    if(token){
      const decoded = verifyLegacySession(token);
      if (decoded) {
      const dbUser = await withRlsTransaction(
        { userId: decoded.sub, accessMode: "tenant_discovery" },
        (tx) => tx.user.findUnique({ where: { id: decoded.sub } })
      );
      // FRD-SEC-01: legacy sessions never act for a Clerk-linked account, and (as in getSession)
      // never carry platform-admin rights.
      if(dbUser && isLegacySessionAllowedFor(dbUser, decoded)){
        // Also seed httpOnly cookie for next navigation via response (layout can't set, but POS page will)
        return { user: { id:dbUser.id, email:dbUser.email, name:dbUser.name, avatarUrl:dbUser.avatarUrl, isPlatformAdmin:false }, userId: dbUser.id };
      }
      }
    }
  }catch{}
  return base;
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Session and active-org resolution are independent (org lookup only needs
  // Clerk claims/cookies), so start both in parallel instead of sequentially.
  // Both are React.cache()-deduped against the child page's identical calls.
  const [session, activeOrgId, cookieStore] = await Promise.all([
    getSessionWithTokenFallback(),
    getActiveOrgId(),
    cookies(),
  ]);
  const preferredOutletId = cookieStore.get("restronex_outlet")?.value;
  const { user, userId } = session;
  if (!userId || !user) redirect("/sign-in");
  const resolvedWorkspace = await withRlsTransaction(
    { userId, accessMode: "tenant_discovery" },
    async (tx) => {
      // Single query replaces the previous up-to-three sequential findFirst
      // waterfall. Selection precedence is preserved exactly:
      //   1. ACTIVE membership on an ACTIVE tenant matching the active org
      //   2. earliest membership whose tenant has a currently ACTIVE paid sub
      //   3. earliest membership overall
      const memberships = await tx.membership.findMany({
        where: { userId },
        orderBy: { createdAt: "asc" },
        include: {
          tenant: {
            include: {
              outlets: { orderBy: { createdAt: "asc" } },
              subscriptions: { select: { status: true, currentPeriodEnd: true } },
            },
          },
        },
      });
      const nowMs = new Date().getTime();
      const mem =
        (activeOrgId
          ? memberships.find(
              (m) =>
                m.status === "ACTIVE" &&
                m.tenant?.status === "ACTIVE" &&
                (m.tenant.id === activeOrgId || m.tenant.clerkOrgId === activeOrgId)
            )
          : undefined) ||
        memberships.find((m) =>
          (m.tenant?.subscriptions ?? []).some(
            (s) => s.status === "ACTIVE" && new Date(s.currentPeriodEnd).getTime() >= nowMs
          )
        ) ||
        memberships[0] ||
        null;
      const tenant = mem?.tenant ?? null;
      const tenantOutlets = ((tenant as unknown as { outlets?: Array<{ id: string; status?: string }> })?.outlets ?? []);
      const activeOutlets = tenantOutlets.filter((o) => o.status !== "INACTIVE");
      const outletPool = activeOutlets.length > 0 ? activeOutlets : tenantOutlets;
      const outlet =
        (preferredOutletId ? outletPool.find((o) => o.id === preferredOutletId) : undefined) ||
        outletPool[0] ||
        null;
      // Staff tied to one outlet start there; everyone else starts on the outlet in the header
      const firstOutletId = (mem && mem.role !== "OWNER" && mem.outletId) || outlet?.id || null;
      return { tenant, outlet, firstOutletId };
    }
  );
  const tenant = resolvedWorkspace.tenant;
  const outlet = resolvedWorkspace.outlet;
  return (
    <RestaurantTimeZoneProvider timeZone={tenant?.timeZone} name={tenant?.name}>
      <FirstOutletProvider outletId={resolvedWorkspace.firstOutletId}>
        <AppShell user={user as unknown as never} tenant={tenant as never} outlet={outlet as never}>{children}</AppShell>
      </FirstOutletProvider>
    </RestaurantTimeZoneProvider>
  );
}
