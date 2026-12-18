-- =============================================================================
-- RestroNex Blocker 3 Remediation: Fix Outlet INSERT ... RETURNING * under RLS
-- =============================================================================
-- Root cause:
--   `tx.outlet.create(...)` compiles to `INSERT INTO public."Outlet" ... RETURNING *`.
--   PostgreSQL evaluates both `outlet_insert` (WITH CHECK) and `outlet_select`
--   (USING) against the candidate inserted row. The previous `outlet_select`
--   policy invoked `public.has_outlet_access("id")`, a `STABLE` function that
--   queries `FROM public."Outlet" o WHERE o."id" = p_outlet_id`. Because `STABLE`
--   functions execute in the statement-start snapshot, the uncommitted inserted
--   row is not yet visible inside `"Outlet"`, causing ERROR 42501 on every
--   authenticated `tx.outlet.create()` (including `POST /api/outlets`).
--
-- Fix:
--   1. Introduce `public.can_access_outlet_row(p_outlet_id, p_tenant_id, p_status)`
--      which evaluates the exact same tenant/membership/OutletMember authorization
--      rules using the candidate row's columns directly against `Tenant`,
--      `Membership`, and `OutletMember` without re-querying `"Outlet"`.
--   2. Update `outlet_select` to call `public.can_access_outlet_row("id", "tenantId", "status")`
--      and allow `signup_flow` only when scoped strictly to `current_tenant_context_id()`.
--   3. Keep `public.has_outlet_access(p_outlet_id)` unchanged for all child tables.
--   4. Keep FORCE ROW LEVEL SECURITY, NOBYPASSRLS, and strict least-privilege grants.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.can_access_outlet_row(
  p_outlet_id text,
  p_tenant_id text,
  p_status text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT p_outlet_id IS NOT NULL
    AND p_tenant_id IS NOT NULL
    AND public.current_app_user_id() IS NOT NULL
    AND public.current_tenant_context_id() IS NOT NULL
    AND p_tenant_id = public.current_tenant_context_id()
    AND (
      public.current_outlet_context_id() IS NULL
      OR public.current_outlet_context_id() = p_outlet_id
    )
    AND EXISTS (
      SELECT 1
      FROM public."Tenant" t
      JOIN public."Membership" m ON m."tenantId" = t."id"
      WHERE t."id" = p_tenant_id
        AND t."status" = 'ACTIVE'
        AND m."tenantId" = p_tenant_id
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
          OR (
            p_status = 'ACTIVE'
            AND (
              m."outletId" = p_outlet_id
              OR EXISTS (
                SELECT 1
                FROM public."OutletMember" om
                WHERE om."membershipId" = m."id"
                  AND om."outletId" = p_outlet_id
                  AND om."status" = 'ACTIVE'
              )
            )
          )
        )
    );
$$;

REVOKE ALL ON FUNCTION public.can_access_outlet_row(text, text, text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.can_access_outlet_row(text, text, text) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.can_access_outlet_row(text, text, text) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.can_access_outlet_row(text, text, text) TO service_role;
  END IF;
END
$$;
GRANT EXECUTE ON FUNCTION public.can_access_outlet_row(text, text, text) TO restronex_app;

DROP POLICY IF EXISTS outlet_select ON public."Outlet";
CREATE POLICY outlet_select ON public."Outlet" FOR SELECT TO restronex_app
  USING (
    (public.is_tenant_member("tenantId") AND public.can_access_outlet_row("id", "tenantId", "status"))
    OR public.is_outlet_discoverable("id", "tenantId")
    OR public.is_invitation_outlet("id", "tenantId")
    OR (public.current_access_mode() = 'signup_flow' AND public.current_tenant_context_id() = "tenantId")
    OR public.is_qr_authorized("tenantId", "id", NULL)
    OR public.is_webhook_system("tenantId")
    OR public.is_public_invoice_scope("tenantId", "id")
    OR public.is_platform_admin()
  );

COMMIT;
