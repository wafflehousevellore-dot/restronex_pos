-- =============================================================================
-- RestroNex Phase 2D-1 — Restricted Login Role & Default Privileges
-- =============================================================================
-- Purpose:
--   1. Keep `restronex_app` strictly NOLOGIN + NOBYPASSRLS (policy-bearing group role).
--   2. Provision `restronex_app_login` with LOGIN, NOBYPASSRLS, NOSUPERUSER,
--      NOCREATEDB, NOCREATEROLE, NOREPLICATION, INHERIT.
--   3. Grant membership in `restronex_app` to `restronex_app_login`.
--   4. Configure least-privilege default privileges for future schema objects
--      created by `postgres` in `public`.
--
-- Password Security:
--   No password is stored in this migration. After applying this file on the
--   target Supabase project, set the password out-of-band via a secure session:
--     ALTER ROLE restronex_app_login WITH PASSWORD '<generated-secret>';
-- =============================================================================

BEGIN;

-- Ensure policy role exists and remains NOLOGIN, NOBYPASSRLS, NOSUPERUSER
DO $$
DECLARE
  v_role record;
BEGIN
  SELECT rolcanlogin, rolbypassrls, rolsuper
  INTO v_role
  FROM pg_catalog.pg_roles
  WHERE rolname = 'restronex_app';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Required role restronex_app does not exist';
  END IF;

  IF v_role.rolcanlogin OR v_role.rolbypassrls OR v_role.rolsuper THEN
    RAISE EXCEPTION 'Role restronex_app has unsafe attributes (login=%, bypassrls=%, super=%)',
      v_role.rolcanlogin, v_role.rolbypassrls, v_role.rolsuper;
  END IF;
END
$$;

-- Provision restricted login role for Supavisor / PgBouncer connections
DO $$
DECLARE
  v_login record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'restronex_app_login') THEN
    CREATE ROLE restronex_app_login
      LOGIN
      INHERIT
      NOBYPASSRLS
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOREPLICATION;
  ELSE
    ALTER ROLE restronex_app_login
      LOGIN
      INHERIT
      NOCREATEDB
      NOCREATEROLE;

    SELECT rolbypassrls, rolsuper
    INTO v_login
    FROM pg_catalog.pg_roles
    WHERE rolname = 'restronex_app_login';

    IF v_login.rolbypassrls OR v_login.rolsuper THEN
      RAISE EXCEPTION 'Role restronex_app_login has unsafe attributes (bypassrls=%, super=%)',
        v_login.rolbypassrls, v_login.rolsuper;
    END IF;
  END IF;
END
$$;

-- Inherit all table, sequence, function, and RLS policy privileges from restronex_app
GRANT restronex_app TO restronex_app_login;
GRANT USAGE ON SCHEMA public TO restronex_app_login;

-- Default privileges for future tables/sequences/functions created by postgres in public.
-- Note: Future RLS-helper functions must still receive explicit GRANT EXECUTE TO restronex_app
-- rather than granting EXECUTE to PUBLIC.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO restronex_app;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO restronex_app;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

COMMIT;
