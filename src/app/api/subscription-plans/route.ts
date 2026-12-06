import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  getPlatformAdminRlsContext,
  logPlatformAdminAction,
  requirePlatformPermissionApi,
} from "@/lib/platform-auth";

export async function GET() {
  const plans = await withRlsTransaction({ accessMode: "signup_flow" }, (tx) =>
    tx.subscriptionPlan.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: "asc" },
    })
  );
  return NextResponse.json(plans);
}

export async function PUT(req: NextRequest) {
  try {
    const guard = await requirePlatformPermissionApi("platform.plans.manage");
    if (!guard.ok) return guard.response;

    const body = await req.json();
    const { id, priceMonthlyPaise, priceAnnualPaise, maxOutlets, maxUsers } = body;

    if (!id) {
      return NextResponse.json({ error: "Plan ID is required" }, { status: 400 });
    }

    const result = await withRlsTransaction(
      getPlatformAdminRlsContext(guard.auth.user),
      async (tx) => {
        const existing = await tx.subscriptionPlan.findUnique({ where: { id } });
        if (!existing) {
          return { error: "Plan not found", status: 404 as const };
        }

        const updated = await tx.subscriptionPlan.update({
          where: { id },
          data: {
            ...(priceMonthlyPaise !== undefined ? { priceMonthlyPaise: Number(priceMonthlyPaise) } : {}),
            ...(priceAnnualPaise !== undefined ? { priceAnnualPaise: Number(priceAnnualPaise) } : {}),
            ...(maxOutlets !== undefined ? { maxOutlets: Number(maxOutlets) } : {}),
            ...(maxUsers !== undefined ? { maxUsers: Number(maxUsers) } : {}),
          },
        });

        await logPlatformAdminAction({
          userId: guard.auth.user.id,
          action: "PLATFORM_PLAN_UPDATED",
          entity: "SubscriptionPlan",
          entityId: id,
          metadata: {
            slug: existing.slug,
            previousMonthlyPaise: existing.priceMonthlyPaise,
            newMonthlyPaise: updated.priceMonthlyPaise,
            previousAnnualPaise: existing.priceAnnualPaise,
            newAnnualPaise: updated.priceAnnualPaise,
            maxOutlets: updated.maxOutlets,
            maxUsers: updated.maxUsers,
          },
          tx,
        });

        return { ok: true as const, plan: updated };
      }
    );

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ ok: true, plan: result.plan });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Failed to update plan" }, { status: 500 });
  }
}
