import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import {
  getPlatformAdminRlsContext,
  logPlatformAdminAction,
  requirePlatformPermissionApi,
} from "@/lib/platform-auth";
import { normalizeCouponCode } from "@/lib/coupon-service";

export async function GET() {
  try {
    const guard = await requirePlatformPermissionApi("platform.plans.view");
    if (!guard.ok) return guard.response;

    const coupons = await withRlsTransaction(
      getPlatformAdminRlsContext(guard.auth.user),
      (tx) =>
        tx.platformCoupon.findMany({
          orderBy: { createdAt: "desc" },
          include: {
            _count: {
              select: { redemptions: true },
            },
          },
        })
    );

    return NextResponse.json({ coupons });
  } catch (error) {
    console.error("Failed to list platform coupons:", error);
    return NextResponse.json({ error: "Failed to load coupons" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = await requirePlatformPermissionApi("platform.plans.manage");
    if (!guard.ok) return guard.response;

    const body = await req.json();
    const code = normalizeCouponCode(body.code);
    const discountType = body.discountType === "FLAT_PAISE" ? "FLAT_PAISE" : "PERCENT";
    const discountValue = Math.round(Number(body.discountValue || 0));

    if (!code || !/^[A-Z0-9_-]{3,32}$/.test(code)) {
      return NextResponse.json(
        { error: "Coupon code must be 3–32 characters (A-Z, 0-9, -, _)" },
        { status: 400 }
      );
    }

    if (discountType === "PERCENT" && (discountValue < 1 || discountValue > 100)) {
      return NextResponse.json(
        { error: "Percentage discount must be between 1 and 100" },
        { status: 400 }
      );
    }

    if (discountType === "FLAT_PAISE" && discountValue < 100) {
      return NextResponse.json(
        { error: "Flat discount must be at least ₹1 (100 paise)" },
        { status: 400 }
      );
    }

    const maxDiscountPaise =
      body.maxDiscountPaise !== undefined && body.maxDiscountPaise !== null && body.maxDiscountPaise !== ""
        ? Math.max(0, Math.round(Number(body.maxDiscountPaise)))
        : null;
    const minSubtotalPaise = Math.max(0, Math.round(Number(body.minSubtotalPaise || 0)));
    const allowedPlans = Array.isArray(body.allowedPlans)
      ? body.allowedPlans.map((s: unknown) => String(s).trim()).filter(Boolean)
      : [];
    const allowedCycles = Array.isArray(body.allowedCycles)
      ? body.allowedCycles.map((s: unknown) => String(s).trim()).filter(Boolean)
      : [];
    const maxRedemptions =
      body.maxRedemptions !== undefined && body.maxRedemptions !== null && body.maxRedemptions !== ""
        ? Math.max(1, Math.round(Number(body.maxRedemptions)))
        : null;
    const perTenantLimit = Math.max(1, Math.round(Number(body.perTenantLimit || 1)));
    const startsAt = body.startsAt ? new Date(body.startsAt) : null;
    const expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;
    const description = body.description ? String(body.description).trim() : null;

    const result = await withRlsTransaction(
      getPlatformAdminRlsContext(guard.auth.user),
      async (tx) => {
        const existing = await tx.platformCoupon.findUnique({ where: { code } });
        if (existing) {
          return { error: `Coupon code ${code} already exists`, status: 409 as const };
        }

        const coupon = await tx.platformCoupon.create({
          data: {
            code,
            description,
            discountType,
            discountValue,
            maxDiscountPaise,
            minSubtotalPaise,
            allowedPlans,
            allowedCycles,
            maxRedemptions,
            perTenantLimit,
            startsAt,
            expiresAt,
            isActive,
            createdBy: guard.auth.user.id,
          },
        });

        await logPlatformAdminAction({
          userId: guard.auth.user.id,
          action: "PLATFORM_COUPON_CREATED",
          entity: "PlatformCoupon",
          entityId: coupon.id,
          metadata: {
            code: coupon.code,
            discountType: coupon.discountType,
            discountValue: coupon.discountValue,
            maxRedemptions: coupon.maxRedemptions,
            expiresAt: coupon.expiresAt,
          },
          tx,
        });

        return { ok: true as const, coupon };
      }
    );

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ coupon: result.coupon }, { status: 201 });
  } catch (error) {
    console.error("Failed to create platform coupon:", error);
    return NextResponse.json({ error: "Failed to create coupon" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const guard = await requirePlatformPermissionApi("platform.plans.manage");
    if (!guard.ok) return guard.response;

    const body = await req.json();
    const { id } = body;
    if (!id) {
      return NextResponse.json({ error: "Coupon ID is required" }, { status: 400 });
    }

    const result = await withRlsTransaction(
      getPlatformAdminRlsContext(guard.auth.user),
      async (tx) => {
        const existing = await tx.platformCoupon.findUnique({ where: { id } });
        if (!existing) {
          return { error: "Coupon not found", status: 404 as const };
        }

        const updated = await tx.platformCoupon.update({
          where: { id },
          data: {
            ...(body.isActive !== undefined ? { isActive: Boolean(body.isActive) } : {}),
            ...(body.description !== undefined
              ? { description: body.description ? String(body.description).trim() : null }
              : {}),
            ...(body.maxRedemptions !== undefined
              ? {
                  maxRedemptions:
                    body.maxRedemptions === null || body.maxRedemptions === ""
                      ? null
                      : Math.max(1, Math.round(Number(body.maxRedemptions))),
                }
              : {}),
            ...(body.expiresAt !== undefined
              ? { expiresAt: body.expiresAt ? new Date(body.expiresAt) : null }
              : {}),
          },
        });

        await logPlatformAdminAction({
          userId: guard.auth.user.id,
          action: "PLATFORM_COUPON_UPDATED",
          entity: "PlatformCoupon",
          entityId: id,
          metadata: {
            code: existing.code,
            previousActive: existing.isActive,
            newActive: updated.isActive,
          },
          tx,
        });

        return { ok: true as const, coupon: updated };
      }
    );

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ coupon: result.coupon });
  } catch (error) {
    console.error("Failed to update platform coupon:", error);
    return NextResponse.json({ error: "Failed to update coupon" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const guard = await requirePlatformPermissionApi("platform.plans.manage");
    if (!guard.ok) return guard.response;

    const id = req.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Coupon ID is required" }, { status: 400 });
    }

    const result = await withRlsTransaction(
      getPlatformAdminRlsContext(guard.auth.user),
      async (tx) => {
        const existing = await tx.platformCoupon.findUnique({ where: { id } });
        if (!existing) {
          return { error: "Coupon not found", status: 404 as const };
        }

        await tx.platformCoupon.delete({ where: { id } });

        await logPlatformAdminAction({
          userId: guard.auth.user.id,
          action: "PLATFORM_COUPON_DELETED",
          entity: "PlatformCoupon",
          entityId: id,
          metadata: { code: existing.code },
          tx,
        });

        return { ok: true as const };
      }
    );

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Failed to delete platform coupon:", error);
    return NextResponse.json({ error: "Failed to delete coupon" }, { status: 500 });
  }
}
