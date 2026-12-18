import { NextRequest, NextResponse } from "next/server";
import { getSession, setActiveOrgId } from "@/lib/auth";
import { withRlsTransaction } from "@/lib/rls-context";

export async function POST(req: NextRequest){
  const { userId, clerkUserId } = await getSession();
  if (!userId) return NextResponse.json({error:"Unauthenticated"},{status:401});
  let body: any; try{ body=await req.json(); }catch{ return NextResponse.json({error:"Invalid JSON"},{status:400}); }
  const { tenantId } = body as { tenantId:string };
  if (!tenantId) return NextResponse.json({error:"tenantId required"},{status:400});
  const mem = await withRlsTransaction(
    { userId, clerkUserId: clerkUserId ?? null, tenantId, accessMode: "tenant_discovery" },
    (tx) =>
      tx.membership.findFirst({
        where: { userId, tenantId, status: "ACTIVE", tenant: { status: "ACTIVE" } },
      })
  );
  if (!mem) return NextResponse.json({error:"Not an active member of this organization"},{status:403});
  await setActiveOrgId(tenantId);
  return NextResponse.json({ ok:true, tenantId });
}
