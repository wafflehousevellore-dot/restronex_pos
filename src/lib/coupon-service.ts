import type { Prisma } from "@/generated/prisma/client";
import { resolveCouponDiscount } from "@/lib/checkout";

export interface DbCouponResolution {
  valid: boolean;
  code: string | null;
  discountPaise: number;
  label?: string;
  description?: string | null;
  couponId?: string;
  source: "db" | "static" | "none";
  error?: string;
}

export function normalizeCouponCode(code?: string | null): string {
  return (code || "").trim().toUpperCase();
}

export async function resolveDbCouponDiscount(
  tx: Prisma.TransactionClient,
  params: {
    code?: string | null;
    subtotalPaise: number;
    planSlug?: string;
    billingCycle?: string;
    tenantId?: string | null;
  }
): Promise<DbCouponResolution> {
  const normalized = normalizeCouponCode(params.code);
  if (!normalized) {
    return {
      valid: false,
      code: null,
      discountPaise: 0,
      source: "none",
    };
  }

  const coupon = await tx.platformCoupon.findUnique({
    where: { code: normalized },
  });

  if (coupon) {
    const now = new Date();

    if (!coupon.isActive) {
      return {
        valid: false,
        code: coupon.code,
        discountPaise: 0,
        source: "db",
        error: "This promo code is currently inactive",
      };
    }

    if (coupon.startsAt && now < coupon.startsAt) {
      return {
        valid: false,
        code: coupon.code,
        discountPaise: 0,
        source: "db",
        error: "This promo code is not active yet",
      };
    }

    if (coupon.expiresAt && now > coupon.expiresAt) {
      return {
        valid: false,
        code: coupon.code,
        discountPaise: 0,
        source: "db",
        error: "This promo code has expired",
      };
    }

    if (
      coupon.maxRedemptions !== null &&
      coupon.maxRedemptions !== undefined &&
      coupon.redeemedCount >= coupon.maxRedemptions
    ) {
      return {
        valid: false,
        code: coupon.code,
        discountPaise: 0,
        source: "db",
        error: "This promo code has reached its maximum redemption limit",
      };
    }

    if (params.subtotalPaise < coupon.minSubtotalPaise) {
      const minRupees = (coupon.minSubtotalPaise / 100).toFixed(0);
      return {
        valid: false,
        code: coupon.code,
        discountPaise: 0,
        source: "db",
        error: `Minimum order subtotal of ₹${minRupees} required for this code`,
      };
    }

    if (
      params.planSlug &&
      coupon.allowedPlans.length > 0 &&
      !coupon.allowedPlans.includes(params.planSlug)
    ) {
      return {
        valid: false,
        code: coupon.code,
        discountPaise: 0,
        source: "db",
        error: `This promo code is not valid for the ${params.planSlug} plan`,
      };
    }

    if (
      params.billingCycle &&
      coupon.allowedCycles.length > 0 &&
      !coupon.allowedCycles.map((c) => c.toLowerCase()).includes(params.billingCycle.toLowerCase())
    ) {
      return {
        valid: false,
        code: coupon.code,
        discountPaise: 0,
        source: "db",
        error: `This promo code is only valid for ${coupon.allowedCycles.join("/")} billing`,
      };
    }

    if (params.tenantId && coupon.perTenantLimit > 0) {
      const tenantRedemptions = await tx.platformCouponRedemption.count({
        where: {
          couponId: coupon.id,
          tenantId: params.tenantId,
        },
      });
      if (tenantRedemptions >= coupon.perTenantLimit) {
        return {
          valid: false,
          code: coupon.code,
          discountPaise: 0,
          source: "db",
          error: "Your restaurant has already used this promo code",
        };
      }
    }

    let discountPaise = 0;
    let label = "";

    if (coupon.discountType === "PERCENT") {
      discountPaise = Math.floor((params.subtotalPaise * coupon.discountValue) / 100);
      if (coupon.maxDiscountPaise !== null && coupon.maxDiscountPaise !== undefined) {
        discountPaise = Math.min(discountPaise, coupon.maxDiscountPaise);
      }
      label = `${coupon.discountValue}% off`;
    } else if (coupon.discountType === "FLAT_PAISE") {
      discountPaise = coupon.discountValue;
      label = `₹${Math.round(coupon.discountValue / 100)} off`;
    }

    discountPaise = Math.max(0, Math.min(discountPaise, params.subtotalPaise));

    return {
      valid: true,
      code: coupon.code,
      discountPaise,
      label: coupon.description || label,
      description: coupon.description,
      couponId: coupon.id,
      source: "db",
    };
  }

  // Fallback to legacy static promo codes (WELCOME10, SAVE10, FLAT50, CHEF20, FESTIVE20)
  const fallback = resolveCouponDiscount(normalized, params.subtotalPaise);
  if (fallback.discountPaise > 0) {
    return {
      valid: true,
      code: normalized,
      discountPaise: fallback.discountPaise,
      label: fallback.label,
      source: "static",
    };
  }

  return {
    valid: false,
    code: normalized,
    discountPaise: 0,
    source: "none",
    error: "Invalid or expired promo code",
  };
}

export async function recordCouponRedemption(
  tx: Prisma.TransactionClient,
  params: {
    couponCode?: string | null;
    tenantId: string;
    razorpayOrderId: string;
    discountPaise: number;
  }
): Promise<{ recorded: boolean; alreadyRecorded?: boolean }> {
  const normalized = normalizeCouponCode(params.couponCode);
  if (!normalized || params.discountPaise <= 0 || !params.tenantId || !params.razorpayOrderId) {
    return { recorded: false };
  }

  const coupon = await tx.platformCoupon.findUnique({
    where: { code: normalized },
  });

  if (!coupon) {
    return { recorded: false };
  }

  const existing = await tx.platformCouponRedemption.findUnique({
    where: {
      couponId_razorpayOrderId: {
        couponId: coupon.id,
        razorpayOrderId: params.razorpayOrderId,
      },
    },
  });

  if (existing) {
    return { recorded: false, alreadyRecorded: true };
  }

  await tx.platformCouponRedemption.create({
    data: {
      couponId: coupon.id,
      tenantId: params.tenantId,
      razorpayOrderId: params.razorpayOrderId,
      discountPaise: params.discountPaise,
    },
  });

  await tx.platformCoupon.update({
    where: { id: coupon.id },
    data: {
      redeemedCount: { increment: 1 },
    },
  });

  return { recorded: true };
}
