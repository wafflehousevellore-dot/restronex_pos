import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { authErrorResponse, assertOutletOwnedByTenant, requireOutletAccess, requireStaffContext } from "@/lib/server-auth";
import {
  getOffersConfig,
  lockOffers,
  saveOffersConfig,
  validateCouponEligibility,
  Coupon,
} from "@/lib/crm-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "pos.view",
    });
    const rlsContext = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId: membership.tenantId,
      accessMode: "tenant_member" as const,
    };
    const offers = await withRlsTransaction(rlsContext, async (tx) => {
      return await getOffersConfig(membership.tenantId, { tx });
    });
    return NextResponse.json(offers, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action } = body;
    const isPosValidation = action === "VALIDATE_COUPON";
    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: typeof body?.tenantId === "string" ? body.tenantId : undefined,
      ...(isPosValidation
        ? { permission: "pos.apply_discount" }
        : { roles: ["OWNER", "MANAGER", "HEAD_OFFICE"] }),
    });
    const tenantId = membership.tenantId;
    const rlsContext = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member" as const,
    };

    return await withRlsTransaction(rlsContext, async (tx) => {
      if (!isPosValidation) await lockOffers(tx, tenantId);
      const current = await getOffersConfig(tenantId, { tx });

      // 1. Save Membership Tiers
      if (action === "SAVE_TIERS") {
        const { tiers } = body;
        if (!Array.isArray(tiers)) {
          return NextResponse.json({ error: "Tiers array required" }, { status: 400 });
        }
        const updated = await saveOffersConfig(tenantId, { membershipTiers: tiers }, { tx });
        return NextResponse.json({ success: true, offers: updated });
      }

      // 2. Save / Upsert Coupon
      if (action === "SAVE_COUPON") {
        const { coupon } = body;
        if (!coupon || !coupon.code || !coupon.title) {
          return NextResponse.json({ error: "Coupon code and title are required." }, { status: 400 });
        }

        if (Array.isArray(coupon.outletIds)) {
          for (const oid of coupon.outletIds) {
            await assertOutletOwnedByTenant(String(oid), tenantId, { tx });
          }
        }

        const cleanCode = coupon.code.trim().toUpperCase();
        const existingIndex = current.coupons.findIndex(
          (c) => c.id === coupon.id || c.code.toUpperCase() === cleanCode
        );

        const couponRecord: Coupon = {
          id: coupon.id || `coupon-${Date.now()}`,
          code: cleanCode,
          title: coupon.title.trim(),
          discountType: coupon.discountType === "PERCENT" ? "PERCENT" : "FLAT",
          discountValue: Number(coupon.discountValue || 0),
          minOrderValuePaise: Number(coupon.minOrderValuePaise || 0),
          maxDiscountPaise: Number(coupon.maxDiscountPaise || 0),
          validFrom: coupon.validFrom || new Date().toISOString(),
          validUntil: coupon.validUntil || new Date(Date.now() + 90 * 86400000).toISOString(),
          usageLimitTotal: Number(coupon.usageLimitTotal || 0),
          usageLimitPerCustomer: Number(coupon.usageLimitPerCustomer || 1),
          usedCount: existingIndex >= 0 ? current.coupons[existingIndex].usedCount : 0,
          usesCounted: existingIndex >= 0 ? current.coupons[existingIndex].usesCounted : undefined,
          applicableSegments: Array.isArray(coupon.applicableSegments) && coupon.applicableSegments.length ? coupon.applicableSegments : ["ALL"],
          outletIds: Array.isArray(coupon.outletIds) ? coupon.outletIds.map((oid: unknown) => String(oid)) : [],
          isActive: coupon.isActive ?? true,
          allowStackingWithLoyalty: Boolean(coupon.allowStackingWithLoyalty),
        };

        const newCoupons = [...current.coupons];
        if (existingIndex >= 0) {
          newCoupons[existingIndex] = couponRecord;
        } else {
          newCoupons.unshift(couponRecord);
        }

        const updated = await saveOffersConfig(tenantId, { coupons: newCoupons }, { tx });
        return NextResponse.json({ success: true, coupon: couponRecord, offers: updated });
      }

      // 3. Validate Coupon for POS / Billing
      if (action === "VALIDATE_COUPON") {
        const { code, orderSubtotalPaise, customerPhone, outletId, usesLoyaltyPoints } = body;
        if (!code) {
          return NextResponse.json({ error: "Coupon code required." }, { status: 400 });
        }
        if (outletId) {
          await assertOutletOwnedByTenant(String(outletId), tenantId, { tx });
          await requireOutletAccess(membership, String(outletId), tx);
        }

        const result = await validateCouponEligibility(
          tenantId,
          code,
          Number(orderSubtotalPaise || 0),
          customerPhone,
          outletId ? String(outletId) : undefined,
          { tx, timeZone: membership.tenant.timeZone, usesLoyaltyPoints: Boolean(usesLoyaltyPoints) }
        );

        return NextResponse.json(result);
      }

      // 4. Toggle Active Status
      if (action === "TOGGLE_COUPON") {
        const { couponId } = body;
        const newCoupons = current.coupons.map((c) =>
          c.id === couponId ? { ...c, isActive: !c.isActive } : c
        );
        const updated = await saveOffersConfig(tenantId, { coupons: newCoupons }, { tx });
        return NextResponse.json({ success: true, offers: updated });
      }

      // 5. Delete Coupon
      if (action === "DELETE_COUPON") {
        const { couponId } = body;
        const newCoupons = current.coupons.filter((c) => c.id !== couponId);
        const updated = await saveOffersConfig(tenantId, { coupons: newCoupons }, { tx });
        return NextResponse.json({ success: true, offers: updated });
      }

      return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
