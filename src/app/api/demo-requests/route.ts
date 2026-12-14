import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { demoRequestSchema } from "@/lib/validators";
import { getPlatformAdminRlsContext, requirePlatformPermissionApi } from "@/lib/platform-auth";
import { buildRateLimitErrorResponse, checkRateLimit, getClientIp } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const ipLimit = await checkRateLimit(`demo:ip:${ip}`, { limit: 5, windowSeconds: 900 });
    if (!ipLimit.allowed) {
      const err = buildRateLimitErrorResponse(ipLimit, "Too many demo requests. Please try again later.");
      return NextResponse.json(err.body, { status: err.status, headers: err.headers });
    }

    const body = await req.json();
    const parsed = demoRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
    }

    const emailLimit = await checkRateLimit(`demo:id:${parsed.data.email.trim().toLowerCase()}`, {
      limit: 3,
      windowSeconds: 3600,
    });
    if (!emailLimit.allowed) {
      const err = buildRateLimitErrorResponse(emailLimit, "Too many demo requests for this email.");
      return NextResponse.json(err.body, { status: err.status, headers: err.headers });
    }
    const id = crypto.randomUUID();
    await withRlsTransaction({ accessMode: "public_demo" }, (tx) =>
      tx.$executeRaw`
        INSERT INTO "DemoRequest" ("id", "name", "email", "phone", "restaurantName", "city", "message", "status")
        VALUES (
          ${id},
          ${parsed.data.name},
          ${parsed.data.email},
          ${parsed.data.phone},
          ${parsed.data.restaurantName},
          ${parsed.data.city},
          ${parsed.data.message ?? null},
          'NEW'
        )
      `
    );
    return NextResponse.json({ ok: true, id });
  } catch (e: any) {
    return NextResponse.json({ error: e.message || "Failed to submit demo request" }, { status: 500 });
  }
}

export async function GET() {
  const guard = await requirePlatformPermissionApi("platform.dashboard.view");
  if (!guard.ok) return guard.response;
  const list = await withRlsTransaction(getPlatformAdminRlsContext(guard.auth.user), (tx) =>
    tx.demoRequest.findMany({ orderBy: { createdAt: "desc" }, take: 20 })
  );
  return NextResponse.json(list);
}
