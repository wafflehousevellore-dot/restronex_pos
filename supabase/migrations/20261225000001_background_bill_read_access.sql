-- Bills for orders paid online are made by the background job (access mode cron_system), which could
-- read the order and invoice but not the outlet, table or tax rate that the bill has to show.
-- Read only, and only for the restaurant the job is running for.
-- Undo: DROP POLICY outlet_cron_select ON public."Outlet"; and the same for the other two.
BEGIN;

DROP POLICY IF EXISTS outlet_cron_select ON public."Outlet";
CREATE POLICY outlet_cron_select ON public."Outlet" FOR SELECT TO restronex_app
  USING (public.is_cron_system("tenantId"));

DROP POLICY IF EXISTS table_cron_select ON public."Table";
CREATE POLICY table_cron_select ON public."Table" FOR SELECT TO restronex_app
  USING (public.is_cron_system("tenantId"));

DROP POLICY IF EXISTS tax_config_cron_select ON public."TaxConfig";
CREATE POLICY tax_config_cron_select ON public."TaxConfig" FOR SELECT TO restronex_app
  USING (public.is_cron_system("tenantId"));

COMMIT;
