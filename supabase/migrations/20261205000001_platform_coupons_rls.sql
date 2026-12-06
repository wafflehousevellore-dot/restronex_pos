-- Platform Coupons & Redemptions Migration + RLS
-- Note: Do NOT run against live Supabase without explicit operator approval.

CREATE TABLE IF NOT EXISTS "PlatformCoupon" (
  "id"               TEXT NOT NULL,
  "code"             TEXT NOT NULL,
  "description"      TEXT,
  "discountType"     TEXT NOT NULL,
  "discountValue"    INTEGER NOT NULL,
  "maxDiscountPaise" INTEGER,
  "minSubtotalPaise" INTEGER NOT NULL DEFAULT 0,
  "allowedPlans"     TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "allowedCycles"    TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "maxRedemptions"   INTEGER,
  "perTenantLimit"   INTEGER NOT NULL DEFAULT 1,
  "redeemedCount"    INTEGER NOT NULL DEFAULT 0,
  "startsAt"         TIMESTAMP(3),
  "expiresAt"        TIMESTAMP(3),
  "isActive"         BOOLEAN NOT NULL DEFAULT true,
  "createdBy"        TEXT,
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "PlatformCoupon_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PlatformCoupon_code_key" ON "PlatformCoupon"("code");
CREATE INDEX IF NOT EXISTS "PlatformCoupon_isActive_expiresAt_idx" ON "PlatformCoupon"("isActive", "expiresAt");

CREATE TABLE IF NOT EXISTS "PlatformCouponRedemption" (
  "id"              TEXT NOT NULL,
  "couponId"        TEXT NOT NULL,
  "tenantId"        TEXT NOT NULL,
  "razorpayOrderId" TEXT NOT NULL,
  "discountPaise"   INTEGER NOT NULL,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "PlatformCouponRedemption_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformCouponRedemption_couponId_fkey"
    FOREIGN KEY ("couponId") REFERENCES "PlatformCoupon"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "PlatformCouponRedemption_couponId_razorpayOrderId_key"
  ON "PlatformCouponRedemption"("couponId", "razorpayOrderId");
CREATE INDEX IF NOT EXISTS "PlatformCouponRedemption_couponId_tenantId_idx"
  ON "PlatformCouponRedemption"("couponId", "tenantId");
CREATE INDEX IF NOT EXISTS "PlatformCouponRedemption_tenantId_idx"
  ON "PlatformCouponRedemption"("tenantId");

-- Grants for restricted runtime role
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "PlatformCoupon" TO restronex_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "PlatformCouponRedemption" TO restronex_app;

-- Enable and force RLS
ALTER TABLE "PlatformCoupon" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PlatformCoupon" FORCE ROW LEVEL SECURITY;

ALTER TABLE "PlatformCouponRedemption" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PlatformCouponRedemption" FORCE ROW LEVEL SECURITY;

-- Policies for PlatformCoupon:
-- 1. Platform admins can manage all coupons
DROP POLICY IF EXISTS "platform_coupon_admin_all" ON "PlatformCoupon";
CREATE POLICY "platform_coupon_admin_all" ON "PlatformCoupon"
  FOR ALL TO restronex_app
  USING (COALESCE(current_setting('app.access_mode', true), '') = 'platform_admin')
  WITH CHECK (COALESCE(current_setting('app.access_mode', true), '') = 'platform_admin');

-- 2. Checkout / authenticated callers can read active coupons for validation,
--    and update redeemedCount during server-side checkout redemption
DROP POLICY IF EXISTS "platform_coupon_checkout_select" ON "PlatformCoupon";
CREATE POLICY "platform_coupon_checkout_select" ON "PlatformCoupon"
  FOR SELECT TO restronex_app
  USING (true);

DROP POLICY IF EXISTS "platform_coupon_checkout_update" ON "PlatformCoupon";
CREATE POLICY "platform_coupon_checkout_update" ON "PlatformCoupon"
  FOR UPDATE TO restronex_app
  USING (
    COALESCE(current_setting('app.access_mode', true), '') = 'platform_admin'
    OR COALESCE(current_setting('app.current_tenant_id', true), '') <> ''
  )
  WITH CHECK (
    COALESCE(current_setting('app.access_mode', true), '') = 'platform_admin'
    OR COALESCE(current_setting('app.current_tenant_id', true), '') <> ''
  );

-- Policies for PlatformCouponRedemption:
-- Platform admins see all; tenants only see/insert their own redemptions
DROP POLICY IF EXISTS "platform_coupon_redemption_select" ON "PlatformCouponRedemption";
CREATE POLICY "platform_coupon_redemption_select" ON "PlatformCouponRedemption"
  FOR SELECT TO restronex_app
  USING (
    COALESCE(current_setting('app.access_mode', true), '') = 'platform_admin'
    OR (
      COALESCE(current_setting('app.current_tenant_id', true), '') <> ''
      AND "tenantId" = current_setting('app.current_tenant_id', true)
    )
  );

DROP POLICY IF EXISTS "platform_coupon_redemption_insert" ON "PlatformCouponRedemption";
CREATE POLICY "platform_coupon_redemption_insert" ON "PlatformCouponRedemption"
  FOR INSERT TO restronex_app
  WITH CHECK (
    COALESCE(current_setting('app.access_mode', true), '') = 'platform_admin'
    OR (
      COALESCE(current_setting('app.current_tenant_id', true), '') <> ''
      AND "tenantId" = current_setting('app.current_tenant_id', true)
    )
  );

DROP POLICY IF EXISTS "platform_coupon_redemption_admin_modify" ON "PlatformCouponRedemption";
CREATE POLICY "platform_coupon_redemption_admin_modify" ON "PlatformCouponRedemption"
  FOR DELETE TO restronex_app
  USING (COALESCE(current_setting('app.access_mode', true), '') = 'platform_admin');
