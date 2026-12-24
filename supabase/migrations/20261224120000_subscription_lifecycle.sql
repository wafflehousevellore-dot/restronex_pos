-- Subscription lifecycle: reminders per billing period, email delivery tracking, deletion review
-- queue and a record of scheduled job runs.
--
-- Backward compatible: only adds columns, tables, indexes and policies. The one index that is replaced
-- becomes less strict (it now also contains the period), so the release before this one keeps working:
-- its rows have no period, and NULLS NOT DISTINCT keeps them unique exactly as before.
-- Undo: reports/subscription-lifecycle-rollback.sql
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public."SubscriptionNotification"
  ADD COLUMN IF NOT EXISTS "periodEnd" timestamp(3),
  ADD COLUMN IF NOT EXISTS "attempts" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "nextRetryAt" timestamp(3),
  ADD COLUMN IF NOT EXISTS "lastError" text,
  ADD COLUMN IF NOT EXISTS "providerMessageId" text,
  ADD COLUMN IF NOT EXISTS "deliveredAt" timestamp(3);

CREATE UNIQUE INDEX IF NOT EXISTS "SubscriptionNotification_period_checkpoint_key"
  ON public."SubscriptionNotification" ("subscriptionId", "periodEnd", "daysBefore", "channel") NULLS NOT DISTINCT;
DROP INDEX IF EXISTS public."SubscriptionNotification_subscriptionId_daysBefore_channel_key";
CREATE INDEX IF NOT EXISTS "SubscriptionNotification_providerMessageId_idx"
  ON public."SubscriptionNotification" ("providerMessageId");

-- The webhook and the reconciliation job both look payments up by order number
CREATE INDEX IF NOT EXISTS "SubscriptionPayment_razorpayOrderId_idx"
  ON public."SubscriptionPayment" ("razorpayOrderId");

-- No foreign key to Tenant on purpose: the record of what was removed, when and by whom must outlive it.
CREATE TABLE IF NOT EXISTS public."TenantDeletionReview" (
  "id" text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "tenantName" text NOT NULL,
  "subscriptionId" text NOT NULL,
  "status" text NOT NULL DEFAULT 'ELIGIBLE'
    CHECK ("status" IN ('ELIGIBLE','ON_HOLD','APPROVED','CANCELLED','PURGED')),
  "expiredAt" timestamp(3) NOT NULL,
  "retentionEndsAt" timestamp(3) NOT NULL,
  "eligibleAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedBy" text,
  "reviewedAt" timestamp(3),
  "purgeAfter" timestamp(3),
  "backupReference" text,
  "note" text,
  "purgedAt" timestamp(3),
  "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "TenantDeletionReview_open_key"
  ON public."TenantDeletionReview" ("tenantId") WHERE "status" IN ('ELIGIBLE','ON_HOLD','APPROVED');
CREATE INDEX IF NOT EXISTS "TenantDeletionReview_status_idx" ON public."TenantDeletionReview" ("status", "eligibleAt");

CREATE TABLE IF NOT EXISTS public."BackgroundJobRun" (
  "id" text PRIMARY KEY,
  "job" text NOT NULL,
  "status" text NOT NULL,
  "startedAt" timestamp(3) NOT NULL,
  "finishedAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "summaryJson" text,
  "error" text
);
CREATE INDEX IF NOT EXISTS "BackgroundJobRun_job_startedAt_idx" ON public."BackgroundJobRun" ("job", "startedAt" DESC);

ALTER TABLE public."TenantDeletionReview" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."TenantDeletionReview" FORCE ROW LEVEL SECURITY;
ALTER TABLE public."BackgroundJobRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."BackgroundJobRun" FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public."TenantDeletionReview", public."BackgroundJobRun" FROM PUBLIC, anon, authenticated, restronex_app;
GRANT SELECT, INSERT, UPDATE ON public."TenantDeletionReview" TO restronex_app;
GRANT SELECT, INSERT ON public."BackgroundJobRun" TO restronex_app;

DROP POLICY IF EXISTS deletion_review_select ON public."TenantDeletionReview";
CREATE POLICY deletion_review_select ON public."TenantDeletionReview" FOR SELECT USING (
  public.is_platform_admin() OR public.is_cron_system("tenantId")
  OR public.is_webhook_system("tenantId") OR public.is_tenant_owner("tenantId"));
DROP POLICY IF EXISTS deletion_review_insert ON public."TenantDeletionReview";
CREATE POLICY deletion_review_insert ON public."TenantDeletionReview" FOR INSERT WITH CHECK (
  public.is_cron_system("tenantId") AND "status" = 'ELIGIBLE');
-- A renewal may only ever close the review. Holding and approving belong to the platform owner.
DROP POLICY IF EXISTS deletion_review_update ON public."TenantDeletionReview";
CREATE POLICY deletion_review_update ON public."TenantDeletionReview" FOR UPDATE USING (
  public.is_platform_admin() OR public.is_cron_system("tenantId")
  OR public.is_webhook_system("tenantId") OR public.is_tenant_owner("tenantId"))
  WITH CHECK (
    (public.is_platform_admin() AND "status" <> 'PURGED')
    OR ("status" = 'CANCELLED' AND (public.is_cron_system("tenantId")
      OR public.is_webhook_system("tenantId") OR public.is_tenant_owner("tenantId"))));

DROP POLICY IF EXISTS job_run_select ON public."BackgroundJobRun";
CREATE POLICY job_run_select ON public."BackgroundJobRun" FOR SELECT USING (public.is_platform_admin());
DROP POLICY IF EXISTS job_run_insert ON public."BackgroundJobRun";
CREATE POLICY job_run_insert ON public."BackgroundJobRun" FOR INSERT WITH CHECK (public.is_cron_scheduler());

COMMIT;
