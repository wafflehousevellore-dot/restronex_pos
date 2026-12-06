export const dynamic = "force-dynamic";
import AppShell from "@/components/app/AppShell";
import { getSession, getActiveOrgId } from "@/lib/auth";
import { withRlsTransaction } from "@/lib/rls-context";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import jwt from "jsonwebtoken";

function resolveLayoutJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.trim().length > 0) return secret;
  if (
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  ) {
    throw new Error("JWT_SECRET environment variable must be configured in production");
  }
  return "dev-jwt-secret-change-in-production-32chars!!";
}
const JWT_SECRET = resolveLayoutJwtSecret();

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
      const decoded = jwt.verify(token, JWT_SECRET) as unknown as { sub:string };
      const dbUser = await withRlsTransaction(
        { userId: decoded.sub, accessMode: "tenant_discovery" },
        (tx) => tx.user.findUnique({ where: { id: decoded.sub } })
      );
      if(dbUser){
        // Also seed httpOnly cookie for next navigation via response (layout can't set, but POS page will)
        return { user: { id:dbUser.id, email:dbUser.email, name:dbUser.name, avatarUrl:dbUser.avatarUrl, isPlatformAdmin:dbUser.isPlatformAdmin }, userId: dbUser.id };
      }
    }
  }catch{}
  return base;
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, userId } = await getSessionWithTokenFallback();
  if (!userId || !user) redirect("/sign-in");
  let tenant: unknown = null;
  let outlet: unknown = null;
  const activeOrgId = await getActiveOrgId();
  if (activeOrgId) {
    const activeMem = await withRlsTransaction(
      { userId, tenantId: activeOrgId, accessMode: "tenant_member" },
      (tx) =>
        tx.membership.findFirst({
          where: {
            userId,
            tenantId: activeOrgId,
            status: "ACTIVE",
            tenant: { status: "ACTIVE" },
          },
          include: { tenant: { include: { outlets: true } } },
        })
    );
    if (activeMem?.tenant) {
      tenant = activeMem.tenant;
      outlet = (activeMem.tenant as unknown as { outlets: unknown[] }).outlets[0] || null;
    }
  }
  if (!tenant) {
    // Prioritize active paid organization so returning customers always land on their working workspace
    const mem = await withRlsTransaction(
      { userId, accessMode: "tenant_discovery" },
      async (tx) =>
        (await tx.membership.findFirst({
          where: {
            userId,
            status: "ACTIVE",
            tenant: {
              status: "ACTIVE",
              subscriptions: {
                some: { status: "ACTIVE", currentPeriodEnd: { gte: new Date() } },
              },
            },
          },
          include: { tenant: { include: { outlets: true } } },
        })) ||
        (await tx.membership.findFirst({
          where: { userId, status: "ACTIVE", tenant: { status: "ACTIVE" } },
          include: { tenant: { include: { outlets: true } } },
        }))
    );
    if (mem) {
      tenant = mem.tenant;
      outlet = (mem.tenant as unknown as { outlets: unknown[] }).outlets[0] || null;
    }
  }
  return <AppShell user={user as unknown as never} tenant={tenant as never} outlet={outlet as never}>{children}</AppShell>;
}
