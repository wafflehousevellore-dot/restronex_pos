-- =============================================================================
-- RestroNex Phase 6N / Finding F-1: Outlet INSERT RBAC parity with the API
-- =============================================================================
-- Finding:
--   `public.is_tenant_admin(text)` accepts the roles
--   OWNER, MANAGER, HEAD_OFFICE, ORG_ADMIN, OUTLET_MANAGER. The `outlet_insert`
--   policy on public."Outlet" used
--     is_tenant_member("tenantId") AND is_tenant_admin("tenantId")
--   so an OUTLET_MANAGER (or MANAGER / ORG_ADMIN) with an ACTIVE membership
--   could INSERT new outlets at the database layer, even with no outlet
--   assignment. The application already forbids this: `POST /api/outlets`
--   requires roles ["OWNER", "HEAD_OFFICE"], and every other tenant_member
--   outlet-insert path (onboarding step 3, checkout/auth default-outlet heal)
--   runs only for an OWNER membership.
--
-- Fix:
--   1. Add `public.can_create_outlet(p_tenant_id)`: same tenant-context,
--      ACTIVE-membership and ACTIVE-tenant checks as `is_tenant_admin`, but the
--      role list is limited to ('OWNER', 'HEAD_OFFICE').
--   2. Recreate ONLY `outlet_insert` to use it. The signup_flow/webhook_system
--      and platform-admin branches are unchanged.
--   3. `is_tenant_admin` and its ~75 other policy callers are NOT changed.
--   4. FORCE ROW LEVEL SECURITY and NOBYPASSRLS are not touched.
--
-- Rollback (restores the pre-6N policy exactly; run as postgres):
--   BEGIN;
--   DROP POLICY IF EXISTS outlet_insert ON public."Outlet";
--   CREATE POLICY outlet_insert ON public."Outlet" FOR INSERT TO restronex_app
--     WITH CHECK (
--       (public.is_tenant_member("tenantId") AND public.is_tenant_admin("tenantId"))
--       OR public.current_access_mode() IN ('signup_flow', 'webhook_system')
--       OR public.is_platform_admin()
--     );
--   DROP FUNCTION IF EXISTS public.can_create_outlet(text);
--   COMMIT;
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.can_create_outlet(p_tenant_id text)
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
        AND m."role" IN ('OWNER', 'HEAD_OFFICE')
    );
$$;

ALTER FUNCTION public.can_create_outlet(text) OWNER TO postgres;

COMMENT ON FUNCTION public.can_create_outlet(text) IS
  'Phase 6N F-1: true only for an ACTIVE OWNER/HEAD_OFFICE membership in the current tenant context of an ACTIVE tenant. Used only by outlet_insert; mirrors POST /api/outlets roles.';

REVOKE ALL ON FUNCTION public.can_create_outlet(text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.can_create_outlet(text) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.can_create_outlet(text) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.can_create_outlet(text) TO service_role;
  END IF;
END
$$;
GRANT EXECUTE ON FUNCTION public.can_create_outlet(text) TO restronex_app;

DROP POLICY IF EXISTS outlet_insert ON public."Outlet";
CREATE POLICY outlet_insert ON public."Outlet" FOR INSERT TO restronex_app
  WITH CHECK (
    (public.is_tenant_member("tenantId") AND public.can_create_outlet("tenantId"))
    OR public.current_access_mode() IN ('signup_flow', 'webhook_system')
    OR public.is_platform_admin()
  );

COMMIT;
