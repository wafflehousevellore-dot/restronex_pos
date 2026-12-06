import { NextRequest, NextResponse } from "next/server";
import { signUpSchema } from "@/lib/validators";
import bcrypt from "bcryptjs";
import { createSession, isHttpsFromRequest } from "@/lib/auth";
import { ensureSeedPlans } from "@/lib/seed";
import { applyTransactionRlsContext, withRlsTransaction } from "@/lib/rls-context";
import { sanitizeInternalRedirectPath } from "@/lib/redirect-safety";

export async function POST(req: NextRequest){
  try{
    await ensureSeedPlans({ rlsContext: { accessMode: "signup_flow" } });
    const ct = req.headers.get("content-type") || "";
    let data: any;
    if (ct.includes("application/json")) data = await req.json();
    else if (ct.includes("x-www-form-urlencoded")) { const f=await req.formData(); data=Object.fromEntries(f.entries()); }
    else { try{ data=await req.json(); }catch{ const f=await req.formData(); data=Object.fromEntries(f.entries()); } }
    const parsed = signUpSchema.safeParse(data);
    if(!parsed.success) {
      if (ct.includes("form-urlencoded")) return NextResponse.redirect(new URL(`/sign-up?error=${encodeURIComponent(parsed.error.issues[0].message)}`, req.url));
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status:400 });
    }
    const hash = await bcrypt.hash(parsed.data.password, 10);
    const outcome = await withRlsTransaction(
      { userEmail: parsed.data.email.toLowerCase(), accessMode: "signup_flow" },
      async (tx) => {
        const exists = await tx.user.findUnique({ where: { email: parsed.data.email } });
        if (exists) return { conflict: true as const, user: null };
        const created = await tx.user.create({
          data: {
            email: parsed.data.email,
            name: parsed.data.name,
            role: "OWNER",
            isPlatformAdmin: false,
            clerkId: null,
          },
        });
        await applyTransactionRlsContext(tx, {
          userId: created.id,
          userEmail: created.email.toLowerCase(),
          accessMode: "signup_flow",
        });
        await tx.auditLog.create({
          data: {
            userId: created.id,
            action: "USER_SIGNUP",
            entity: "User",
            entityId: created.id,
            metadataJson: JSON.stringify({ email: created.email, pwHash: hash }),
          },
        });
        return { conflict: false as const, user: created };
      }
    );
    if (outcome.conflict || !outcome.user) {
      if (ct.includes("form-urlencoded")) return NextResponse.redirect(new URL(`/sign-up?error=${encodeURIComponent("Email already registered. Please sign in.")}`, req.url));
      return NextResponse.json({ error: "Email already registered. Please sign in." }, { status:400 });
    }
    const user = outcome.user;
    await createSession({ id: user.id, email: user.email, name: user.name }, { secure: isHttpsFromRequest(req) });
    const rawNextUrl = (data.next as string) || req.nextUrl.searchParams.get("next");
    const nextUrl = sanitizeInternalRedirectPath(rawNextUrl, {
      allowedPrefixes: ["/app", "/checkout", "/organization", "/staff"],
      excludedPrefixes: ["/staff/login", "/staff/auth-callback"],
      fallback: "/app/organization",
    });
    const plan = (data.plan as string) || req.nextUrl.searchParams.get("plan");
    const cycle = (data.cycle as string) || req.nextUrl.searchParams.get("cycle");
    const accept = req.headers.get("accept") || "";
    if (ct.includes("form-urlencoded") || accept.includes("text/html")) {
      const res = NextResponse.redirect(new URL(nextUrl, req.url), 303);
      if (plan) res.cookies.set("restronex_plan", plan, { path:"/", maxAge: 60*60*24*30 });
      if (cycle) res.cookies.set("restronex_cycle", cycle, { path:"/", maxAge: 60*60*24*30 });
      return res;
    }
    const jsonRes = NextResponse.json({ ok:true, userId: user.id, next: nextUrl });
    if (plan) jsonRes.cookies.set("restronex_plan", plan, { path:"/", maxAge: 60*60*24*30 });
    if (cycle) jsonRes.cookies.set("restronex_cycle", cycle, { path:"/", maxAge: 60*60*24*30 });
    return jsonRes;
  }catch(e:any){ return NextResponse.json({ error:e.message },{ status:500}); }
}
