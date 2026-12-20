import { NextRequest, NextResponse } from "next/server";
import { signInSchema } from "@/lib/validators";
import bcrypt from "bcryptjs";
import {
  createSession,
  getOrgCookieOptions,
  getPreferenceCookieOptions,
  getSessionCookieOptions,
  isHttpsFromRequest,
} from "@/lib/auth";
import { applyTransactionRlsContext, withRlsTransaction } from "@/lib/rls-context";
import { sanitizeNextPath } from "@/lib/security/safe-redirect";
import { effectiveClerkId, isLegacyPasswordMarker } from "@/lib/security/legacy-credentials";
import {
  buildRateLimitErrorResponse,
  checkRateLimit,
  getClientIp,
  type RateLimitResult,
} from "@/lib/rate-limit";

function rateLimited(result: RateLimitResult): NextResponse {
  const err = buildRateLimitErrorResponse(result, "Too many sign-in attempts. Please try again later.");
  return NextResponse.json(err.body, { status: err.status, headers: err.headers });
}

export async function GET() {
  return NextResponse.json({ error: "Method Not Allowed. Use official authentication." }, { status: 405 });
}

export async function POST(req: NextRequest) {
  try {
    // 1. Coarse IP limit before reading/parsing the body.
    const ip = getClientIp(req);
    const ipLimit = await checkRateLimit(`signin:ip:${ip}`, { limit: 20, windowSeconds: 60 });
    if (!ipLimit.allowed) return rateLimited(ipLimit);

    const ct = req.headers.get("content-type") || "";
    let data: any;
    if (ct.includes("application/json")) {
      data = await req.json();
    } else if (ct.includes("application/x-www-form-urlencoded")) {
      const form = await req.formData();
      data = Object.fromEntries(form.entries());
    } else {
      try { data = await req.json(); } catch { const form = await req.formData(); data = Object.fromEntries(form.entries()); }
    }
    const parsed = signInSchema.safeParse(data);
    if (!parsed.success) {
      if (ct.includes("form-urlencoded") || req.headers.get("accept")?.includes("text/html")) {
        return NextResponse.redirect(new URL(`/sign-in?error=${encodeURIComponent(parsed.error.issues[0].message)}`, req.url));
      }
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
    }

    // 2. Per-account limit to slow credential stuffing against one email.
    const emailLimit = await checkRateLimit(
      `signin:id:${parsed.data.email.toLowerCase()}`,
      { limit: 10, windowSeconds: 300 }
    );
    if (!emailLimit.allowed) return rateLimited(emailLimit);

    const authLookup = await withRlsTransaction(
      { userEmail: parsed.data.email.toLowerCase(), accessMode: "signup_flow" },
      async (tx) => {
        const user = await tx.user.findUnique({ where: { email: parsed.data.email } });
        if (!user) return { user: null, legacyHash: null, mem: null };
        await applyTransactionRlsContext(tx, {
          userId: user.id,
          userEmail: user.email.toLowerCase(),
          accessMode: "tenant_discovery",
        });

        // Legacy accounts created before the Phase 56 migration stored the bcrypt
        // hash in AuditLog.metadataJson. Read it only for migration purposes; it
        // is never returned to clients and is rewritten into User.passwordHash on
        // the first successful sign-in.
        let legacyHash: string | null = null;
        if (!user.passwordHash) {
          const logs = await tx.auditLog.findMany({
            where: { entity: "User", entityId: user.id, action: "USER_SIGNUP" },
            orderBy: { createdAt: "desc" },
            take: 1,
          });
          if (logs.length && logs[0].metadataJson) {
            try {
              const metadata = JSON.parse(logs[0].metadataJson);
              if (typeof metadata?.pwHash === "string") legacyHash = metadata.pwHash;
            } catch {
              legacyHash = null;
            }
          }
        }

        const mem = await tx.membership.findFirst({
          where: { userId: user.id, status: "ACTIVE", tenant: { status: "ACTIVE" } },
        });
        return { user, legacyHash, mem };
      }
    );

    const user = authLookup.user;
    // FRD-SEC-01: an account linked to Clerk signs in only through Clerk (verified email,
    // device verification, breached-password checks). A password hash stored on such a row
    // may have been set by someone else before the owner signed up, so it is never accepted.
    // Same generic response as a wrong password, so this reveals nothing about the account.
    if (user && effectiveClerkId(user.clerkId)) {
      console.warn("[sign-in] legacy password sign-in refused for a Clerk-linked account");
      if (ct.includes("form-urlencoded") || req.headers.get("accept")?.includes("text/html")) {
        return NextResponse.redirect(new URL(`/sign-in?error=${encodeURIComponent("Invalid credentials")}`, req.url));
      }
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }
    if (!user) {
      if (ct.includes("form-urlencoded") || req.headers.get("accept")?.includes("text/html")) {
        return NextResponse.redirect(new URL(`/sign-in?error=${encodeURIComponent("Invalid credentials")}`, req.url));
      }
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }

    const storedHash = user.passwordHash || authLookup.legacyHash;
    let valid = false;
    if (storedHash) {
      valid = await bcrypt.compare(parsed.data.password, storedHash);
    }
    if (!valid) {
      if (ct.includes("form-urlencoded") || req.headers.get("accept")?.includes("text/html")) {
        return NextResponse.redirect(new URL(`/sign-in?error=${encodeURIComponent("Invalid credentials")}`, req.url));
      }
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }

    // 3. Opportunistically migrate a legacy hash into the dedicated column and
    //    clear the bcrypt prefix that older code stored in User.clerkId.
    if (!user.passwordHash && authLookup.legacyHash) {
      try {
        await withRlsTransaction(
          { userId: user.id, userEmail: user.email.toLowerCase(), accessMode: "signup_flow" },
          async (tx) => {
            await applyTransactionRlsContext(tx, {
              userId: user.id,
              userEmail: user.email.toLowerCase(),
              accessMode: "signup_flow",
            });
            await tx.user.update({
              where: { id: user.id },
              data: {
                passwordHash: authLookup.legacyHash,
                ...(isLegacyPasswordMarker(user.clerkId) ? { clerkId: null } : {}),
              },
            });
          }
        );
      } catch (migrationError) {
        console.warn(
          "[sign-in] legacy password migration failed; account remains usable via audit fallback",
          migrationError instanceof Error ? migrationError.message : "unknown error"
        );
      }
    }

    const isHttps = isHttpsFromRequest(req);
    const sessionToken = await createSession(
      { id: user.id, email: user.email, name: user.name, isPlatformAdmin: false },
      { secure: isHttps }
    );
    const mem = authLookup.mem;

    const nextUrl = sanitizeNextPath(
      (data.next as string) || req.nextUrl.searchParams.get("next"),
      "/app/dashboard"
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
    const orgCookieOpts = getOrgCookieOptions(isHttps) as unknown as Record<string, unknown>;
    const prefCookieOpts = getPreferenceCookieOptions(isHttps);

    if (ct.includes("form-urlencoded") || accept.includes("text/html")) {
      // 303 same-origin redirect. `next` is sanitized and never interpolated
      // into an HTML/JS template (previous code was an open-redirect + XSS sink).
      const res = NextResponse.redirect(new URL(nextUrl, req.url), 303);
      res.cookies.set("restronex_session", sessionToken, sessionCookieOpts);
      if (mem?.tenantId) {
        res.cookies.set("restronex_org", mem.tenantId, orgCookieOpts);
      }
      if (plan) res.cookies.set("restronex_plan", plan, prefCookieOpts);
      if (cycle) res.cookies.set("restronex_cycle", cycle, prefCookieOpts);
      return res;
    }

    // The legacy JWT must never be returned in the JSON body: the HttpOnly cookie
    // is the only transport. Returning it enabled token theft via XSS/logs.
    const jsonRes = NextResponse.json({
      ok: true,
      user: { id: user.id, email: user.email, name: user.name, isPlatformAdmin: false },
      tenantId: mem?.tenantId || null,
      next: nextUrl,
    });
    jsonRes.cookies.set("restronex_session", sessionToken, sessionCookieOpts);
    if (mem?.tenantId) {
      jsonRes.cookies.set("restronex_org", mem.tenantId, orgCookieOpts);
    }
    if (plan) jsonRes.cookies.set("restronex_plan", plan, prefCookieOpts);
    if (cycle) jsonRes.cookies.set("restronex_cycle", cycle, prefCookieOpts);
    return jsonRes;
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "Sign-in failed" }, { status: 500 });
  }
}
