-- Undo for supabase/migrations/20261224120000_subscription_lifecycle.sql.
-- Put the previous app release back first. The new columns stay: they are harmless and hold delivery history.
-- The old unique index can only return if no reminder was saved for a second period; it is not needed for
-- the old release to run, so it is left out on purpose.
BEGIN;
DROP TABLE IF EXISTS public."TenantDeletionReview";
DROP TABLE IF EXISTS public."BackgroundJobRun";
COMMIT;
