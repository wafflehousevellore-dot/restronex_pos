-- Puts back the five original access rules replaced by supabase/migrations/20261224000001_rls_fast_path.sql
BEGIN;
DROP POLICY order_select ON public."Order";
CREATE POLICY "order_select" ON "public"."Order" FOR SELECT TO "restronex_app" USING ((("public"."is_tenant_member"("tenantId") AND "public"."has_outlet_access"("outletId")) OR (("tableId" IS NOT NULL) AND "public"."is_qr_authorized"("tenantId", "outletId", "tableId")) OR "public"."is_public_invoice_order"("id") OR "public"."is_webhook_system"("tenantId") OR "public"."is_webhook_lookup"() OR "public"."is_cron_system"("tenantId") OR "public"."is_platform_admin"()));
DROP POLICY kitchen_ticket_select ON public."KitchenTicket";
CREATE POLICY "kitchen_ticket_select" ON "public"."KitchenTicket" FOR SELECT TO "restronex_app" USING ((("public"."is_tenant_member"("tenantId") AND "public"."has_outlet_access"("outletId")) OR "public"."can_access_order"("orderId", false) OR "public"."is_platform_admin"()));
DROP POLICY print_job_select ON public."PrintJob";
CREATE POLICY "print_job_select" ON "public"."PrintJob" FOR SELECT TO "restronex_app" USING ((("public"."is_tenant_member"("tenantId") AND "public"."has_outlet_access"("outletId")) OR (("orderId" IS NOT NULL) AND "public"."can_access_order"("orderId", false)) OR "public"."is_cron_system"("tenantId") OR "public"."is_cron_scheduler"() OR "public"."is_platform_admin"()));
DROP POLICY order_item_select ON public."OrderItem";
CREATE POLICY "order_item_select" ON "public"."OrderItem" FOR SELECT TO "restronex_app" USING ("public"."can_access_order"("orderId", false));
DROP POLICY payment_select ON public."Payment";
CREATE POLICY "payment_select" ON "public"."Payment" FOR SELECT TO "restronex_app" USING (("public"."can_access_order"("orderId", false) OR (("tenantId" IS NOT NULL) AND "public"."is_tenant_member"("tenantId") AND (("outletId" IS NULL) OR "public"."has_outlet_access"("outletId"))) OR "public"."is_webhook_system"("tenantId") OR "public"."is_webhook_lookup"() OR "public"."is_platform_admin"()));
COMMIT;
