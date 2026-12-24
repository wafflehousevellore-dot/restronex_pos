-- Speed only: which rows each user can see does not change.
-- The access checks ran again for every row (about 1-2 ms each). The new first
-- branch works out the user's restaurant and outlets once per query. It only
-- matches rows the original rule already allows, and that rule is kept in full.

CREATE OR REPLACE FUNCTION public.accessible_outlet_ids()
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  SELECT CASE WHEN public.is_tenant_member(public.current_tenant_context_id()) THEN
    COALESCE((SELECT pg_catalog.array_agg(o."id") FROM public."Outlet" o
      WHERE o."tenantId" = public.current_tenant_context_id()
        AND public.has_outlet_access(o."id")), '{}'::text[])
    ELSE '{}'::text[] END;
$$;
REVOKE ALL ON FUNCTION public.accessible_outlet_ids() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accessible_outlet_ids() TO restronex_app;

ALTER POLICY order_select ON public."Order" USING (
  ("tenantId" = (SELECT public.current_tenant_context_id()) AND "outletId" = ANY ((SELECT public.accessible_outlet_ids())::text[]))
  OR (public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId"))
  OR ("tableId" IS NOT NULL AND public.is_qr_authorized("tenantId", "outletId", "tableId"))
  OR public.is_public_invoice_order(id) OR public.is_webhook_system("tenantId") OR public.is_webhook_lookup()
  OR public.is_cron_system("tenantId") OR public.is_platform_admin());

ALTER POLICY kitchen_ticket_select ON public."KitchenTicket" USING (
  ("tenantId" = (SELECT public.current_tenant_context_id()) AND "outletId" = ANY ((SELECT public.accessible_outlet_ids())::text[]))
  OR (public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId"))
  OR public.can_access_order("orderId", false) OR public.is_platform_admin());

ALTER POLICY print_job_select ON public."PrintJob" USING (
  ("tenantId" = (SELECT public.current_tenant_context_id()) AND "outletId" = ANY ((SELECT public.accessible_outlet_ids())::text[]))
  OR (public.is_tenant_member("tenantId") AND public.has_outlet_access("outletId"))
  OR ("orderId" IS NOT NULL AND public.can_access_order("orderId", false))
  OR public.is_cron_system("tenantId") OR public.is_cron_scheduler() OR public.is_platform_admin());

ALTER POLICY order_item_select ON public."OrderItem" USING (
  EXISTS (SELECT 1 FROM public."Order" o WHERE o."id" = "OrderItem"."orderId"
    AND o."tenantId" = (SELECT public.current_tenant_context_id())
    AND o."outletId" = ANY ((SELECT public.accessible_outlet_ids())::text[]))
  OR public.can_access_order("orderId", false));

ALTER POLICY payment_select ON public."Payment" USING (
  ("tenantId" = (SELECT public.current_tenant_context_id()) AND "outletId" = ANY ((SELECT public.accessible_outlet_ids())::text[]))
  OR public.can_access_order("orderId", false)
  OR ("tenantId" IS NOT NULL AND public.is_tenant_member("tenantId") AND ("outletId" IS NULL OR public.has_outlet_access("outletId")))
  OR public.is_webhook_system("tenantId") OR public.is_webhook_lookup() OR public.is_platform_admin());
