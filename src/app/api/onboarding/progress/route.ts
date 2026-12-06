import { NextRequest, NextResponse } from "next/server";
import { getSession, resolveTenantId } from "@/lib/auth";
import { withRlsTransaction } from "@/lib/rls-context";
import { authErrorResponse, requireStaffContext } from "@/lib/server-auth";

export async function GET(_req: NextRequest){
  try {
    const { userId } = await getSession();
    if (!userId) return NextResponse.json({error:"Unauthenticated"},{status:401});
    const tenantId = await resolveTenantId(userId);
    if (!tenantId) return NextResponse.json({ tenantId:null, onboardingStep:0, onboardingComplete:false });
    const { user, membership } = await requireStaffContext({ tenantId });
    const tenant = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        tenantId: membership.tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      (tx) => tx.tenant.findUnique({ where: { id: membership.tenantId } })
    );
    if (!tenant) return NextResponse.json({ tenantId:null, onboardingStep:0, onboardingComplete:false });
    return NextResponse.json({ tenantId: tenant.id, onboardingStep: tenant.onboardingStep, onboardingComplete: tenant.onboardingComplete, name: tenant.name });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest){
  try {
    const { userId } = await getSession();
    if (!userId) return NextResponse.json({error:"Unauthenticated"},{status:401});
    let body: any; try{ body=await req.json(); }catch{ return NextResponse.json({error:"Invalid JSON"},{status:400}); }
    const { tenantId: explicit, step, complete } = body as { tenantId?:string; step?:number; complete?:boolean };
    const { user, membership } = await requireStaffContext({
      tenantId: explicit || undefined,
      roles: ["OWNER"],
    });
    const tenantId = membership.tenantId;
    const data:any = {};
    if (typeof step === "number") data.onboardingStep = Math.max(0, Math.min(9, step));
    if (typeof complete === "boolean") data.onboardingComplete = complete;
    const updated = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      async (tx) => {
        const u = await tx.tenant.update({ where: { id: tenantId }, data });
        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "ONBOARDING_PROGRESS",
            entity: "Tenant",
            entityId: tenantId,
            metadataJson: JSON.stringify({ step: u.onboardingStep, complete: u.onboardingComplete }),
          },
        });
        return u;
      }
    );
    return NextResponse.json({ ok:true, onboardingStep: updated.onboardingStep, onboardingComplete: updated.onboardingComplete });
  } catch (err) {
    return authErrorResponse(err);
  }
}
