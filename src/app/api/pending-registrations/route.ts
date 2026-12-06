import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { z } from "zod";
import { applyTransactionRlsContext, withRlsTransaction } from "@/lib/rls-context";

const pendingRegistrationSchema = z.object({
  businessName: z.string().min(2, "Business name is required"),
  ownerName: z.string().min(2, "Owner name is required"),
  email: z.string().email("Valid email is required"),
  phone: z.string().min(10, "Valid phone number is required"),
  restaurantType: z.string().default("Restaurant"),
  planSlug: z.enum(["starter", "growth", "business"]).default("starter"),
  billingCycle: z.enum(["MONTHLY", "ANNUAL"]).default("MONTHLY"),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = pendingRegistrationSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0].message },
        { status: 400 }
      );
    }

    const { businessName, ownerName, email, phone, restaurantType, planSlug, billingCycle } = parsed.data;
    const normalizedEmail = email.toLowerCase().trim();
    const pendingCookieId = req.cookies.get("restronex_pending_id")?.value;
    const session = await getSession().catch(() => ({ user: null, userId: null }));

    const reg = await withRlsTransaction(
      {
        userId: session?.userId ?? null,
        userEmail: normalizedEmail,
        registrationId: pendingCookieId ?? null,
        accessMode: "signup_flow",
      },
      async (tx) => {
        if (pendingCookieId || session?.user?.email?.toLowerCase() === normalizedEmail) {
          const existing = await tx.pendingRegistration.findFirst({
            where: {
              email: normalizedEmail,
              status: "PENDING",
              ...(pendingCookieId ? { id: pendingCookieId } : {}),
            },
            orderBy: { createdAt: "desc" },
          });
          if (existing) {
            return tx.pendingRegistration.update({
              where: { id: existing.id },
              data: {
                businessName,
                ownerName,
                phone,
                restaurantType,
                planSlug,
                billingCycle,
              },
            });
          }
        }

        const newRegId = `reg_${crypto.randomUUID().replace(/-/g, "")}`;
        await applyTransactionRlsContext(tx, {
          userId: session?.userId ?? null,
          userEmail: normalizedEmail,
          registrationId: newRegId,
          accessMode: "signup_flow",
        });

        return tx.pendingRegistration.create({
          data: {
            id: newRegId,
            businessName,
            ownerName,
            email: normalizedEmail,
            phone,
            restaurantType,
            planSlug,
            billingCycle,
            status: "PENDING",
          },
        });
      }
    );

    const nextUrl = `/sign-up?pendingId=${reg.id}&plan=${planSlug}&cycle=${billingCycle}&next=${encodeURIComponent(
      `/checkout?pendingId=${reg.id}&plan=${planSlug}&cycle=${billingCycle}`
    )}`;

    const res = NextResponse.json({
      ok: true,
      pendingId: reg.id,
      next: nextUrl,
    });

    // Store cookies for persistence across sessions
    res.cookies.set("restronex_pending_id", reg.id, { path: "/", maxAge: 60 * 60 * 24 * 7, sameSite: "lax" });
    res.cookies.set("restronex_plan", planSlug, { path: "/", maxAge: 60 * 60 * 24 * 30, sameSite: "lax" });
    res.cookies.set("restronex_cycle", billingCycle, { path: "/", maxAge: 60 * 60 * 24 * 30, sameSite: "lax" });

    return res;
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Failed to save registration" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const { user, userId } = await getSession();
  if (!userId || !user) {
    return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  }

  const pendingId = req.nextUrl.searchParams.get("id") || req.nextUrl.searchParams.get("pendingId");
  const email = req.nextUrl.searchParams.get("email")?.trim().toLowerCase();

  if (!pendingId && !email) {
    return NextResponse.json({ error: "Missing id or email" }, { status: 400 });
  }

  if (email && !user.isPlatformAdmin && email !== user.email.toLowerCase()) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const reg = await withRlsTransaction(
    {
      userId,
      userEmail: user.email.toLowerCase(),
      registrationId: pendingId ?? null,
      accessMode: user.isPlatformAdmin ? "platform_admin" : "signup_flow",
    },
    (tx) =>
      tx.pendingRegistration.findFirst({
        where: {
          ...(pendingId ? { id: pendingId } : {}),
          ...(email ? { email } : {}),
          ...(!user.isPlatformAdmin ? { email: user.email.toLowerCase() } : {}),
        },
        orderBy: { createdAt: "desc" },
      })
  );

  if (!reg) {
    return NextResponse.json({ error: "Registration not found" }, { status: 404 });
  }

  return NextResponse.json({ reg });
}
