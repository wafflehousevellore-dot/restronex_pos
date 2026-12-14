-- Phase 56 — Critical Security Remediation (C2, C6)
--
-- This migration is additive and idempotent. It does NOT rewrite or delete
-- tenant/customer rows. Legacy password-hash migration and audit-log scrubbing
-- are performed by the separately-reviewed script
-- `scripts/phase56-migrate-legacy-password-hashes.ts` (dry-run by default).
--
-- Owner action required: apply with `supabase db push` (or `prisma migrate deploy`)
-- using an authorised migration role. Do not run on production without a backup.

BEGIN;

-- ---------------------------------------------------------------------------
-- C2: dedicated password hash column.
--
-- Historically bcrypt hashes were stored in `User.clerkId` (a bcrypt prefix)
-- and in `AuditLog.metadataJson.pwHash`. `User.clerkId` must only ever hold a
-- real Clerk user id, and audit metadata must never contain credential material.
-- ---------------------------------------------------------------------------
ALTER TABLE public."User" ADD COLUMN IF NOT EXISTS "passwordHash" TEXT;

-- ---------------------------------------------------------------------------
-- C6: distributed fixed-window rate-limit buckets.
--
-- Lives in a dedicated `security` schema (not `public`) because it contains no
-- tenant data and must be reachable from unauthenticated abuse-sensitive
-- endpoints. Keys are SHA-256 hashes of IP/identity, never raw addresses.
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS security;

CREATE TABLE IF NOT EXISTS security.rate_limit_bucket (
  "bucketKey" text PRIMARY KEY,
  "count" integer NOT NULL DEFAULT 1,
  "resetAt" timestamptz NOT NULL,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rate_limit_bucket_reset_at_idx
  ON security.rate_limit_bucket ("resetAt");

REVOKE ALL ON SCHEMA security FROM PUBLIC;
GRANT USAGE ON SCHEMA security TO restronex_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON security.rate_limit_bucket TO restronex_app;

COMMENT ON TABLE security.rate_limit_bucket IS
  'Phase 56 distributed fixed-window rate limiting. Keys are SHA-256 hashes; no PII.';

COMMIT;
