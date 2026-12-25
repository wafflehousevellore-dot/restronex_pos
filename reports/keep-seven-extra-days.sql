-- Release step 5b for 45f0ed7: run after the lifecycle migration and BEFORE the new app version.
-- Two live plans were sold when every plan had 7 extra days, but those days were never saved with them.
-- The live version assumes them; the new one does not. This saves them, so nothing changes for these two.
-- Only these two restaurants, only plans without saved days. Safe to run twice. New payments follow the new rule.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
DECLARE n int;
BEGIN
  UPDATE public."Subscription"
     SET "gracePeriodEndsAt" = "currentPeriodEnd" + interval '7 days'
   WHERE "tenantId" IN ('cmwg4d7d4000008jyvbext4pu', 'cmw8zida7000307l20mby1nzm')
     AND status = 'ACTIVE' AND NOT "cancelAtPeriodEnd" AND "gracePeriodEndsAt" IS NULL
     AND EXISTS (SELECT 1 FROM public."SubscriptionPayment" p WHERE p."subscriptionId" = "Subscription".id AND p.status = 'COMPLETED');
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 2 THEN RAISE EXCEPTION 'expected at most 2 plans, got %; nothing was changed', n; END IF;
  RAISE NOTICE 'plans changed: %', n;
END $$;
SELECT "tenantId", status, "currentPeriodEnd", "gracePeriodEndsAt" FROM public."Subscription"
 WHERE "tenantId" IN ('cmwg4d7d4000008jyvbext4pu', 'cmw8zida7000307l20mby1nzm') ORDER BY "currentPeriodEnd";
COMMIT;
