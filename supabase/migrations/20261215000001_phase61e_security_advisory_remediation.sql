-- =============================================================================
-- RestroNex Phase 61E — Supabase Security & Performance Advisory Remediation
-- =============================================================================
-- Addresses all 69 Supabase advisor findings without weakening RLS or breaking
-- legitimate application/storage flows:
--   1. Revoke EXECUTE from PUBLIC, anon, authenticated across all 38 public RLS
--      and context helper functions (including all 29 SECURITY DEFINER helpers),
--      while preserving postgres, restronex_app (inherited by restronex_app_login),
--      and service_role; update postgres default privileges in schema public.
--   2. Scope storage.objects write/private policies ("Tenant Isolated Asset
--      Uploads" & "Tenant Isolated Document Access") cleanly to restronex_app so
--      public asset SELECT queries as anon/authenticated never fail evaluating
--      public.is_tenant_member(text).
--   3. Wrap bare current_setting(...) calls in InitPlan scalar subqueries across
--      all 9 flagged RLS policies (QrOrderingSession, StaffInvitation,
--      PendingRegistration, PlatformCoupon, PlatformCouponRedemption).
--   4. Split PlatformCoupon FOR ALL policy into command-specific INSERT/DELETE
--      policies so every (role, action) has a single permissive policy.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Lock Down Helper Function Execution (58 SECURITY DEFINER advisories +
--    9 SECURITY INVOKER helpers) & Harden Future Default Privileges
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_sig text;
  v_has_anon boolean := EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon');
  v_has_auth boolean := EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated');
  v_has_service boolean := EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role');
  v_sigs text[] := ARRAY[
    'public.clerk_user_id()',
    'public.current_tenant_context_id()',
    'public.current_outlet_context_id()',
    'public.current_access_mode()',
    'public.current_app_user_id()',
    'public.current_user_email()',
    'public.is_platform_admin()',
    'public.is_webhook_system(text)',
    'public.is_webhook_lookup()',
    'public.is_cron_system(text)',
    'public.is_cron_scheduler()',
    'public.is_tenant_member(text)',
    'public.is_tenant_admin(text)',
    'public.is_tenant_owner(text)',
    'public.has_outlet_access(text)',
    'public.is_qr_authorized(text, text, text)',
    'public.is_public_invoice_token_match(text, boolean, timestamp(3))',
    'public.is_public_invoice_order(text)',
    'public.is_tenant_discoverable(text)',
    'public.is_outlet_discoverable(text, text)',
    'public.can_access_order(text, boolean)',
    'public.can_access_customer(text)',
    'public.can_access_menu_item(text, boolean)',
    'public.can_access_addon_group(text, boolean)',
    'public.can_access_recipe(text, boolean)',
    'public.can_access_purchase_order(text)',
    'public.can_access_bulk_sale(text)',
    'public.can_access_stock_transfer(text)',
    'public.can_access_membership(text, boolean)',
    'public.can_access_subscription(text)',
    'public.can_read_user(text)',
    'public.is_active_tenant(text)',
    'public.can_link_outlet_member(text, text)',
    'public.is_public_invoice_scope(text, text)',
    'public.get_public_qr_gateway_summary(text)',
    'public.is_invitation_tenant(text)',
    'public.is_invitation_outlet(text, text)',
    'public.can_access_self_membership_in_invite(text)'
  ];
BEGIN
  FOREACH v_sig IN ARRAY v_sigs LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || v_sig || ' FROM PUBLIC';
    IF v_has_anon THEN
      EXECUTE 'REVOKE ALL ON FUNCTION ' || v_sig || ' FROM anon';
    END IF;
    IF v_has_auth THEN
      EXECUTE 'REVOKE ALL ON FUNCTION ' || v_sig || ' FROM authenticated';
    END IF;
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || v_sig || ' TO restronex_app';
    IF v_has_service THEN
      EXECUTE 'GRANT EXECUTE ON FUNCTION ' || v_sig || ' TO service_role';
    END IF;
  END LOOP;

  -- Prevent Supabase bootstrap default grants from exposing future public schema objects
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC';
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC';
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC';
  IF v_has_anon THEN
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon';
  END IF;
  IF v_has_auth THEN
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM authenticated';
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 2. Scope storage.objects Write/Private Policies to restronex_app
-- -----------------------------------------------------------------------------
-- Keeps "Public Read Access for Restaurant Assets" TO public without calling
-- public.is_tenant_member(), avoiding 42501 permission errors for anon/auth
-- after revoking EXECUTE on public.is_tenant_member(text). Server uploads &
-- private document downloads continue via service_role (BYPASSRLS).
DO $$
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Public Read Access for Restaurant Assets" ON storage.objects;
    CREATE POLICY "Public Read Access for Restaurant Assets" ON storage.objects
      FOR SELECT TO public
      USING (bucket_id = 'restaurant-assets');

    DROP POLICY IF EXISTS "Tenant Isolated Asset Uploads" ON storage.objects;
    CREATE POLICY "Tenant Isolated Asset Uploads" ON storage.objects
      FOR INSERT TO restronex_app
      WITH CHECK (
        bucket_id = 'restaurant-assets'
        AND public.is_tenant_member((storage.foldername(name))[1])
      );

    DROP POLICY IF EXISTS "Tenant Isolated Document Access" ON storage.objects;
    CREATE POLICY "Tenant Isolated Document Access" ON storage.objects
      FOR ALL TO restronex_app
      USING (
        bucket_id = 'restaurant-documents'
        AND public.is_tenant_member((storage.foldername(name))[1])
      )
      WITH CHECK (
        bucket_id = 'restaurant-documents'
        AND public.is_tenant_member((storage.foldername(name))[1])
      );
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 3. Fix all 9 auth_rls_initplan Findings (InitPlan-wrapped GUC Evaluation)
-- -----------------------------------------------------------------------------

-- 3a. QrOrderingSession: qr_session_select
DROP POLICY IF EXISTS "qr_session_select" ON public."QrOrderingSession";
CREATE POLICY "qr_session_select" ON public."QrOrderingSession"
  FOR SELECT TO restronex_app
  USING (
    (public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId"))
    OR public.is_qr_authorized("tenantId", "outletId", "tableId")
    OR (
      NULLIF((SELECT pg_catalog.current_setting('app.current_qr_session_token', true)), '') IS NOT NULL
      AND "sessionToken" = NULLIF((SELECT pg_catalog.current_setting('app.current_qr_session_token', true)), '')
    )
    OR public.is_platform_admin()
  );

-- 3b. StaffInvitation: staff_inv_select
DROP POLICY IF EXISTS "staff_inv_select" ON public."StaffInvitation";
CREATE POLICY "staff_inv_select" ON public."StaffInvitation"
  FOR SELECT TO restronex_app
  USING (
    public.is_tenant_admin("tenantId")
    OR (
      public.current_app_user_id() IS NOT NULL
      AND pg_catalog.lower("email") = public.current_user_email()
    )
    OR (
      public.current_access_mode() = 'invitation_flow'
      AND NULLIF((SELECT pg_catalog.current_setting('app.current_invite_token_hash', true)), '') IS NOT NULL
      AND "tokenHash" = NULLIF((SELECT pg_catalog.current_setting('app.current_invite_token_hash', true)), '')
    )
    OR public.is_platform_admin()
  );

-- 3c. PendingRegistration: pending_reg_select & pending_reg_update
DROP POLICY IF EXISTS "pending_reg_select" ON public."PendingRegistration";
CREATE POLICY "pending_reg_select" ON public."PendingRegistration"
  FOR SELECT TO restronex_app
  USING (
    public.is_platform_admin()
    OR (
      public.current_app_user_id() IS NOT NULL
      AND (
        "clerkUserId" = public.clerk_user_id()
        OR pg_catalog.lower("email") = public.current_user_email()
      )
    )
    OR (
      public.current_access_mode() = 'signup_flow'
      AND NULLIF((SELECT pg_catalog.current_setting('app.current_registration_id', true)), '') IS NOT NULL
      AND "id" = NULLIF((SELECT pg_catalog.current_setting('app.current_registration_id', true)), '')
    )
  );

DROP POLICY IF EXISTS "pending_reg_update" ON public."PendingRegistration";
CREATE POLICY "pending_reg_update" ON public."PendingRegistration"
  FOR UPDATE TO restronex_app
  USING (
    public.is_platform_admin()
    OR (
      public.current_access_mode() = 'signup_flow'
      AND (
        "id" = NULLIF((SELECT pg_catalog.current_setting('app.current_registration_id', true)), '')
        OR (public.current_app_user_id() IS NOT NULL AND pg_catalog.lower("email") = public.current_user_email())
      )
    )
  )
  WITH CHECK (
    public.is_platform_admin()
    OR (
      public.current_access_mode() = 'signup_flow'
      AND (
        "id" = NULLIF((SELECT pg_catalog.current_setting('app.current_registration_id', true)), '')
        OR (public.current_app_user_id() IS NOT NULL AND pg_catalog.lower("email") = public.current_user_email())
      )
    )
  );

-- -----------------------------------------------------------------------------
-- 4. Fix PlatformCoupon (auth_rls_initplan + 2 multiple_permissive_policies)
--    and PlatformCouponRedemption (3 auth_rls_initplan)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "platform_coupon_admin_all" ON public."PlatformCoupon";
DROP POLICY IF EXISTS "platform_coupon_admin_insert" ON public."PlatformCoupon";
DROP POLICY IF EXISTS "platform_coupon_admin_delete" ON public."PlatformCoupon";

CREATE POLICY "platform_coupon_admin_insert" ON public."PlatformCoupon"
  FOR INSERT TO restronex_app
  WITH CHECK (COALESCE((SELECT pg_catalog.current_setting('app.access_mode', true)), '') = 'platform_admin');

CREATE POLICY "platform_coupon_admin_delete" ON public."PlatformCoupon"
  FOR DELETE TO restronex_app
  USING (COALESCE((SELECT pg_catalog.current_setting('app.access_mode', true)), '') = 'platform_admin');

DROP POLICY IF EXISTS "platform_coupon_checkout_update" ON public."PlatformCoupon";
CREATE POLICY "platform_coupon_checkout_update" ON public."PlatformCoupon"
  FOR UPDATE TO restronex_app
  USING (
    COALESCE((SELECT pg_catalog.current_setting('app.access_mode', true)), '') = 'platform_admin'
    OR COALESCE((SELECT pg_catalog.current_setting('app.current_tenant_id', true)), '') <> ''
  )
  WITH CHECK (
    COALESCE((SELECT pg_catalog.current_setting('app.access_mode', true)), '') = 'platform_admin'
    OR COALESCE((SELECT pg_catalog.current_setting('app.current_tenant_id', true)), '') <> ''
  );

DROP POLICY IF EXISTS "platform_coupon_redemption_select" ON public."PlatformCouponRedemption";
CREATE POLICY "platform_coupon_redemption_select" ON public."PlatformCouponRedemption"
  FOR SELECT TO restronex_app
  USING (
    COALESCE((SELECT pg_catalog.current_setting('app.access_mode', true)), '') = 'platform_admin'
    OR (
      COALESCE((SELECT pg_catalog.current_setting('app.current_tenant_id', true)), '') <> ''
      AND "tenantId" = (SELECT pg_catalog.current_setting('app.current_tenant_id', true))
    )
  );

DROP POLICY IF EXISTS "platform_coupon_redemption_insert" ON public."PlatformCouponRedemption";
CREATE POLICY "platform_coupon_redemption_insert" ON public."PlatformCouponRedemption"
  FOR INSERT TO restronex_app
  WITH CHECK (
    COALESCE((SELECT pg_catalog.current_setting('app.access_mode', true)), '') = 'platform_admin'
    OR (
      COALESCE((SELECT pg_catalog.current_setting('app.current_tenant_id', true)), '') <> ''
      AND "tenantId" = (SELECT pg_catalog.current_setting('app.current_tenant_id', true))
    )
  );

DROP POLICY IF EXISTS "platform_coupon_redemption_admin_modify" ON public."PlatformCouponRedemption";
CREATE POLICY "platform_coupon_redemption_admin_modify" ON public."PlatformCouponRedemption"
  FOR DELETE TO restronex_app
  USING (COALESCE((SELECT pg_catalog.current_setting('app.access_mode', true)), '') = 'platform_admin');

COMMIT;
