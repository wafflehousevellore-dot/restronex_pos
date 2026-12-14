import { NextRequest, NextResponse } from "next/server";
import { signUpSchema } from "@/lib/validators";
import bcrypt from "bcryptjs";
import {
  createSession,
  getPreferenceCookieOptions,
  getSessionCookieOptions,
  isHttpsFromRequest,
} from "@/lib/auth";
import { ensureSeedPlans } from "@/lib/seed";
import { applyTransactionRlsContext, withRlsTransaction } from "@/lib/rls-context";
import { sanitizeNextPath } from "@/lib/security/safe-redirect";
import { buildRateLimitErrorResponse, checkRateLimit, getClientIp, type RateLimitResult } from "@/lib/rate-limit";

function rateLimited(result: RateLimitResult): NextResponse {
  const err = buildRateLimitErrorResponse(result, "Too many sign-up attempts. Please try again later.");
  return NextResponse.json(err.body, { status: err.status, headers: err.headers });
}

export async function POST(req: NextRequest){
  try{
    const ip = getClientIp(req);
    const ipLimit = await checkRateLimit(`signup:ip:${ip}`, { limit: 10, windowSeconds: 3600 });
    if (!ipLimit.allowed) return rateLimited(ipLimit);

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
    const emailLimit = await checkRateLimit(
      `signup:id:${parsed.data.email.toLowerCase()}`,
      { limit: 5, windowSeconds: 3600 }
    );
    if (!emailLimit.allowed) return rateLimited(emailLimit);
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
            passwordHash: hash,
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
            metadataJson: JSON.stringify({ email: created.email, authProvider: "password" }),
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
    const isHttps = isHttpsFromRequest(req);
    const sessionToken = await createSession(
      { id: user.id, email: user.email, name: user.name },
      { secure: isHttps }
    );
    const nextUrl = sanitizeNextPath(
      (data.next as string) || req.nextUrl.searchParams.get("next"),
      "/app/organization"
    );
    const rawPlan = (data.plan as string) || req.nextUrl.searchParams.get("plan");
    const rawCycle = (data.cycle as string) || req.nextUrl.searchParams.get("cycle");
    const plan =
      typeof rawPlan === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(rawPlan) ? rawPlan : null;
    const normalizedCycle = typeof rawCycle === "string" ? rawCycle.toUpperCase() : "";
    const cycle =
      normalizedCycle === "MONTHLY" || normalizedCycle === "ANNUAL" ? normalizedCycle : null;
    const accept = req.headers.get("accept") || "";
    const sessionCookieOpts = getSessionCookieOptions(isHttps) as unknown as Record<string, unknown>;
    const prefCookieOpts = getPreferenceCookieOptions(isHttps);

    if (ct.includes("form-urlencoded") || accept.includes("text/html")) {
      // 303 same-origin redirect. The previous implementation interpolated the
      // user-controlled `next` value into <meta refresh> and inline JS, which was
      // both an open redirect and a reflected XSS sink. `nextUrl` is sanitized to
      // a same-origin relative path and is never written into an HTML template.
      const res = NextResponse.redirect(new URL(nextUrl, req.url), 303);
      res.cookies.set("restronex_session", sessionToken, sessionCookieOpts);
      if (plan) res.cookies.set("restronex_plan", plan, prefCookieOpts);
      if (cycle) res.cookies.set("restronex_cycle", cycle, prefCookieOpts);
      return res;
    }
    const jsonRes = NextResponse.json({ ok:true, userId: user.id, next: nextUrl });
    jsonRes.cookies.set("restronex_session", sessionToken, sessionCookieOpts);
    if (plan) jsonRes.cookies.set("restronex_plan", plan, prefCookieOpts);
    if (cycle) jsonRes.cookies.set("restronex_cycle", cycle, prefCookieOpts);
    return jsonRes;
  }catch(e:any){ return NextResponse.json({ error:e.message },{ status:500}); }
}
