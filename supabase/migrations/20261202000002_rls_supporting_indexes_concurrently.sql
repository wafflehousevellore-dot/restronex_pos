-- =============================================================================
-- RestroNex Phase 2D-1 — RLS Supporting Indexes (Concurrent, Non-Transactional)
-- =============================================================================
-- IMPORTANT:
--   `CREATE INDEX CONCURRENTLY` cannot execute inside a transaction block.
--   Run this file outside `BEGIN; ... COMMIT;` (e.g., via `psql -f` or
--   Supabase CLI non-transactional migration execution).
--   Extracted verbatim in order from 20261202000001_comprehensive_rls_and_app_role.sql.
-- =============================================================================

CREATE INDEX CONCURRENTLY IF NOT EXISTS "AggregatorExceptionQueue_outletId_idx" ON public."AggregatorExceptionQueue"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AggregatorSyncJob_outletId_idx" ON public."AggregatorSyncJob"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AggregatorWebhookEvent_tenantId_idx" ON public."AggregatorWebhookEvent"("tenantId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AuditLog_userId_idx" ON public."AuditLog"("userId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "BulkSale_outletId_idx" ON public."BulkSale"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "CashierShift_tenantId_idx" ON public."CashierShift"("tenantId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "CustomerConsent_customerId_idx" ON public."CustomerConsent"("customerId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "CustomerMessageLog_outletId_idx" ON public."CustomerMessageLog"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Feedback_outletId_idx" ON public."Feedback"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "InventoryItem_outletId_idx" ON public."InventoryItem"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "InventoryItem_supplierId_idx" ON public."InventoryItem"("supplierId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "KitchenTicket_orderId_idx" ON public."KitchenTicket"("orderId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "LoyaltyTxn_customerId_idx" ON public."LoyaltyTxn"("customerId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Membership_outletId_idx" ON public."Membership"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MenuCategory_parentId_idx" ON public."MenuCategory"("parentId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MenuItem_categoryId_idx" ON public."MenuItem"("categoryId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MenuModifier_itemId_idx" ON public."MenuModifier"("itemId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MenuVariant_itemId_idx" ON public."MenuVariant"("itemId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Order_qrSessionId_idx" ON public."Order"("qrSessionId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "OrderItem_menuItemId_idx" ON public."OrderItem"("menuItemId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "OrderItemAddon_addonGroupId_idx" ON public."OrderItemAddon"("addonGroupId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "OrderItemAddon_addonOptionId_idx" ON public."OrderItemAddon"("addonOptionId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Payment_outletId_idx" ON public."Payment"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentAttempt_outletId_idx" ON public."PaymentAttempt"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PaymentAttempt_orderId_idx" ON public."PaymentAttempt"("orderId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PendingRegistration_tenantId_idx" ON public."PendingRegistration"("tenantId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PrintJob_orderId_idx" ON public."PrintJob"("orderId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PrintJob_printerId_idx" ON public."PrintJob"("printerId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PrinterDevice_outletId_idx" ON public."PrinterDevice"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PrinterRoutingRule_tenantId_idx" ON public."PrinterRoutingRule"("tenantId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PrinterRoutingRule_printerId_idx" ON public."PrinterRoutingRule"("printerId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ProductAddonGroup_outletId_idx" ON public."ProductAddonGroup"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PurchaseOrder_outletId_idx" ON public."PurchaseOrder"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PurchaseOrder_supplierId_idx" ON public."PurchaseOrder"("supplierId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "QrOrderingSession_outletId_idx" ON public."QrOrderingSession"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "QrOrderingSession_tableId_idx" ON public."QrOrderingSession"("tableId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "RecipeIngredient_inventoryItemId_idx" ON public."RecipeIngredient"("inventoryItemId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StaffInvitation_outletId_idx" ON public."StaffInvitation"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StockMovement_userId_idx" ON public."StockMovement"("userId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StockTransfer_fromOutletId_idx" ON public."StockTransfer"("fromOutletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StockTransfer_toOutletId_idx" ON public."StockTransfer"("toOutletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Subscription_planId_idx" ON public."Subscription"("planId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "SubscriptionPayment_tenantId_idx" ON public."SubscriptionPayment"("tenantId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "SupplierPrice_supplierId_idx" ON public."SupplierPrice"("supplierId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "WhatsAppDeliveryLog_outletId_idx" ON public."WhatsAppDeliveryLog"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "WhatsAppDeliveryLog_orderId_idx" ON public."WhatsAppDeliveryLog"("orderId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "WhatsAppMessageQueue_outletId_idx" ON public."WhatsAppMessageQueue"("outletId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "WhatsAppMessageQueue_orderId_idx" ON public."WhatsAppMessageQueue"("orderId");
