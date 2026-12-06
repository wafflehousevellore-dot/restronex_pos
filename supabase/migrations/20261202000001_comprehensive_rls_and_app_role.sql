-- =============================================================================
-- RestroNex Phase 2B: Production-Grade PostgreSQL RLS, Least-Privilege Role,
-- Hardened Helper Functions, and Full 77-Table Policy Coverage
-- =============================================================================
-- Target Role : restronex_app (NOBYPASSRLS, NOSUPERUSER, NOCREATEDB, NOCREATEROLE)
-- Safety Rules:
--   1. Idempotent DDL (DROP POLICY IF EXISTS / CREATE OR REPLACE / IF NOT EXISTS).
--   2. Transaction-local GUCs only (app.* set via set_config(..., true)).
--   3. All SECURITY DEFINER helpers pin SET search_path = pg_catalog and schema-qualify
--      every table/function reference to prevent search_path shadowing and recursion.
--   4. Explicit SELECT, INSERT, UPDATE, DELETE policies on ALL 77 public tables.
--   5. Fails closed when identity, tenant context, active membership, or active tenant/outlet is missing.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Least-Privilege Application Roles (Non-Destructive Role Provisioning)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'restronex_app') THEN
    CREATE ROLE restronex_app
      NOLOGIN
      NOBYPASSRLS
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOREPLICATION;
  END IF;
END
$$;

-- Tighten default schema/table/function privileges from PUBLIC
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

-- Lock out unauthenticated Supabase PostgREST roles from direct table access;
-- all client/public/webhook traffic goes through authenticated Next.js API routes.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO restronex_app;

-- Default least-privilege operational grants to restronex_app (refined per table below)
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO restronex_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO restronex_app;

-- Enforce append-only / restricted grants on immutable audit & system-catalog tables
REVOKE UPDATE, DELETE ON public."AuditLog" FROM restronex_app;
REVOKE UPDATE, DELETE ON public."ServiceActivationEvent" FROM restronex_app;
REVOKE UPDATE, DELETE ON public."LoyaltyTxn" FROM restronex_app;
REVOKE UPDATE, DELETE ON public."StockMovement" FROM restronex_app;

-- -----------------------------------------------------------------------------
-- 2. Essential Indexes Supporting RLS Subqueries & Foreign Keys
-- -----------------------------------------------------------------------------
-- Extracted to 20261202000002_rls_supporting_indexes_concurrently.sql so all 48
-- indexes can be created with `CREATE INDEX CONCURRENTLY IF NOT EXISTS`
-- outside a transaction block without acquiring write-blocking SHARE locks.

-- -----------------------------------------------------------------------------
-- 3. Hardened Context & Authorization Helper Functions
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.clerk_user_id()
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog
AS $$
DECLARE
  v_local_clerk_id text;
  v_jwt_raw text;
  v_sub text;
BEGIN
  v_local_clerk_id := NULLIF(pg_catalog.current_setting('app.current_clerk_user_id', true), '');
  IF v_local_clerk_id IS NOT NULL THEN
    RETURN v_local_clerk_id;
  END IF;

  v_jwt_raw := NULLIF(pg_catalog.current_setting('request.jwt.claims', true), '');
  IF v_jwt_raw IS NOT NULL THEN
    BEGIN
      v_sub := NULLIF((v_jwt_raw::pg_catalog.jsonb)->>'sub', '');
      IF v_sub IS NOT NULL THEN
        RETURN v_sub;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '');
END;
$$;

CREATE OR REPLACE FUNCTION public.current_tenant_context_id()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(pg_catalog.current_setting('app.current_tenant_id', true), '');
$$;

CREATE OR REPLACE FUNCTION public.current_outlet_context_id()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(pg_catalog.current_setting('app.current_outlet_id', true), '');
$$;

CREATE OR REPLACE FUNCTION public.current_access_mode()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT COALESCE(NULLIF(pg_catalog.current_setting('app.access_mode', true), ''), 'tenant_member');
$$;

CREATE OR REPLACE FUNCTION public.current_app_user_id()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_local_uid text;
  v_clerk_id text;
  v_resolved text;
BEGIN
  v_local_uid := NULLIF(pg_catalog.current_setting('app.current_user_id', true), '');
  v_clerk_id := public.clerk_user_id();

  IF v_local_uid IS NOT NULL THEN
    SELECT u."id" INTO v_resolved
    FROM public."User" u
    WHERE u."id" = v_local_uid
      AND (v_clerk_id IS NULL OR u."clerkId" = v_clerk_id)
    LIMIT 1;
    RETURN v_resolved;
  END IF;

  IF v_clerk_id IS NOT NULL THEN
    SELECT u."id" INTO v_resolved
    FROM public."User" u
    WHERE u."clerkId" = v_clerk_id
    LIMIT 1;
    RETURN v_resolved;
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.current_user_email()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_uid text;
  v_email text;
BEGIN
  v_uid := public.current_app_user_id();
  IF v_uid IS NOT NULL THEN
    SELECT pg_catalog.lower(u."email") INTO v_email
    FROM public."User" u
    WHERE u."id" = v_uid
    LIMIT 1;
    IF v_email IS NOT NULL THEN
      RETURN v_email;
    END IF;
  END IF;
  RETURN NULLIF(pg_catalog.lower(pg_catalog.current_setting('app.current_user_email', true)), '');
END;
$$;

-- Explicit opt-in required: app.access_mode = 'platform_admin' AND DB User.isPlatformAdmin + role='PLATFORM_OWNER'
CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT public.current_access_mode() = 'platform_admin'
    AND EXISTS (
      SELECT 1
      FROM public."User" u
      WHERE u."id" = public.current_app_user_id()
        AND u."isPlatformAdmin" = true
        AND u."role" = 'PLATFORM_OWNER'
    );
$$;

CREATE OR REPLACE FUNCTION public.is_webhook_system(p_tenant_id text DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT public.current_access_mode() = 'webhook_system'
    AND (
      p_tenant_id IS NULL
      OR (
        public.current_tenant_context_id() IS NOT NULL
        AND public.current_tenant_context_id() = p_tenant_id
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.is_webhook_lookup()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT public.current_access_mode() = 'webhook_lookup';
$$;

CREATE OR REPLACE FUNCTION public.is_cron_system(p_tenant_id text DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT public.current_access_mode() = 'cron_system'
    AND public.current_tenant_context_id() IS NOT NULL
    AND (p_tenant_id IS NULL OR public.current_tenant_context_id() = p_tenant_id);
$$;

CREATE OR REPLACE FUNCTION public.is_cron_scheduler()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT public.current_access_mode() = 'cron_scheduler';
$$;

-- Hardened tenant membership check: enforces non-null identity, matching app.current_tenant_id,
-- ACTIVE Membership, and ACTIVE Tenant. Fails closed if any part is absent or mismatched.
CREATE OR REPLACE FUNCTION public.is_tenant_member(p_tenant_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT p_tenant_id IS NOT NULL
    AND public.current_app_user_id() IS NOT NULL
    AND public.current_tenant_context_id() IS NOT NULL
    AND public.current_tenant_context_id() = p_tenant_id
    AND EXISTS (
      SELECT 1
      FROM public."Membership" m
      JOIN public."Tenant" t ON t."id" = m."tenantId"
      WHERE m."tenantId" = p_tenant_id
        AND m."userId" = public.current_app_user_id()
        AND m."status" = 'ACTIVE'
        AND t."status" = 'ACTIVE'
    );
$$;

CREATE OR REPLACE FUNCTION public.is_tenant_admin(p_tenant_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT p_tenant_id IS NOT NULL
    AND public.current_app_user_id() IS NOT NULL
    AND public.current_tenant_context_id() IS NOT NULL
    AND public.current_tenant_context_id() = p_tenant_id
    AND EXISTS (
      SELECT 1
      FROM public."Membership" m
      JOIN public."Tenant" t ON t."id" = m."tenantId"
      WHERE m."tenantId" = p_tenant_id
        AND m."userId" = public.current_app_user_id()
        AND m."status" = 'ACTIVE'
        AND t."status" = 'ACTIVE'
        AND m."role" IN ('OWNER', 'MANAGER', 'HEAD_OFFICE', 'ORG_ADMIN', 'OUTLET_MANAGER')
    );
$$;

CREATE OR REPLACE FUNCTION public.is_tenant_owner(p_tenant_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT p_tenant_id IS NOT NULL
    AND public.current_app_user_id() IS NOT NULL
    AND public.current_tenant_context_id() IS NOT NULL
    AND public.current_tenant_context_id() = p_tenant_id
    AND EXISTS (
      SELECT 1
      FROM public."Membership" m
      JOIN public."Tenant" t ON t."id" = m."tenantId"
      WHERE m."tenantId" = p_tenant_id
        AND m."userId" = public.current_app_user_id()
        AND m."status" = 'ACTIVE'
        AND t."status" = 'ACTIVE'
        AND m."role" = 'OWNER'
    );
$$;

-- Hardened outlet access check matching src/lib/server-auth.ts semantics:
-- 1. Rejects missing user identity or missing app.current_tenant_id.
-- 2. Enforces app.current_outlet_id if set.
-- 3. Verifies Outlet belongs to authorized ACTIVE tenant and Outlet.status = 'ACTIVE'.
-- 4. Checks ACTIVE Membership + OutletMember (or tenant-wide access strictly for OWNER
--    or unassigned MANAGER/HEAD_OFFICE without OutletMember rows).
CREATE OR REPLACE FUNCTION public.has_outlet_access(p_outlet_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT p_outlet_id IS NOT NULL
    AND public.current_app_user_id() IS NOT NULL
    AND public.current_tenant_context_id() IS NOT NULL
    AND (
      public.current_outlet_context_id() IS NULL
      OR public.current_outlet_context_id() = p_outlet_id
    )
    AND EXISTS (
      SELECT 1
      FROM public."Outlet" o
      JOIN public."Tenant" t ON t."id" = o."tenantId"
      JOIN public."Membership" m ON m."tenantId" = o."tenantId"
      WHERE o."id" = p_outlet_id
        AND o."tenantId" = public.current_tenant_context_id()
        AND o."status" = 'ACTIVE'
        AND t."status" = 'ACTIVE'
        AND m."userId" = public.current_app_user_id()
        AND m."status" = 'ACTIVE'
        AND (
          m."role" = 'OWNER'
          OR (
            m."role" IN ('MANAGER', 'HEAD_OFFICE')
            AND m."outletId" IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM public."OutletMember" om0 WHERE om0."membershipId" = m."id"
            )
          )
          OR m."outletId" = o."id"
          OR EXISTS (
            SELECT 1
            FROM public."OutletMember" om
            WHERE om."membershipId" = m."id"
              AND om."outletId" = o."id"
              AND om."status" = 'ACTIVE'
          )
        )
    );
$$;

-- Public QR authorization helper: verifies unguessable table qrToken matches
-- an ACTIVE, QR-enabled Table + ACTIVE Outlet + ACTIVE Tenant.
CREATE OR REPLACE FUNCTION public.is_qr_authorized(
  p_tenant_id text,
  p_outlet_id text DEFAULT NULL,
  p_table_id text DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT public.current_access_mode() = 'public_qr'
    AND NULLIF(pg_catalog.current_setting('app.current_qr_token', true), '') IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public."Table" tbl
      JOIN public."Outlet" o ON o."id" = tbl."outletId"
      JOIN public."Tenant" t ON t."id" = tbl."tenantId"
      WHERE tbl."qrToken" = NULLIF(pg_catalog.current_setting('app.current_qr_token', true), '')
        AND tbl."qrOrderingEnabled" = true
        AND tbl."tenantId" = p_tenant_id
        AND o."status" = 'ACTIVE'
        AND t."status" = 'ACTIVE'
        AND (
          public.current_tenant_context_id() IS NULL
          OR public.current_tenant_context_id() = tbl."tenantId"
        )
        AND (p_outlet_id IS NULL OR tbl."outletId" = p_outlet_id)
        AND (p_table_id IS NULL OR tbl."id" = p_table_id)
    );
$$;

CREATE OR REPLACE FUNCTION public.is_public_invoice_token_match(
  p_public_token text,
  p_revoked boolean,
  p_expires_at timestamp(3)
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT public.current_access_mode() = 'public_invoice'
    AND NULLIF(pg_catalog.current_setting('app.current_public_token', true), '') IS NOT NULL
    AND p_public_token IS NOT NULL
    AND p_public_token = NULLIF(pg_catalog.current_setting('app.current_public_token', true), '')
    AND p_revoked = false
    AND (p_expires_at IS NULL OR p_expires_at > NOW());
$$;

CREATE OR REPLACE FUNCTION public.is_public_invoice_order(p_order_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT public.current_access_mode() = 'public_invoice'
    AND NULLIF(pg_catalog.current_setting('app.current_public_token', true), '') IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public."InvoiceRecord" ir
      WHERE ir."orderId" = p_order_id
        AND ir."publicToken" = NULLIF(pg_catalog.current_setting('app.current_public_token', true), '')
        AND ir."tokenRevoked" = false
        AND (ir."tokenExpiresAt" IS NULL OR ir."tokenExpiresAt" > NOW())
    );
$$;

CREATE OR REPLACE FUNCTION public.is_tenant_discoverable(p_tenant_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT public.current_access_mode() = 'tenant_discovery'
    AND public.current_app_user_id() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public."Membership" m
      JOIN public."Tenant" t ON t."id" = m."tenantId"
      WHERE m."tenantId" = p_tenant_id
        AND m."userId" = public.current_app_user_id()
        AND m."status" = 'ACTIVE'
        AND t."status" = 'ACTIVE'
    );
$$;

CREATE OR REPLACE FUNCTION public.is_outlet_discoverable(p_outlet_id text, p_tenant_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT public.current_access_mode() = 'tenant_discovery'
    AND public.current_app_user_id() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public."Outlet" o
      JOIN public."Tenant" t ON t."id" = o."tenantId"
      JOIN public."Membership" m ON m."tenantId" = o."tenantId"
      WHERE o."id" = p_outlet_id
        AND o."tenantId" = p_tenant_id
        AND o."status" = 'ACTIVE'
        AND t."status" = 'ACTIVE'
        AND m."userId" = public.current_app_user_id()
        AND m."status" = 'ACTIVE'
        AND (
          m."role" = 'OWNER'
          OR (
            m."role" IN ('MANAGER', 'HEAD_OFFICE')
            AND m."outletId" IS NULL
            AND NOT EXISTS (SELECT 1 FROM public."OutletMember" om0 WHERE om0."membershipId" = m."id")
          )
          OR m."outletId" = o."id"
          OR EXISTS (
            SELECT 1 FROM public."OutletMember" om
            WHERE om."membershipId" = m."id" AND om."outletId" = o."id" AND om."status" = 'ACTIVE'
          )
        )
    );
$$;

-- Non-recursive parent/ownership predicate helpers
CREATE OR REPLACE FUNCTION public.can_access_order(p_order_id text, p_for_write boolean DEFAULT false)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."Order" o
    WHERE o."id" = p_order_id
      AND (
        (public.is_tenant_member(o."tenantId") AND public.has_outlet_access(o."outletId"))
        OR (o."tableId" IS NOT NULL AND public.is_qr_authorized(o."tenantId", o."outletId", o."tableId"))
        OR public.is_webhook_system(o."tenantId")
        OR public.is_cron_system(o."tenantId")
        OR (NOT p_for_write AND public.is_webhook_lookup())
        OR (NOT p_for_write AND public.is_public_invoice_order(o."id"))
        OR public.is_platform_admin()
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_customer(p_customer_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."Customer" c
    WHERE c."id" = p_customer_id
      AND (
        public.is_tenant_member(c."tenantId")
        OR public.is_webhook_system(c."tenantId")
        OR public.is_platform_admin()
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_menu_item(p_item_id text, p_for_write boolean DEFAULT false)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."MenuItem" mi
    WHERE mi."id" = p_item_id
      AND (
        (NOT p_for_write AND public.is_tenant_member(mi."tenantId"))
        OR (p_for_write AND public.is_tenant_admin(mi."tenantId"))
        OR (NOT p_for_write AND public.is_qr_authorized(mi."tenantId", NULL, NULL))
        OR (NOT p_for_write AND public.is_webhook_system(mi."tenantId"))
        OR public.is_platform_admin()
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_addon_group(p_group_id text, p_for_write boolean DEFAULT false)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."AddonGroup" ag
    WHERE ag."id" = p_group_id
      AND (
        (NOT p_for_write AND public.is_tenant_member(ag."tenantId"))
        OR (p_for_write AND public.is_tenant_admin(ag."tenantId"))
        OR (NOT p_for_write AND public.is_qr_authorized(ag."tenantId", NULL, NULL))
        OR public.is_platform_admin()
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_recipe(p_recipe_id text, p_for_write boolean DEFAULT false)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."Recipe" r
    JOIN public."MenuItem" mi ON mi."id" = r."menuItemId"
    WHERE r."id" = p_recipe_id
      AND (
        public.is_tenant_member(mi."tenantId")
        OR public.is_platform_admin()
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_purchase_order(p_po_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."PurchaseOrder" po
    WHERE po."id" = p_po_id
      AND (
        (public.is_tenant_member(po."tenantId") AND (po."outletId" IS NULL OR public.has_outlet_access(po."outletId")))
        OR public.is_platform_admin()
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_bulk_sale(p_bulk_sale_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."BulkSale" bs
    WHERE bs."id" = p_bulk_sale_id
      AND (
        (public.is_tenant_member(bs."tenantId") AND public.has_outlet_access(bs."outletId"))
        OR public.is_platform_admin()
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_stock_transfer(p_transfer_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."StockTransfer" st
    WHERE st."id" = p_transfer_id
      AND (
        (
          public.is_tenant_member(st."tenantId")
          AND (public.has_outlet_access(st."fromOutletId") OR public.has_outlet_access(st."toOutletId"))
        )
        OR public.is_platform_admin()
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_membership(p_membership_id text, p_for_write boolean DEFAULT false)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."Membership" m
    WHERE m."id" = p_membership_id
      AND (
        (NOT p_for_write AND m."userId" = public.current_app_user_id())
        OR (NOT p_for_write AND public.is_tenant_member(m."tenantId"))
        OR (p_for_write AND public.is_tenant_admin(m."tenantId"))
        OR public.is_platform_admin()
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_subscription(p_subscription_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."Subscription" s
    WHERE s."id" = p_subscription_id
      AND (
        public.is_tenant_member(s."tenantId")
        OR public.is_webhook_system(s."tenantId")
        OR public.is_cron_system(s."tenantId")
        OR public.is_platform_admin()
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_read_user(p_target_user_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT (public.current_app_user_id() IS NOT NULL AND p_target_user_id = public.current_app_user_id())
    OR (
      public.current_app_user_id() IS NOT NULL
      AND public.current_tenant_context_id() IS NOT NULL
      AND public.is_tenant_member(public.current_tenant_context_id())
      AND EXISTS (
        SELECT 1 FROM public."Membership" m
        WHERE m."userId" = p_target_user_id
          AND m."tenantId" = public.current_tenant_context_id()
      )
    )
    OR public.current_access_mode() IN ('webhook_system', 'webhook_lookup')
    OR public.is_platform_admin();
$$;

CREATE OR REPLACE FUNCTION public.is_active_tenant(p_tenant_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."Tenant" t WHERE t."id" = p_tenant_id AND t."status" = 'ACTIVE'
  );
$$;

CREATE OR REPLACE FUNCTION public.can_link_outlet_member(p_membership_id text, p_outlet_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."Membership" m
    JOIN public."Outlet" o ON o."id" = p_outlet_id
    WHERE m."id" = p_membership_id
      AND o."tenantId" = m."tenantId"
      AND o."status" = 'ACTIVE'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_public_invoice_scope(p_tenant_id text, p_outlet_id text DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT public.current_access_mode() = 'public_invoice'
    AND NULLIF(pg_catalog.current_setting('app.current_public_token', true), '') IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public."InvoiceRecord" ir
      WHERE ir."publicToken" = NULLIF(pg_catalog.current_setting('app.current_public_token', true), '')
        AND ir."tokenRevoked" = false
        AND (ir."tokenExpiresAt" IS NULL OR ir."tokenExpiresAt" > NOW())
        AND ir."tenantId" = p_tenant_id
        AND (p_outlet_id IS NULL OR ir."outletId" = p_outlet_id)
    );
$$;

CREATE OR REPLACE FUNCTION public.get_public_qr_gateway_summary(p_tenant_id text)
RETURNS TABLE (
  "provider" text,
  "isEnabled" boolean,
  "keyId" text,
  "merchantName" text,
  "cashEnabled" boolean,
  "cardTerminalEnabled" boolean,
  "upiManualEnabled" boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT
    cfg."provider",
    cfg."isEnabled",
    cfg."keyId",
    cfg."merchantName",
    cfg."cashEnabled",
    cfg."cardTerminalEnabled",
    cfg."upiManualEnabled"
  FROM public."TenantPaymentGatewayConfig" cfg
  WHERE cfg."tenantId" = p_tenant_id
    AND (
      public.is_qr_authorized(p_tenant_id, NULL, NULL)
      OR public.is_tenant_member(p_tenant_id)
      OR public.is_platform_admin()
    )
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_invitation_tenant(p_tenant_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT public.current_access_mode() = 'invitation_flow'
    AND EXISTS (
      SELECT 1
      FROM public."StaffInvitation" si
      WHERE si."tenantId" = p_tenant_id
        AND si."revokedAt" IS NULL
        AND si."expiresAt" > NOW()
        AND (
          (
            NULLIF(pg_catalog.current_setting('app.current_invite_token_hash', true), '') IS NOT NULL
            AND si."tokenHash" = NULLIF(pg_catalog.current_setting('app.current_invite_token_hash', true), '')
          )
          OR (
            public.current_app_user_id() IS NOT NULL
            AND public.current_user_email() IS NOT NULL
            AND pg_catalog.lower(si."email") = public.current_user_email()
          )
        )
    );
$$;

CREATE OR REPLACE FUNCTION public.is_invitation_outlet(p_outlet_id text, p_tenant_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT public.is_invitation_tenant(p_tenant_id)
    AND EXISTS (
      SELECT 1
      FROM public."Outlet" o
      WHERE o."id" = p_outlet_id
        AND o."tenantId" = p_tenant_id
        AND o."status" = 'ACTIVE'
    );
$$;

CREATE OR REPLACE FUNCTION public.can_access_self_membership_in_invite(p_membership_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT public.current_access_mode() = 'invitation_flow'
    AND public.current_app_user_id() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public."Membership" m
      WHERE m."id" = p_membership_id
        AND m."userId" = public.current_app_user_id()
        AND m."status" = 'ACTIVE'
    );
$$;

-- Restrict function execution privileges explicitly
REVOKE ALL ON FUNCTION public.clerk_user_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_tenant_context_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_outlet_context_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_access_mode() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_app_user_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_user_email() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_webhook_system(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_webhook_lookup() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_cron_system(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_cron_scheduler() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_tenant_member(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_tenant_admin(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_tenant_owner(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_outlet_access(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_qr_authorized(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_public_invoice_token_match(text, boolean, timestamp(3)) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_public_invoice_order(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_tenant_discoverable(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_outlet_discoverable(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_order(text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_customer(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_menu_item(text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_addon_group(text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_recipe(text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_purchase_order(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_bulk_sale(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_stock_transfer(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_membership(text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_subscription(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_read_user(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_active_tenant(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_link_outlet_member(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_public_invoice_scope(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_public_qr_gateway_summary(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_invitation_tenant(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_invitation_outlet(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_access_self_membership_in_invite(text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.clerk_user_id() TO restronex_app;
GRANT EXECUTE ON FUNCTION public.current_tenant_context_id() TO restronex_app;
GRANT EXECUTE ON FUNCTION public.current_outlet_context_id() TO restronex_app;
GRANT EXECUTE ON FUNCTION public.current_access_mode() TO restronex_app;
GRANT EXECUTE ON FUNCTION public.current_app_user_id() TO restronex_app;
GRANT EXECUTE ON FUNCTION public.current_user_email() TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_webhook_system(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_webhook_lookup() TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_cron_system(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_cron_scheduler() TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_tenant_member(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_tenant_admin(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_tenant_owner(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.has_outlet_access(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_qr_authorized(text, text, text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_public_invoice_token_match(text, boolean, timestamp(3)) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_public_invoice_order(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_tenant_discoverable(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_outlet_discoverable(text, text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.can_access_order(text, boolean) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.can_access_customer(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.can_access_menu_item(text, boolean) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.can_access_addon_group(text, boolean) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.can_access_recipe(text, boolean) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.can_access_purchase_order(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.can_access_bulk_sale(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.can_access_stock_transfer(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.can_access_membership(text, boolean) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.can_access_subscription(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.can_read_user(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_active_tenant(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.can_link_outlet_member(text, text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_public_invoice_scope(text, text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.get_public_qr_gateway_summary(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_invitation_tenant(text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.is_invitation_outlet(text, text) TO restronex_app;
GRANT EXECUTE ON FUNCTION public.can_access_self_membership_in_invite(text) TO restronex_app;

-- -----------------------------------------------------------------------------
-- 4. Enable + FORCE ROW LEVEL SECURITY Across All 77 Tables
-- -----------------------------------------------------------------------------
ALTER TABLE public."AddonGroup" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AddonGroup" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."AddonOption" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AddonOption" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."AggregatorConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AggregatorConnection" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."AggregatorExceptionQueue" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AggregatorExceptionQueue" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."AggregatorMenuMapping" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AggregatorMenuMapping" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."AggregatorOrderReference" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AggregatorOrderReference" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."AggregatorOutletMapping" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AggregatorOutletMapping" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."AggregatorSyncJob" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AggregatorSyncJob" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."AggregatorWebhookEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AggregatorWebhookEvent" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AuditLog" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."BulkSale" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."BulkSale" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."BulkSaleItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."BulkSaleItem" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."CashierShift" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CashierShift" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Customer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Customer" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."CustomerConsent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CustomerConsent" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."CustomerMessageLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CustomerMessageLog" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."DayEndSummary" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."DayEndSummary" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."DemoRequest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."DemoRequest" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Expense" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Expense" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."FeatureUsage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."FeatureUsage" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Feedback" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Feedback" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."IntegrationConfig" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."IntegrationConfig" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."InventoryItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."InventoryItem" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."InvoiceRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."InvoiceRecord" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."KitchenTicket" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."KitchenTicket" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."LoyaltyTxn" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."LoyaltyTxn" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceService" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MarketplaceService" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Membership" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Membership" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."MenuCategory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MenuCategory" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."MenuItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MenuItem" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."MenuModifier" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MenuModifier" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."MenuVariant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MenuVariant" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Order" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Order" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."OrderItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."OrderItem" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."OrderItemAddon" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."OrderItemAddon" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."OrganizationServiceActivation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."OrganizationServiceActivation" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Outlet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Outlet" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."OutletMember" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."OutletMember" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."OutletWhatsAppConfig" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."OutletWhatsAppConfig" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Payment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Payment" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentAttempt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentAttempt" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentReconciliationLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentReconciliationLog" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentRefund" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PaymentRefund" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."PendingRegistration" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PendingRegistration" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."PlatformMfaCredential" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PlatformMfaCredential" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."PrintJob" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PrintJob" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."PrinterDevice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PrinterDevice" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."PrinterRoutingRule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PrinterRoutingRule" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."ProductAddonGroup" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProductAddonGroup" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."PurchaseOrder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PurchaseOrder" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."PurchaseOrderItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PurchaseOrderItem" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."QrOrderingSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."QrOrderingSession" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Recipe" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Recipe" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."RecipeIngredient" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RecipeIngredient" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Reservation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Reservation" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."RestaurantSetting" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RestaurantSetting" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."ServiceActivationEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ServiceActivationEvent" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."StaffInvitation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StaffInvitation" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."StaffProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StaffProfile" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."StockMovement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StockMovement" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."StockTransfer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StockTransfer" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."StockTransferItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StockTransferItem" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Subscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Subscription" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."SubscriptionNotification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SubscriptionNotification" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."SubscriptionPayment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SubscriptionPayment" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."SubscriptionPlan" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SubscriptionPlan" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Supplier" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Supplier" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."SupplierPrice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SupplierPrice" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Table" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Table" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."TaxConfig" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."TaxConfig" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Tenant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Tenant" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."TenantPaymentGatewayConfig" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."TenantPaymentGatewayConfig" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."Token" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Token" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."User" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."WebhookEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."WebhookEvent" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."WhatsAppDeliveryLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."WhatsAppDeliveryLog" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."WhatsAppMessageQueue" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."WhatsAppMessageQueue" FORCE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 5. Drop Legacy Permissive / Coarse Policies on Previously Covered 19 Tables
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS tenant_isolation_audit_logs ON public."AuditLog";
DROP POLICY IF EXISTS tenant_isolation_customers ON public."Customer";
DROP POLICY IF EXISTS tenant_isolation_customer_consent ON public."CustomerConsent";
DROP POLICY IF EXISTS tenant_isolation_inventory ON public."InventoryItem";
DROP POLICY IF EXISTS tenant_isolation_invoice_record ON public."InvoiceRecord";
DROP POLICY IF EXISTS tenant_outlet_isolation_kds ON public."KitchenTicket";
DROP POLICY IF EXISTS tenant_isolation_menu_category ON public."MenuCategory";
DROP POLICY IF EXISTS tenant_isolation_menu_item ON public."MenuItem";
DROP POLICY IF EXISTS tenant_outlet_isolation_order ON public."Order";
DROP POLICY IF EXISTS tenant_isolation_outlet ON public."Outlet";
DROP POLICY IF EXISTS tenant_isolation_outlet_whatsapp ON public."OutletWhatsAppConfig";
DROP POLICY IF EXISTS tenant_isolation_print_job ON public."PrintJob";
DROP POLICY IF EXISTS tenant_isolation_printer_device ON public."PrinterDevice";
DROP POLICY IF EXISTS tenant_isolation_printer_routing ON public."PrinterRoutingRule";
DROP POLICY IF EXISTS tenant_isolation_subscription ON public."Subscription";
DROP POLICY IF EXISTS tenant_outlet_isolation_table ON public."Table";
DROP POLICY IF EXISTS tenant_isolation_tenant ON public."Tenant";
DROP POLICY IF EXISTS tenant_isolation_whatsapp_log ON public."WhatsAppDeliveryLog";
DROP POLICY IF EXISTS tenant_isolation_whatsapp_queue ON public."WhatsAppMessageQueue";

-- =============================================================================
-- CLASS 1: TENANT-OWNED TABLES (31 Tables)
-- =============================================================================

-- 1. Tenant (hardened: strict is_tenant_member / owner / signup / webhook / platform_admin)
CREATE POLICY tenant_select ON public."Tenant" FOR SELECT TO restronex_app
  USING (
    public.is_tenant_member("id")
    OR public.is_tenant_discoverable("id")
    OR public.is_invitation_tenant("id")
    OR (public.current_access_mode() = 'signup_flow' AND public.current_tenant_context_id() = "id")
    OR public.is_qr_authorized("id", NULL, NULL)
    OR public.is_webhook_system("id")
    OR public.is_webhook_lookup()
    OR public.is_cron_system("id")
    OR public.is_public_invoice_scope("id", NULL)
    OR public.is_platform_admin()
  );
CREATE POLICY tenant_insert ON public."Tenant" FOR INSERT TO restronex_app
  WITH CHECK (
    public.current_access_mode() IN ('signup_flow', 'webhook_system')
    OR public.is_platform_admin()
  );
CREATE POLICY tenant_update ON public."Tenant" FOR UPDATE TO restronex_app
  USING (public.is_tenant_owner("id") OR public.is_webhook_system("id") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_owner("id") OR public.is_webhook_system("id") OR public.is_platform_admin());
CREATE POLICY tenant_delete ON public."Tenant" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 2. AddonGroup
CREATE POLICY addon_group_select ON public."AddonGroup" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_qr_authorized("tenantId", NULL, NULL) OR public.is_platform_admin());
CREATE POLICY addon_group_insert ON public."AddonGroup" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.is_platform_admin());
CREATE POLICY addon_group_update ON public."AddonGroup" FOR UPDATE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.is_platform_admin());
CREATE POLICY addon_group_delete ON public."AddonGroup" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- 3. AddonOption
CREATE POLICY addon_option_select ON public."AddonOption" FOR SELECT TO restronex_app
  USING (public.can_access_addon_group("addonGroupId", false) AND (public.is_tenant_member("tenantId") OR public.is_qr_authorized("tenantId", NULL, NULL) OR public.is_platform_admin()));
CREATE POLICY addon_option_insert ON public."AddonOption" FOR INSERT TO restronex_app
  WITH CHECK (public.can_access_addon_group("addonGroupId", true) AND (public.is_tenant_admin("tenantId") OR public.is_platform_admin()));
CREATE POLICY addon_option_update ON public."AddonOption" FOR UPDATE TO restronex_app
  USING (public.can_access_addon_group("addonGroupId", true) AND (public.is_tenant_admin("tenantId") OR public.is_platform_admin()))
  WITH CHECK (public.can_access_addon_group("addonGroupId", true) AND (public.is_tenant_admin("tenantId") OR public.is_platform_admin()));
CREATE POLICY addon_option_delete ON public."AddonOption" FOR DELETE TO restronex_app
  USING (public.can_access_addon_group("addonGroupId", true) AND (public.is_tenant_admin("tenantId") OR public.is_platform_admin()));

-- 4. AggregatorConnection (encrypted Swiggy/Zomato credentials)
CREATE POLICY agg_conn_select ON public."AggregatorConnection" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_webhook_system("tenantId") OR public.is_webhook_lookup() OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY agg_conn_insert ON public."AggregatorConnection" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.is_platform_admin());
CREATE POLICY agg_conn_update ON public."AggregatorConnection" FOR UPDATE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.is_platform_admin());
CREATE POLICY agg_conn_delete ON public."AggregatorConnection" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- 5. AggregatorMenuMapping
CREATE POLICY agg_menu_map_select ON public."AggregatorMenuMapping" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY agg_menu_map_insert ON public."AggregatorMenuMapping" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.is_platform_admin());
CREATE POLICY agg_menu_map_update ON public."AggregatorMenuMapping" FOR UPDATE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.is_platform_admin());
CREATE POLICY agg_menu_map_delete ON public."AggregatorMenuMapping" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- 6. Customer (hardened)
CREATE POLICY customer_select ON public."Customer" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY customer_insert ON public."Customer" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_member("tenantId") OR public.is_qr_authorized("tenantId", NULL, NULL) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY customer_update ON public."Customer" FOR UPDATE TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_webhook_system("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_member("tenantId") OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY customer_delete ON public."Customer" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- 7. CustomerConsent (hardened)
CREATE POLICY customer_consent_select ON public."CustomerConsent" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_webhook_system("tenantId") OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY customer_consent_insert ON public."CustomerConsent" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_member("tenantId") OR public.is_qr_authorized("tenantId", NULL, NULL) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY customer_consent_update ON public."CustomerConsent" FOR UPDATE TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_qr_authorized("tenantId", NULL, NULL) OR public.is_webhook_system("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_member("tenantId") OR public.is_qr_authorized("tenantId", NULL, NULL) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY customer_consent_delete ON public."CustomerConsent" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- 8. FeatureUsage
CREATE POLICY feature_usage_select ON public."FeatureUsage" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_platform_admin());
CREATE POLICY feature_usage_insert ON public."FeatureUsage" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_member("tenantId") OR public.is_platform_admin());
CREATE POLICY feature_usage_update ON public."FeatureUsage" FOR UPDATE TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_member("tenantId") OR public.is_platform_admin());
CREATE POLICY feature_usage_delete ON public."FeatureUsage" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 9. IntegrationConfig (roles matrix, attendance ledger, shifts roster, SMS config)
CREATE POLICY integration_cfg_select ON public."IntegrationConfig" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY integration_cfg_insert ON public."IntegrationConfig" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_member("tenantId") OR public.is_platform_admin());
CREATE POLICY integration_cfg_update ON public."IntegrationConfig" FOR UPDATE TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_member("tenantId") OR public.is_platform_admin());
CREATE POLICY integration_cfg_delete ON public."IntegrationConfig" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- 10. MenuCategory (hardened)
CREATE POLICY menu_category_select ON public."MenuCategory" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_qr_authorized("tenantId", NULL, NULL) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY menu_category_insert ON public."MenuCategory" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.current_access_mode() IN ('signup_flow', 'webhook_system') OR public.is_platform_admin());
CREATE POLICY menu_category_update ON public."MenuCategory" FOR UPDATE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.is_platform_admin());
CREATE POLICY menu_category_delete ON public."MenuCategory" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- 11. MenuItem (hardened)
CREATE POLICY menu_item_select ON public."MenuItem" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_qr_authorized("tenantId", NULL, NULL) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY menu_item_insert ON public."MenuItem" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY menu_item_update ON public."MenuItem" FOR UPDATE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.is_platform_admin());
CREATE POLICY menu_item_delete ON public."MenuItem" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- 12. OrganizationServiceActivation
CREATE POLICY org_service_act_select ON public."OrganizationServiceActivation" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_platform_admin());
CREATE POLICY org_service_act_insert ON public."OrganizationServiceActivation" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.current_access_mode() = 'signup_flow' OR public.is_platform_admin());
CREATE POLICY org_service_act_update ON public."OrganizationServiceActivation" FOR UPDATE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.is_platform_admin());
CREATE POLICY org_service_act_delete ON public."OrganizationServiceActivation" FOR DELETE TO restronex_app
  USING (public.is_tenant_owner("tenantId") OR public.is_platform_admin());

-- 13. RestaurantSetting (contains whatsappAccessToken — restrict strictly)
CREATE POLICY rest_setting_select ON public."RestaurantSetting" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_webhook_system("tenantId") OR public.is_webhook_lookup() OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY rest_setting_insert ON public."RestaurantSetting" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.current_access_mode() IN ('signup_flow', 'webhook_system') OR public.is_platform_admin());
CREATE POLICY rest_setting_update ON public."RestaurantSetting" FOR UPDATE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_webhook_system("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY rest_setting_delete ON public."RestaurantSetting" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 14. ServiceActivationEvent
CREATE POLICY svc_act_evt_select ON public."ServiceActivationEvent" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_platform_admin());
CREATE POLICY svc_act_evt_insert ON public."ServiceActivationEvent" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.current_access_mode() = 'signup_flow' OR public.is_platform_admin());
CREATE POLICY svc_act_evt_update ON public."ServiceActivationEvent" FOR UPDATE TO restronex_app
  USING (false) WITH CHECK (false);
CREATE POLICY svc_act_evt_delete ON public."ServiceActivationEvent" FOR DELETE TO restronex_app
  USING (false);

-- 15. Subscription (hardened)
CREATE POLICY subscription_select ON public."Subscription" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_webhook_system("tenantId") OR public.is_cron_system("tenantId") OR public.is_cron_scheduler() OR public.is_platform_admin());
CREATE POLICY subscription_insert ON public."Subscription" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_owner("tenantId") OR public.current_access_mode() = 'signup_flow' OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY subscription_update ON public."Subscription" FOR UPDATE TO restronex_app
  USING (public.is_tenant_owner("tenantId") OR public.is_webhook_system("tenantId") OR public.is_cron_system("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_owner("tenantId") OR public.is_webhook_system("tenantId") OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY subscription_delete ON public."Subscription" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 16. SubscriptionNotification
CREATE POLICY sub_notif_select ON public."SubscriptionNotification" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY sub_notif_insert ON public."SubscriptionNotification" FOR INSERT TO restronex_app
  WITH CHECK (public.can_access_subscription("subscriptionId") AND (public.is_cron_system("tenantId") OR public.is_platform_admin()));
CREATE POLICY sub_notif_update ON public."SubscriptionNotification" FOR UPDATE TO restronex_app
  USING (public.is_cron_system("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY sub_notif_delete ON public."SubscriptionNotification" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 17. Supplier
CREATE POLICY supplier_select ON public."Supplier" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_platform_admin());
CREATE POLICY supplier_insert ON public."Supplier" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_member("tenantId") OR public.is_platform_admin());
CREATE POLICY supplier_update ON public."Supplier" FOR UPDATE TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_member("tenantId") OR public.is_platform_admin());
CREATE POLICY supplier_delete ON public."Supplier" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- 18. SupplierPrice
CREATE POLICY supplier_price_select ON public."SupplierPrice" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_platform_admin());
CREATE POLICY supplier_price_insert ON public."SupplierPrice" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_member("tenantId") OR public.is_platform_admin());
CREATE POLICY supplier_price_update ON public."SupplierPrice" FOR UPDATE TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_member("tenantId") OR public.is_platform_admin());
CREATE POLICY supplier_price_delete ON public."SupplierPrice" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- 19. TaxConfig
CREATE POLICY tax_config_select ON public."TaxConfig" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_qr_authorized("tenantId", NULL, NULL) OR public.is_platform_admin());
CREATE POLICY tax_config_insert ON public."TaxConfig" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.current_access_mode() IN ('signup_flow', 'webhook_system') OR public.is_platform_admin());
CREATE POLICY tax_config_update ON public."TaxConfig" FOR UPDATE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.is_platform_admin());
CREATE POLICY tax_config_delete ON public."TaxConfig" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- 20. TenantPaymentGatewayConfig (stores encrypted Razorpay & PhonePe secrets; never readable in public_qr)
CREATE POLICY tenant_pg_cfg_select ON public."TenantPaymentGatewayConfig" FOR SELECT TO restronex_app
  USING (public.is_tenant_member("tenantId") OR public.is_webhook_system("tenantId") OR public.is_webhook_lookup() OR public.is_platform_admin());
CREATE POLICY tenant_pg_cfg_insert ON public."TenantPaymentGatewayConfig" FOR INSERT TO restronex_app
  WITH CHECK (public.is_tenant_owner("tenantId") OR public.is_platform_admin());
CREATE POLICY tenant_pg_cfg_update ON public."TenantPaymentGatewayConfig" FOR UPDATE TO restronex_app
  USING (public.is_tenant_owner("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_owner("tenantId") OR public.is_platform_admin());
CREATE POLICY tenant_pg_cfg_delete ON public."TenantPaymentGatewayConfig" FOR DELETE TO restronex_app
  USING (public.is_tenant_owner("tenantId") OR public.is_platform_admin());

-- 21. LoyaltyTxn (parent: Customer)
CREATE POLICY loyalty_txn_select ON public."LoyaltyTxn" FOR SELECT TO restronex_app
  USING (public.can_access_customer("customerId"));
CREATE POLICY loyalty_txn_insert ON public."LoyaltyTxn" FOR INSERT TO restronex_app
  WITH CHECK (public.can_access_customer("customerId"));
CREATE POLICY loyalty_txn_update ON public."LoyaltyTxn" FOR UPDATE TO restronex_app
  USING (false) WITH CHECK (false);
CREATE POLICY loyalty_txn_delete ON public."LoyaltyTxn" FOR DELETE TO restronex_app
  USING (false);

-- 22. MenuModifier (parent: MenuItem)
CREATE POLICY menu_modifier_select ON public."MenuModifier" FOR SELECT TO restronex_app
  USING (public.can_access_menu_item("itemId", false));
CREATE POLICY menu_modifier_insert ON public."MenuModifier" FOR INSERT TO restronex_app
  WITH CHECK (public.can_access_menu_item("itemId", true));
CREATE POLICY menu_modifier_update ON public."MenuModifier" FOR UPDATE TO restronex_app
  USING (public.can_access_menu_item("itemId", true))
  WITH CHECK (public.can_access_menu_item("itemId", true));
CREATE POLICY menu_modifier_delete ON public."MenuModifier" FOR DELETE TO restronex_app
  USING (public.can_access_menu_item("itemId", true));

-- 23. MenuVariant (parent: MenuItem)
CREATE POLICY menu_variant_select ON public."MenuVariant" FOR SELECT TO restronex_app
  USING (public.can_access_menu_item("itemId", false));
CREATE POLICY menu_variant_insert ON public."MenuVariant" FOR INSERT TO restronex_app
  WITH CHECK (public.can_access_menu_item("itemId", true));
CREATE POLICY menu_variant_update ON public."MenuVariant" FOR UPDATE TO restronex_app
  USING (public.can_access_menu_item("itemId", true))
  WITH CHECK (public.can_access_menu_item("itemId", true));
CREATE POLICY menu_variant_delete ON public."MenuVariant" FOR DELETE TO restronex_app
  USING (public.can_access_menu_item("itemId", true));

-- 24. Recipe (parent: MenuItem)
CREATE POLICY recipe_select ON public."Recipe" FOR SELECT TO restronex_app
  USING (public.can_access_menu_item("menuItemId", false));
CREATE POLICY recipe_insert ON public."Recipe" FOR INSERT TO restronex_app
  WITH CHECK (public.can_access_menu_item("menuItemId", false));
CREATE POLICY recipe_update ON public."Recipe" FOR UPDATE TO restronex_app
  USING (public.can_access_menu_item("menuItemId", false))
  WITH CHECK (public.can_access_menu_item("menuItemId", false));
CREATE POLICY recipe_delete ON public."Recipe" FOR DELETE TO restronex_app
  USING (public.can_access_menu_item("menuItemId", false));

-- 25. RecipeIngredient (parent: Recipe + MenuItem + InventoryItem)
CREATE POLICY recipe_ing_select ON public."RecipeIngredient" FOR SELECT TO restronex_app
  USING (public.can_access_recipe("recipeId", false));
CREATE POLICY recipe_ing_insert ON public."RecipeIngredient" FOR INSERT TO restronex_app
  WITH CHECK (public.can_access_recipe("recipeId", true));
CREATE POLICY recipe_ing_update ON public."RecipeIngredient" FOR UPDATE TO restronex_app
  USING (public.can_access_recipe("recipeId", true))
  WITH CHECK (public.can_access_recipe("recipeId", true));
CREATE POLICY recipe_ing_delete ON public."RecipeIngredient" FOR DELETE TO restronex_app
  USING (public.can_access_recipe("recipeId", true));

-- 26. PaymentRefund (tenant + Order outlet verification)
CREATE POLICY payment_refund_select ON public."PaymentRefund" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.can_access_order("orderId", false)) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY payment_refund_insert ON public."PaymentRefund" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.can_access_order("orderId", true)) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY payment_refund_update ON public."PaymentRefund" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.can_access_order("orderId", true)) OR public.is_webhook_system("tenantId") OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.can_access_order("orderId", true)) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY payment_refund_delete ON public."PaymentRefund" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 27. InventoryItem (hardened: tenant + nullable outletId)
CREATE POLICY inventory_item_select ON public."InventoryItem" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin());
CREATE POLICY inventory_item_insert ON public."InventoryItem" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin());
CREATE POLICY inventory_item_update ON public."InventoryItem" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin());
CREATE POLICY inventory_item_delete ON public."InventoryItem" FOR DELETE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin());

-- 28. ProductAddonGroup (tenant + nullable outletId)
CREATE POLICY prod_addon_grp_select ON public."ProductAddonGroup" FOR SELECT TO restronex_app
  USING (
    (public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId")))
    OR public.is_qr_authorized("tenantId", "outletId", NULL)
    OR public.is_platform_admin()
  );
CREATE POLICY prod_addon_grp_insert ON public."ProductAddonGroup" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_admin("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin());
CREATE POLICY prod_addon_grp_update ON public."ProductAddonGroup" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_admin("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin());
CREATE POLICY prod_addon_grp_delete ON public."ProductAddonGroup" FOR DELETE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin());

-- 29. StockMovement (tenant + nullable outletId)
CREATE POLICY stock_movement_select ON public."StockMovement" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin());
CREATE POLICY stock_movement_insert ON public."StockMovement" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY stock_movement_update ON public."StockMovement" FOR UPDATE TO restronex_app
  USING (false) WITH CHECK (false);
CREATE POLICY stock_movement_delete ON public."StockMovement" FOR DELETE TO restronex_app
  USING (false);

-- 30. StockTransfer (tenant + fromOutletId / toOutletId)
CREATE POLICY stock_transfer_select ON public."StockTransfer" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND (public.has_outlet_access("fromOutletId") OR public.has_outlet_access("toOutletId"))) OR public.is_platform_admin());
CREATE POLICY stock_transfer_insert ON public."StockTransfer" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("fromOutletId")) OR public.is_platform_admin());
CREATE POLICY stock_transfer_update ON public."StockTransfer" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND (public.has_outlet_access("fromOutletId") OR public.has_outlet_access("toOutletId"))) OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND (public.has_outlet_access("fromOutletId") OR public.has_outlet_access("toOutletId"))) OR public.is_platform_admin());
CREATE POLICY stock_transfer_delete ON public."StockTransfer" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- 31. StockTransferItem (parent: StockTransfer)
CREATE POLICY stock_transfer_item_select ON public."StockTransferItem" FOR SELECT TO restronex_app
  USING (public.can_access_stock_transfer("transferId"));
CREATE POLICY stock_transfer_item_insert ON public."StockTransferItem" FOR INSERT TO restronex_app
  WITH CHECK (public.can_access_stock_transfer("transferId"));
CREATE POLICY stock_transfer_item_update ON public."StockTransferItem" FOR UPDATE TO restronex_app
  USING (public.can_access_stock_transfer("transferId"))
  WITH CHECK (public.can_access_stock_transfer("transferId"));
CREATE POLICY stock_transfer_item_delete ON public."StockTransferItem" FOR DELETE TO restronex_app
  USING (public.can_access_stock_transfer("transferId"));

-- =============================================================================
-- CLASS 2: OUTLET-OWNED TABLES (28 Tables)
-- =============================================================================

-- 32. Outlet (hardened: enforces has_outlet_access("id") on reads)
CREATE POLICY outlet_select ON public."Outlet" FOR SELECT TO restronex_app
  USING (
    (public.is_tenant_member("tenantId") AND public.has_outlet_access("id"))
    OR public.is_outlet_discoverable("id", "tenantId")
    OR public.is_invitation_outlet("id", "tenantId")
    OR public.is_qr_authorized("tenantId", "id", NULL)
    OR public.is_webhook_system("tenantId")
    OR public.is_public_invoice_scope("tenantId", "id")
    OR public.is_platform_admin()
  );
CREATE POLICY outlet_insert ON public."Outlet" FOR INSERT TO restronex_app
  WITH CHECK (
    (public.is_tenant_member("tenantId") AND public.is_tenant_admin("tenantId"))
    OR public.current_access_mode() IN ('signup_flow', 'webhook_system')
    OR public.is_platform_admin()
  );
CREATE POLICY outlet_update ON public."Outlet" FOR UPDATE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.is_platform_admin());
CREATE POLICY outlet_delete ON public."Outlet" FOR DELETE TO restronex_app
  USING (public.is_tenant_owner("tenantId") OR public.is_platform_admin());

-- 33. AggregatorOrderReference
CREATE POLICY agg_order_ref_select ON public."AggregatorOrderReference" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_webhook_system("tenantId") OR public.is_webhook_lookup() OR public.is_platform_admin());
CREATE POLICY agg_order_ref_insert ON public."AggregatorOrderReference" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY agg_order_ref_update ON public."AggregatorOrderReference" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_webhook_system("tenantId") OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY agg_order_ref_delete ON public."AggregatorOrderReference" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 34. AggregatorOutletMapping
CREATE POLICY agg_outlet_map_select ON public."AggregatorOutletMapping" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_webhook_system("tenantId") OR public.is_webhook_lookup() OR public.is_platform_admin());
CREATE POLICY agg_outlet_map_insert ON public."AggregatorOutletMapping" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY agg_outlet_map_update ON public."AggregatorOutletMapping" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY agg_outlet_map_delete ON public."AggregatorOutletMapping" FOR DELETE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());

-- 35. AggregatorExceptionQueue
CREATE POLICY agg_exc_queue_select ON public."AggregatorExceptionQueue" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_webhook_system("tenantId") OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY agg_exc_queue_insert ON public."AggregatorExceptionQueue" FOR INSERT TO restronex_app
  WITH CHECK (public.is_webhook_system("tenantId") OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY agg_exc_queue_update ON public."AggregatorExceptionQueue" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_admin("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin());
CREATE POLICY agg_exc_queue_delete ON public."AggregatorExceptionQueue" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 36. AggregatorSyncJob
CREATE POLICY agg_sync_job_select ON public."AggregatorSyncJob" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_cron_system("tenantId") OR public.is_cron_scheduler() OR public.is_platform_admin());
CREATE POLICY agg_sync_job_insert ON public."AggregatorSyncJob" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY agg_sync_job_update ON public."AggregatorSyncJob" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_cron_system("tenantId") OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_admin("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY agg_sync_job_delete ON public."AggregatorSyncJob" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 37. BulkSale
CREATE POLICY bulk_sale_select ON public."BulkSale" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY bulk_sale_insert ON public."BulkSale" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY bulk_sale_update ON public."BulkSale" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY bulk_sale_delete ON public."BulkSale" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- 38. BulkSaleItem (parent: BulkSale)
CREATE POLICY bulk_sale_item_select ON public."BulkSaleItem" FOR SELECT TO restronex_app
  USING (public.can_access_bulk_sale("bulkSaleId"));
CREATE POLICY bulk_sale_item_insert ON public."BulkSaleItem" FOR INSERT TO restronex_app
  WITH CHECK (public.can_access_bulk_sale("bulkSaleId"));
CREATE POLICY bulk_sale_item_update ON public."BulkSaleItem" FOR UPDATE TO restronex_app
  USING (public.can_access_bulk_sale("bulkSaleId"))
  WITH CHECK (public.can_access_bulk_sale("bulkSaleId"));
CREATE POLICY bulk_sale_item_delete ON public."BulkSaleItem" FOR DELETE TO restronex_app
  USING (public.can_access_bulk_sale("bulkSaleId"));

-- 39. CashierShift
CREATE POLICY cashier_shift_select ON public."CashierShift" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY cashier_shift_insert ON public."CashierShift" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY cashier_shift_update ON public."CashierShift" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY cashier_shift_delete ON public."CashierShift" FOR DELETE TO restronex_app
  USING (public.is_tenant_owner("tenantId") OR public.is_platform_admin());

-- 40. CustomerMessageLog
CREATE POLICY cust_msg_log_select ON public."CustomerMessageLog" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY cust_msg_log_insert ON public."CustomerMessageLog" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_cron_system("tenantId") OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY cust_msg_log_update ON public."CustomerMessageLog" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_cron_system("tenantId") OR public.is_webhook_system("tenantId") OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_cron_system("tenantId") OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY cust_msg_log_delete ON public."CustomerMessageLog" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 41. DayEndSummary
CREATE POLICY day_end_select ON public."DayEndSummary" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY day_end_insert ON public."DayEndSummary" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY day_end_update ON public."DayEndSummary" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY day_end_delete ON public."DayEndSummary" FOR DELETE TO restronex_app
  USING (public.is_tenant_owner("tenantId") OR public.is_platform_admin());

-- 42. Expense
CREATE POLICY expense_select ON public."Expense" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY expense_insert ON public."Expense" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY expense_update ON public."Expense" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY expense_delete ON public."Expense" FOR DELETE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());

-- 43. Feedback
CREATE POLICY feedback_select ON public."Feedback" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin());
CREATE POLICY feedback_insert ON public."Feedback" FOR INSERT TO restronex_app
  WITH CHECK (
    (public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId")))
    OR public.is_qr_authorized("tenantId", "outletId", NULL)
    OR ("orderId" IS NOT NULL AND public.is_public_invoice_order("orderId"))
    OR public.is_platform_admin()
  );
CREATE POLICY feedback_update ON public."Feedback" FOR UPDATE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_tenant_admin("tenantId") OR public.is_platform_admin());
CREATE POLICY feedback_delete ON public."Feedback" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- 44. KitchenTicket (hardened)
CREATE POLICY kitchen_ticket_select ON public."KitchenTicket" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.can_access_order("orderId", false) OR public.is_platform_admin());
CREATE POLICY kitchen_ticket_insert ON public."KitchenTicket" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.can_access_order("orderId", true) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY kitchen_ticket_update ON public."KitchenTicket" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_webhook_system("tenantId") OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY kitchen_ticket_delete ON public."KitchenTicket" FOR DELETE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());

-- 45. Order (hardened: tenant + active outlet + strict QR/webhook/cron/invoice paths)
CREATE POLICY order_select ON public."Order" FOR SELECT TO restronex_app
  USING (
    (public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId"))
    OR ("tableId" IS NOT NULL AND public.is_qr_authorized("tenantId", "outletId", "tableId"))
    OR public.is_public_invoice_order("id")
    OR public.is_webhook_system("tenantId")
    OR public.is_webhook_lookup()
    OR public.is_cron_system("tenantId")
    OR public.is_platform_admin()
  );
CREATE POLICY order_insert ON public."Order" FOR INSERT TO restronex_app
  WITH CHECK (
    (public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId"))
    OR ("tableId" IS NOT NULL AND public.is_qr_authorized("tenantId", "outletId", "tableId"))
    OR public.is_webhook_system("tenantId")
    OR public.is_platform_admin()
  );
CREATE POLICY order_update ON public."Order" FOR UPDATE TO restronex_app
  USING (
    (public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId"))
    OR ("tableId" IS NOT NULL AND public.is_qr_authorized("tenantId", "outletId", "tableId"))
    OR public.is_webhook_system("tenantId")
    OR public.is_cron_system("tenantId")
    OR public.is_platform_admin()
  )
  WITH CHECK (
    (public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId"))
    OR ("tableId" IS NOT NULL AND public.is_qr_authorized("tenantId", "outletId", "tableId"))
    OR public.is_webhook_system("tenantId")
    OR public.is_cron_system("tenantId")
    OR public.is_platform_admin()
  );
CREATE POLICY order_delete ON public."Order" FOR DELETE TO restronex_app
  USING ((public.is_tenant_owner("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());

-- 46. OrderItem (parent: Order)
CREATE POLICY order_item_select ON public."OrderItem" FOR SELECT TO restronex_app
  USING (public.can_access_order("orderId", false));
CREATE POLICY order_item_insert ON public."OrderItem" FOR INSERT TO restronex_app
  WITH CHECK (public.can_access_order("orderId", true));
CREATE POLICY order_item_update ON public."OrderItem" FOR UPDATE TO restronex_app
  USING (public.can_access_order("orderId", true))
  WITH CHECK (public.can_access_order("orderId", true));
CREATE POLICY order_item_delete ON public."OrderItem" FOR DELETE TO restronex_app
  USING (public.can_access_order("orderId", true));

-- 47. OrderItemAddon (grandparent: OrderItem -> Order)
CREATE POLICY order_item_addon_select ON public."OrderItemAddon" FOR SELECT TO restronex_app
  USING (EXISTS (SELECT 1 FROM public."OrderItem" oi WHERE oi."id" = "OrderItemAddon"."orderItemId" AND public.can_access_order(oi."orderId", false)));
CREATE POLICY order_item_addon_insert ON public."OrderItemAddon" FOR INSERT TO restronex_app
  WITH CHECK (EXISTS (SELECT 1 FROM public."OrderItem" oi WHERE oi."id" = "OrderItemAddon"."orderItemId" AND public.can_access_order(oi."orderId", true)));
CREATE POLICY order_item_addon_update ON public."OrderItemAddon" FOR UPDATE TO restronex_app
  USING (EXISTS (SELECT 1 FROM public."OrderItem" oi WHERE oi."id" = "OrderItemAddon"."orderItemId" AND public.can_access_order(oi."orderId", true)))
  WITH CHECK (EXISTS (SELECT 1 FROM public."OrderItem" oi WHERE oi."id" = "OrderItemAddon"."orderItemId" AND public.can_access_order(oi."orderId", true)));
CREATE POLICY order_item_addon_delete ON public."OrderItemAddon" FOR DELETE TO restronex_app
  USING (EXISTS (SELECT 1 FROM public."OrderItem" oi WHERE oi."id" = "OrderItemAddon"."orderItemId" AND public.can_access_order(oi."orderId", true)));

-- 48. OutletWhatsAppConfig (hardened: tenant + outlet)
CREATE POLICY outlet_wa_cfg_select ON public."OutletWhatsAppConfig" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_webhook_system("tenantId") OR public.is_webhook_lookup() OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY outlet_wa_cfg_insert ON public."OutletWhatsAppConfig" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY outlet_wa_cfg_update ON public."OutletWhatsAppConfig" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY outlet_wa_cfg_delete ON public."OutletWhatsAppConfig" FOR DELETE TO restronex_app
  USING ((public.is_tenant_owner("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());

-- 49. Payment (parent Order + tenant/outlet verification)
CREATE POLICY payment_select ON public."Payment" FOR SELECT TO restronex_app
  USING (public.can_access_order("orderId", false) OR ("tenantId" IS NOT NULL AND public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_webhook_system("tenantId") OR public.is_webhook_lookup() OR public.is_platform_admin());
CREATE POLICY payment_insert ON public."Payment" FOR INSERT TO restronex_app
  WITH CHECK (public.can_access_order("orderId", true));
CREATE POLICY payment_update ON public."Payment" FOR UPDATE TO restronex_app
  USING (public.can_access_order("orderId", true))
  WITH CHECK (public.can_access_order("orderId", true));
CREATE POLICY payment_delete ON public."Payment" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 50. PaymentAttempt
CREATE POLICY payment_attempt_select ON public."PaymentAttempt" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.can_access_order("orderId", false) OR public.is_webhook_system("tenantId") OR public.is_webhook_lookup() OR public.is_platform_admin());
CREATE POLICY payment_attempt_insert ON public."PaymentAttempt" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.can_access_order("orderId", true));
CREATE POLICY payment_attempt_update ON public."PaymentAttempt" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.can_access_order("orderId", true))
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.can_access_order("orderId", true));
CREATE POLICY payment_attempt_delete ON public."PaymentAttempt" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 51. PrintJob (hardened: tenant + outlet)
CREATE POLICY print_job_select ON public."PrintJob" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR ("orderId" IS NOT NULL AND public.can_access_order("orderId", false)) OR public.is_cron_system("tenantId") OR public.is_cron_scheduler() OR public.is_platform_admin());
CREATE POLICY print_job_insert ON public."PrintJob" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR ("orderId" IS NOT NULL AND public.can_access_order("orderId", true)) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY print_job_update ON public."PrintJob" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_cron_system("tenantId") OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY print_job_delete ON public."PrintJob" FOR DELETE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());

-- 52. PrinterDevice (hardened: tenant + outlet)
CREATE POLICY printer_device_select ON public."PrinterDevice" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY printer_device_insert ON public."PrinterDevice" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY printer_device_update ON public."PrinterDevice" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_cron_system("tenantId") OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY printer_device_delete ON public."PrinterDevice" FOR DELETE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());

-- 53. PrinterRoutingRule (hardened: tenant + outlet)
CREATE POLICY printer_routing_select ON public."PrinterRoutingRule" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY printer_routing_insert ON public."PrinterRoutingRule" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY printer_routing_update ON public."PrinterRoutingRule" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY printer_routing_delete ON public."PrinterRoutingRule" FOR DELETE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());

-- 54. PurchaseOrder
CREATE POLICY purchase_order_select ON public."PurchaseOrder" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin());
CREATE POLICY purchase_order_insert ON public."PurchaseOrder" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin());
CREATE POLICY purchase_order_update ON public."PurchaseOrder" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin());
CREATE POLICY purchase_order_delete ON public."PurchaseOrder" FOR DELETE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_platform_admin());

-- 55. PurchaseOrderItem (parent: PurchaseOrder)
CREATE POLICY po_item_select ON public."PurchaseOrderItem" FOR SELECT TO restronex_app
  USING (public.can_access_purchase_order("purchaseOrderId"));
CREATE POLICY po_item_insert ON public."PurchaseOrderItem" FOR INSERT TO restronex_app
  WITH CHECK (public.can_access_purchase_order("purchaseOrderId"));
CREATE POLICY po_item_update ON public."PurchaseOrderItem" FOR UPDATE TO restronex_app
  USING (public.can_access_purchase_order("purchaseOrderId"))
  WITH CHECK (public.can_access_purchase_order("purchaseOrderId"));
CREATE POLICY po_item_delete ON public."PurchaseOrderItem" FOR DELETE TO restronex_app
  USING (public.can_access_purchase_order("purchaseOrderId"));

-- 56. Reservation
CREATE POLICY reservation_select ON public."Reservation" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY reservation_insert ON public."Reservation" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY reservation_update ON public."Reservation" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY reservation_delete ON public."Reservation" FOR DELETE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());

-- 57. Token (Waitlist queue tokens)
CREATE POLICY token_select ON public."Token" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY token_insert ON public."Token" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY token_update ON public."Token" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());
CREATE POLICY token_delete ON public."Token" FOR DELETE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());

-- 58. WhatsAppDeliveryLog (hardened: tenant + outlet)
CREATE POLICY wa_delivery_log_select ON public."WhatsAppDeliveryLog" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_webhook_system("tenantId") OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY wa_delivery_log_insert ON public."WhatsAppDeliveryLog" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_webhook_system("tenantId") OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY wa_delivery_log_update ON public."WhatsAppDeliveryLog" FOR UPDATE TO restronex_app
  USING (public.is_webhook_system("tenantId") OR public.is_webhook_lookup() OR public.is_cron_system("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_webhook_system("tenantId") OR public.is_webhook_lookup() OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY wa_delivery_log_delete ON public."WhatsAppDeliveryLog" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 59. WhatsAppMessageQueue (hardened: tenant + outlet)
CREATE POLICY wa_msg_queue_select ON public."WhatsAppMessageQueue" FOR SELECT TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_webhook_lookup() OR public.is_webhook_system("tenantId") OR public.is_cron_system("tenantId") OR public.is_cron_scheduler() OR public.is_platform_admin());
CREATE POLICY wa_msg_queue_insert ON public."WhatsAppMessageQueue" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR ("orderId" IS NOT NULL AND public.can_access_order("orderId", true)) OR public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY wa_msg_queue_update ON public."WhatsAppMessageQueue" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_webhook_system("tenantId") OR public.is_cron_system("tenantId") OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId"))) OR public.is_webhook_system("tenantId") OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY wa_msg_queue_delete ON public."WhatsAppMessageQueue" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- =============================================================================
-- CLASS 3: USER-OWNED & MEMBERSHIP TABLES (5 Tables)
-- =============================================================================

-- 60. User
CREATE POLICY user_select ON public."User" FOR SELECT TO restronex_app
  USING (
    public.can_read_user("id")
    OR (
      public.current_access_mode() IN ('signup_flow', 'invitation_flow', 'webhook_lookup', 'webhook_system')
      AND (
        (public.clerk_user_id() IS NOT NULL AND "clerkId" = public.clerk_user_id())
        OR (public.current_user_email() IS NOT NULL AND pg_catalog.lower("email") = public.current_user_email())
      )
    )
  );
CREATE POLICY user_insert ON public."User" FOR INSERT TO restronex_app
  WITH CHECK (
    (public.current_access_mode() IN ('signup_flow', 'invitation_flow', 'webhook_system') AND "isPlatformAdmin" = false)
    OR public.is_platform_admin()
  );
CREATE POLICY user_update ON public."User" FOR UPDATE TO restronex_app
  USING ((public.current_app_user_id() IS NOT NULL AND "id" = public.current_app_user_id()) OR public.is_webhook_system(NULL) OR public.is_platform_admin())
  WITH CHECK (
    (
      public.current_app_user_id() IS NOT NULL
      AND "id" = public.current_app_user_id()
      AND ("isPlatformAdmin" = false OR public.is_platform_admin())
    )
    OR (public.is_webhook_system(NULL) AND "isPlatformAdmin" = false)
    OR public.is_platform_admin()
  );
CREATE POLICY user_delete ON public."User" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 61. Membership
CREATE POLICY membership_select ON public."Membership" FOR SELECT TO restronex_app
  USING (
    (
      "userId" = public.current_app_user_id()
      AND ("status" = 'ACTIVE' OR public.current_access_mode() = 'invitation_flow')
      AND public.is_active_tenant("tenantId")
    )
    OR public.is_tenant_member("tenantId")
    OR public.is_webhook_system("tenantId")
    OR public.is_platform_admin()
  );
CREATE POLICY membership_insert ON public."Membership" FOR INSERT TO restronex_app
  WITH CHECK (
    (public.is_tenant_owner("tenantId"))
    OR (public.is_tenant_admin("tenantId") AND "role" NOT IN ('OWNER', 'HEAD_OFFICE'))
    OR (public.current_access_mode() = 'invitation_flow' AND "userId" = public.current_app_user_id() AND "role" NOT IN ('OWNER', 'HEAD_OFFICE'))
    OR (public.current_access_mode() = 'signup_flow' AND "userId" = public.current_app_user_id())
    OR public.is_webhook_system("tenantId")
    OR public.is_platform_admin()
  );
CREATE POLICY membership_update ON public."Membership" FOR UPDATE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_webhook_system("tenantId") OR public.is_platform_admin())
  WITH CHECK (
    public.is_tenant_owner("tenantId")
    OR (public.is_tenant_admin("tenantId") AND "role" NOT IN ('OWNER', 'HEAD_OFFICE'))
    OR public.is_webhook_system("tenantId")
    OR public.is_platform_admin()
  );
CREATE POLICY membership_delete ON public."Membership" FOR DELETE TO restronex_app
  USING (public.is_tenant_owner("tenantId") OR public.is_webhook_system("tenantId") OR public.is_platform_admin());

-- 62. OutletMember (parent: Membership + Outlet belonging to same tenant)
CREATE POLICY outlet_member_select ON public."OutletMember" FOR SELECT TO restronex_app
  USING (public.can_access_membership("membershipId", false));
CREATE POLICY outlet_member_insert ON public."OutletMember" FOR INSERT TO restronex_app
  WITH CHECK (
    (public.can_access_membership("membershipId", true) OR public.current_access_mode() = 'invitation_flow')
    AND public.can_link_outlet_member("membershipId", "outletId")
  );
CREATE POLICY outlet_member_update ON public."OutletMember" FOR UPDATE TO restronex_app
  USING (public.can_access_membership("membershipId", true) OR public.can_access_self_membership_in_invite("membershipId"))
  WITH CHECK (public.can_access_membership("membershipId", true) OR public.can_access_self_membership_in_invite("membershipId"));
CREATE POLICY outlet_member_delete ON public."OutletMember" FOR DELETE TO restronex_app
  USING (public.can_access_membership("membershipId", true));

-- 63. StaffProfile (parent: Membership)
CREATE POLICY staff_profile_select ON public."StaffProfile" FOR SELECT TO restronex_app
  USING (public.can_access_membership("membershipId", false));
CREATE POLICY staff_profile_insert ON public."StaffProfile" FOR INSERT TO restronex_app
  WITH CHECK (public.can_access_membership("membershipId", true) OR public.current_access_mode() = 'invitation_flow');
CREATE POLICY staff_profile_update ON public."StaffProfile" FOR UPDATE TO restronex_app
  USING (public.can_access_membership("membershipId", true) OR public.can_access_self_membership_in_invite("membershipId"))
  WITH CHECK (public.can_access_membership("membershipId", true) OR public.can_access_self_membership_in_invite("membershipId"));
CREATE POLICY staff_profile_delete ON public."StaffProfile" FOR DELETE TO restronex_app
  USING (public.can_access_membership("membershipId", true));

-- 64. StaffInvitation
CREATE POLICY staff_inv_select ON public."StaffInvitation" FOR SELECT TO restronex_app
  USING (
    public.is_tenant_admin("tenantId")
    OR (
      public.current_app_user_id() IS NOT NULL
      AND pg_catalog.lower("email") = public.current_user_email()
    )
    OR (
      public.current_access_mode() = 'invitation_flow'
      AND NULLIF(pg_catalog.current_setting('app.current_invite_token_hash', true), '') IS NOT NULL
      AND "tokenHash" = NULLIF(pg_catalog.current_setting('app.current_invite_token_hash', true), '')
    )
    OR public.is_platform_admin()
  );
CREATE POLICY staff_inv_insert ON public."StaffInvitation" FOR INSERT TO restronex_app
  WITH CHECK (
    public.is_tenant_owner("tenantId")
    OR (public.is_tenant_admin("tenantId") AND pg_catalog.upper("role") NOT IN ('OWNER', 'HEAD_OFFICE'))
    OR public.is_platform_admin()
  );
CREATE POLICY staff_inv_update ON public."StaffInvitation" FOR UPDATE TO restronex_app
  USING (
    public.is_tenant_admin("tenantId")
    OR (
      public.current_access_mode() = 'invitation_flow'
      AND public.current_app_user_id() IS NOT NULL
      AND pg_catalog.lower("email") = public.current_user_email()
    )
    OR public.is_platform_admin()
  )
  WITH CHECK (
    public.is_tenant_admin("tenantId")
    OR (
      public.current_access_mode() = 'invitation_flow'
      AND public.current_app_user_id() IS NOT NULL
      AND pg_catalog.lower("email") = public.current_user_email()
    )
    OR public.is_platform_admin()
  );
CREATE POLICY staff_inv_delete ON public."StaffInvitation" FOR DELETE TO restronex_app
  USING (public.is_tenant_admin("tenantId") OR public.is_platform_admin());

-- =============================================================================
-- CLASS 4: PLATFORM-ADMIN & CONTROL CATALOG TABLES (6 Tables)
-- =============================================================================

-- 65. PlatformMfaCredential (strictly platform owner self + platform_admin mode)
CREATE POLICY platform_mfa_select ON public."PlatformMfaCredential" FOR SELECT TO restronex_app
  USING (public.is_platform_admin() AND "userId" = public.current_app_user_id());
CREATE POLICY platform_mfa_insert ON public."PlatformMfaCredential" FOR INSERT TO restronex_app
  WITH CHECK (public.is_platform_admin() AND "userId" = public.current_app_user_id());
CREATE POLICY platform_mfa_update ON public."PlatformMfaCredential" FOR UPDATE TO restronex_app
  USING (public.is_platform_admin() AND "userId" = public.current_app_user_id())
  WITH CHECK (public.is_platform_admin() AND "userId" = public.current_app_user_id());
CREATE POLICY platform_mfa_delete ON public."PlatformMfaCredential" FOR DELETE TO restronex_app
  USING (public.is_platform_admin() AND "userId" = public.current_app_user_id());

-- 66. DemoRequest (public lead submission INSERT only; reads strictly platform_admin)
CREATE POLICY demo_request_select ON public."DemoRequest" FOR SELECT TO restronex_app
  USING (public.is_platform_admin());
CREATE POLICY demo_request_insert ON public."DemoRequest" FOR INSERT TO restronex_app
  WITH CHECK (public.current_access_mode() = 'public_demo' OR public.is_platform_admin());
CREATE POLICY demo_request_update ON public."DemoRequest" FOR UPDATE TO restronex_app
  USING (public.is_platform_admin()) WITH CHECK (public.is_platform_admin());
CREATE POLICY demo_request_delete ON public."DemoRequest" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 67. SubscriptionPlan (public active pricing catalog read; writes platform_admin only)
CREATE POLICY sub_plan_select ON public."SubscriptionPlan" FOR SELECT TO restronex_app
  USING ("isActive" = true OR public.current_app_user_id() IS NOT NULL OR public.is_webhook_system(NULL) OR public.is_platform_admin());
CREATE POLICY sub_plan_insert ON public."SubscriptionPlan" FOR INSERT TO restronex_app
  WITH CHECK (public.is_platform_admin());
CREATE POLICY sub_plan_update ON public."SubscriptionPlan" FOR UPDATE TO restronex_app
  USING (public.is_platform_admin()) WITH CHECK (public.is_platform_admin());
CREATE POLICY sub_plan_delete ON public."SubscriptionPlan" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 68. MarketplaceService (catalog read; writes platform_admin only)
CREATE POLICY marketplace_svc_select ON public."MarketplaceService" FOR SELECT TO restronex_app
  USING (public.current_app_user_id() IS NOT NULL OR public.is_platform_admin());
CREATE POLICY marketplace_svc_insert ON public."MarketplaceService" FOR INSERT TO restronex_app
  WITH CHECK (public.is_platform_admin());
CREATE POLICY marketplace_svc_update ON public."MarketplaceService" FOR UPDATE TO restronex_app
  USING (public.is_platform_admin()) WITH CHECK (public.is_platform_admin());
CREATE POLICY marketplace_svc_delete ON public."MarketplaceService" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 69. PendingRegistration (self by email/clerkUserId/cookie registration ID OR platform_admin)
CREATE POLICY pending_reg_select ON public."PendingRegistration" FOR SELECT TO restronex_app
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
      AND NULLIF(pg_catalog.current_setting('app.current_registration_id', true), '') IS NOT NULL
      AND "id" = NULLIF(pg_catalog.current_setting('app.current_registration_id', true), '')
    )
  );
CREATE POLICY pending_reg_insert ON public."PendingRegistration" FOR INSERT TO restronex_app
  WITH CHECK (public.current_access_mode() = 'signup_flow' OR public.is_platform_admin());
CREATE POLICY pending_reg_update ON public."PendingRegistration" FOR UPDATE TO restronex_app
  USING (
    public.is_platform_admin()
    OR (
      public.current_access_mode() = 'signup_flow'
      AND (
        "id" = NULLIF(pg_catalog.current_setting('app.current_registration_id', true), '')
        OR (public.current_app_user_id() IS NOT NULL AND pg_catalog.lower("email") = public.current_user_email())
      )
    )
  )
  WITH CHECK (
    public.is_platform_admin()
    OR (
      public.current_access_mode() = 'signup_flow'
      AND (
        "id" = NULLIF(pg_catalog.current_setting('app.current_registration_id', true), '')
        OR (public.current_app_user_id() IS NOT NULL AND pg_catalog.lower("email") = public.current_user_email())
      )
    )
  );
CREATE POLICY pending_reg_delete ON public."PendingRegistration" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 70. SubscriptionPayment
CREATE POLICY sub_payment_select ON public."SubscriptionPayment" FOR SELECT TO restronex_app
  USING (
    ("tenantId" IS NOT NULL AND public.is_tenant_member("tenantId"))
    OR public.can_access_subscription("subscriptionId")
    OR public.is_webhook_system("tenantId")
    OR public.is_platform_admin()
  );
CREATE POLICY sub_payment_insert ON public."SubscriptionPayment" FOR INSERT TO restronex_app
  WITH CHECK (
    ("tenantId" IS NOT NULL AND public.is_tenant_owner("tenantId"))
    OR public.current_access_mode() = 'signup_flow'
    OR public.is_webhook_system("tenantId")
    OR public.is_platform_admin()
  );
CREATE POLICY sub_payment_update ON public."SubscriptionPayment" FOR UPDATE TO restronex_app
  USING (
    ("tenantId" IS NOT NULL AND public.is_tenant_owner("tenantId"))
    OR public.is_webhook_system("tenantId")
    OR public.is_platform_admin()
  )
  WITH CHECK (
    ("tenantId" IS NOT NULL AND public.is_tenant_owner("tenantId"))
    OR public.is_webhook_system("tenantId")
    OR public.is_platform_admin()
  );
CREATE POLICY sub_payment_delete ON public."SubscriptionPayment" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- =============================================================================
-- CLASS 5: PUBLIC-TOKEN-ACCESS TABLES (3 Tables)
-- =============================================================================

-- 71. Table (hardened: tenant + outlet OR exact verified qrToken only)
CREATE POLICY table_select ON public."Table" FOR SELECT TO restronex_app
  USING (
    (public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId"))
    OR public.is_qr_authorized("tenantId", "outletId", "id")
    OR public.is_webhook_system("tenantId")
    OR public.is_platform_admin()
  );
CREATE POLICY table_insert ON public."Table" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.current_access_mode() = 'webhook_system' OR public.is_platform_admin());
CREATE POLICY table_update ON public."Table" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_qr_authorized("tenantId", "outletId", "id") OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_qr_authorized("tenantId", "outletId", "id") OR public.is_platform_admin());
CREATE POLICY table_delete ON public."Table" FOR DELETE TO restronex_app
  USING ((public.is_tenant_owner("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());

-- 72. QrOrderingSession
CREATE POLICY qr_session_select ON public."QrOrderingSession" FOR SELECT TO restronex_app
  USING (
    (public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId"))
    OR public.is_qr_authorized("tenantId", "outletId", "tableId")
    OR (
      NULLIF(pg_catalog.current_setting('app.current_qr_session_token', true), '') IS NOT NULL
      AND "sessionToken" = NULLIF(pg_catalog.current_setting('app.current_qr_session_token', true), '')
    )
    OR public.is_platform_admin()
  );
CREATE POLICY qr_session_insert ON public."QrOrderingSession" FOR INSERT TO restronex_app
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_qr_authorized("tenantId", "outletId", "tableId") OR public.is_platform_admin());
CREATE POLICY qr_session_update ON public."QrOrderingSession" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_qr_authorized("tenantId", "outletId", "tableId") OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_qr_authorized("tenantId", "outletId", "tableId") OR public.is_platform_admin());
CREATE POLICY qr_session_delete ON public."QrOrderingSession" FOR DELETE TO restronex_app
  USING ((public.is_tenant_admin("tenantId") AND public.has_outlet_access("outletId")) OR public.is_platform_admin());

-- 73. InvoiceRecord (hardened: tenant + outlet OR non-revoked/non-expired matching publicToken)
CREATE POLICY invoice_record_select ON public."InvoiceRecord" FOR SELECT TO restronex_app
  USING (
    (public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId"))
    OR public.is_public_invoice_token_match("publicToken", "tokenRevoked", "tokenExpiresAt")
    OR public.is_cron_system("tenantId")
    OR public.is_platform_admin()
  );
CREATE POLICY invoice_record_insert ON public."InvoiceRecord" FOR INSERT TO restronex_app
  WITH CHECK (
    (public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId"))
    OR public.can_access_order("orderId", true)
    OR public.is_platform_admin()
  );
CREATE POLICY invoice_record_update ON public."InvoiceRecord" FOR UPDATE TO restronex_app
  USING ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_cron_system("tenantId") OR public.is_platform_admin())
  WITH CHECK ((public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId")) OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY invoice_record_delete ON public."InvoiceRecord" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- =============================================================================
-- CLASS 6: SYSTEM, AUDIT, RECONCILIATION & WEBHOOK TABLES (4 Tables)
-- =============================================================================

-- 74. AuditLog (append-only immutable audit ledger)
CREATE POLICY audit_log_select ON public."AuditLog" FOR SELECT TO restronex_app
  USING (
    ("tenantId" IS NOT NULL AND public.is_tenant_member("tenantId"))
    OR ("tenantId" IS NULL AND "userId" = public.current_app_user_id() AND "action" = 'USER_SIGNUP' AND public.current_access_mode() IN ('signup_flow', 'tenant_discovery'))
    OR public.is_webhook_system("tenantId")
    OR public.is_cron_system("tenantId")
    OR public.is_platform_admin()
  );
CREATE POLICY audit_log_insert ON public."AuditLog" FOR INSERT TO restronex_app
  WITH CHECK (
    ("tenantId" IS NOT NULL AND public.is_tenant_member("tenantId"))
    OR ("tenantId" IS NULL AND "userId" = public.current_app_user_id() AND public.current_access_mode() IN ('signup_flow', 'invitation_flow'))
    OR public.is_webhook_system("tenantId")
    OR public.is_cron_system("tenantId")
    OR public.is_platform_admin()
  );
CREATE POLICY audit_log_update ON public."AuditLog" FOR UPDATE TO restronex_app
  USING (false) WITH CHECK (false);
CREATE POLICY audit_log_delete ON public."AuditLog" FOR DELETE TO restronex_app
  USING (false);

-- 75. WebhookEvent (strictly webhook pipeline, checkout RAZORPAY_VERIFY idempotency, & platform_admin; never direct tenant browsing)
CREATE POLICY webhook_event_select ON public."WebhookEvent" FOR SELECT TO restronex_app
  USING (
    public.is_webhook_system("tenantId")
    OR public.is_webhook_lookup()
    OR (
      "provider" = 'RAZORPAY_VERIFY'
      AND (
        public.current_access_mode() = 'signup_flow'
        OR (public.current_access_mode() = 'tenant_member' AND "tenantId" IS NOT NULL AND public.is_tenant_owner("tenantId"))
      )
    )
    OR public.is_platform_admin()
  );
CREATE POLICY webhook_event_insert ON public."WebhookEvent" FOR INSERT TO restronex_app
  WITH CHECK (
    public.is_webhook_system("tenantId")
    OR (
      "provider" = 'RAZORPAY_VERIFY'
      AND (
        public.current_access_mode() = 'signup_flow'
        OR (public.current_access_mode() = 'tenant_member' AND "tenantId" IS NOT NULL AND public.is_tenant_owner("tenantId"))
      )
    )
    OR public.is_platform_admin()
  );
CREATE POLICY webhook_event_update ON public."WebhookEvent" FOR UPDATE TO restronex_app
  USING (
    public.is_webhook_system("tenantId")
    OR (
      "provider" = 'RAZORPAY_VERIFY'
      AND (
        public.current_access_mode() = 'signup_flow'
        OR (public.current_access_mode() = 'tenant_member' AND "tenantId" IS NOT NULL AND public.is_tenant_owner("tenantId"))
      )
    )
    OR public.is_platform_admin()
  )
  WITH CHECK (
    public.is_webhook_system("tenantId")
    OR (
      "provider" = 'RAZORPAY_VERIFY'
      AND (
        public.current_access_mode() = 'signup_flow'
        OR (public.current_access_mode() = 'tenant_member' AND "tenantId" IS NOT NULL AND public.is_tenant_owner("tenantId"))
      )
    )
    OR public.is_platform_admin()
  );
CREATE POLICY webhook_event_delete ON public."WebhookEvent" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 76. AggregatorWebhookEvent (tenant-scoped deliveries visible to tenant members; NULL tenantId hidden)
CREATE POLICY agg_webhook_evt_select ON public."AggregatorWebhookEvent" FOR SELECT TO restronex_app
  USING (("tenantId" IS NOT NULL AND public.is_tenant_member("tenantId")) OR public.is_webhook_system("tenantId") OR public.is_webhook_lookup() OR public.is_platform_admin());
CREATE POLICY agg_webhook_evt_insert ON public."AggregatorWebhookEvent" FOR INSERT TO restronex_app
  WITH CHECK (public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY agg_webhook_evt_update ON public."AggregatorWebhookEvent" FOR UPDATE TO restronex_app
  USING (public.is_webhook_system("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_webhook_system("tenantId") OR public.is_platform_admin());
CREATE POLICY agg_webhook_evt_delete ON public."AggregatorWebhookEvent" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

-- 77. PaymentReconciliationLog
CREATE POLICY pay_recon_log_select ON public."PaymentReconciliationLog" FOR SELECT TO restronex_app
  USING (("tenantId" IS NOT NULL AND public.is_tenant_member("tenantId")) OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY pay_recon_log_insert ON public."PaymentReconciliationLog" FOR INSERT TO restronex_app
  WITH CHECK (("tenantId" IS NOT NULL AND public.is_tenant_admin("tenantId")) OR public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY pay_recon_log_update ON public."PaymentReconciliationLog" FOR UPDATE TO restronex_app
  USING (public.is_cron_system("tenantId") OR public.is_platform_admin())
  WITH CHECK (public.is_cron_system("tenantId") OR public.is_platform_admin());
CREATE POLICY pay_recon_log_delete ON public."PaymentReconciliationLog" FOR DELETE TO restronex_app
  USING (public.is_platform_admin());

COMMIT;
