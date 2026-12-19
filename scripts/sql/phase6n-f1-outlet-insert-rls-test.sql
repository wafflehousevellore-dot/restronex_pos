-- Phase 6N F-1 clone acceptance test: Outlet INSERT RBAC under RLS.
-- Run CONNECTED AS restronex_app_login (NOBYPASSRLS) against an isolated restore.
-- Everything runs in one transaction and is ROLLED BACK; no data is kept.
-- Each case prints: case | EXPECT | RESULT  (RESULT = ALLOWED or DENIED:<sqlstate>)
\set ON_ERROR_STOP on
\pset footer off
BEGIN;

SELECT current_user AS connected_as,
       (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypassrls;

CREATE TEMP TABLE _r (n int, case_name text, expect text, result text) ON COMMIT DROP;

-- Fixtures from the restored backup (no synthetic rows):
--   T1 = cmwg4d7d4000008jyvbext4pu   OWNER cmvyojuek000008jun5sc8teg, OUTLET_MANAGER cmw1z8m9v000008l2sdne5klg (no outlet)
--   T2 = cmw8zida7000307l20mby1nzm   OWNER cmw8zicxk000007l252p3n9v7

DO $t$
DECLARE
  c record;
  v_res text;
  v_id text;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      (1, 'OWNER T1 inserts into T1',                         'cmvyojuek000008jun5sc8teg', 'cmwg4d7d4000008jyvbext4pu', 'cmwg4d7d4000008jyvbext4pu', 'ALLOWED', false),
      (2, 'OWNER T1 inserts into T1 with RETURNING',          'cmvyojuek000008jun5sc8teg', 'cmwg4d7d4000008jyvbext4pu', 'cmwg4d7d4000008jyvbext4pu', 'ALLOWED', true),
      (3, 'OUTLET_MANAGER T1 inserts into T1',                'cmw1z8m9v000008l2sdne5klg', 'cmwg4d7d4000008jyvbext4pu', 'cmwg4d7d4000008jyvbext4pu', 'DENIED',  false),
      (4, 'OWNER T1 (ctx T1) inserts row for T2',             'cmvyojuek000008jun5sc8teg', 'cmwg4d7d4000008jyvbext4pu', 'cmw8zida7000307l20mby1nzm', 'DENIED',  false),
      (5, 'OWNER T1 (ctx T2, not member) inserts into T2',    'cmvyojuek000008jun5sc8teg', 'cmw8zida7000307l20mby1nzm', 'cmw8zida7000307l20mby1nzm', 'DENIED',  false),
      (6, 'OUTLET_MANAGER T1 (ctx T2) inserts into T2',       'cmw1z8m9v000008l2sdne5klg', 'cmw8zida7000307l20mby1nzm', 'cmw8zida7000307l20mby1nzm', 'DENIED',  false),
      (7, 'OWNER T2 inserts into T2',                         'cmw8zicxk000007l252p3n9v7', 'cmw8zida7000307l20mby1nzm', 'cmw8zida7000307l20mby1nzm', 'ALLOWED', false),
      (8, 'OWNER T2 (ctx T2) inserts row for T1',             'cmw8zicxk000007l252p3n9v7', 'cmw8zida7000307l20mby1nzm', 'cmwg4d7d4000008jyvbext4pu', 'DENIED',  false),
      (9, 'No user context inserts into T1',                  '',                          'cmwg4d7d4000008jyvbext4pu', 'cmwg4d7d4000008jyvbext4pu', 'DENIED',  false),
      (10,'OWNER T1 with no tenant context inserts into T1',  'cmvyojuek000008jun5sc8teg', '',                          'cmwg4d7d4000008jyvbext4pu', 'DENIED',  false)
    ) AS v(n, case_name, uid, ctx_tenant, row_tenant, expect, use_returning)
  LOOP
    PERFORM set_config('app.current_user_id', c.uid, true);
    PERFORM set_config('app.current_tenant_id', c.ctx_tenant, true);
    PERFORM set_config('app.access_mode', 'tenant_member', true);
    PERFORM set_config('app.current_outlet_id', '', true);
    BEGIN
      IF c.use_returning THEN
        INSERT INTO public."Outlet" ("id","tenantId","name","slug","address","city","phone","updatedAt")
        VALUES ('f1test_' || c.n, c.row_tenant, 'F1 test ' || c.n, 'f1-test-' || c.n, 'x', 'x', 'x', now())
        RETURNING "id" INTO v_id;
      ELSE
        INSERT INTO public."Outlet" ("id","tenantId","name","slug","address","city","phone","updatedAt")
        VALUES ('f1test_' || c.n, c.row_tenant, 'F1 test ' || c.n, 'f1-test-' || c.n, 'x', 'x', 'x', now());
      END IF;
      v_res := 'ALLOWED';
    EXCEPTION WHEN OTHERS THEN
      v_res := 'DENIED:' || SQLSTATE;
    END;
    INSERT INTO _r VALUES (c.n, c.case_name, c.expect, v_res);
  END LOOP;
END
$t$;

-- Regression guard: is_tenant_admin is unchanged for OUTLET_MANAGER (other policies keep behaviour).
SELECT set_config('app.current_user_id', 'cmw1z8m9v000008l2sdne5klg', true),
       set_config('app.current_tenant_id', 'cmwg4d7d4000008jyvbext4pu', true) \gset _
INSERT INTO _r SELECT 11, 'is_tenant_admin(T1) still true for OUTLET_MANAGER', 'true',
  public.is_tenant_admin('cmwg4d7d4000008jyvbext4pu')::text;

SELECT n AS "#", case_name, expect, result,
       CASE WHEN result = expect OR result LIKE expect || ':%' THEN 'PASS' ELSE 'FAIL' END AS verdict
FROM _r ORDER BY n;

ROLLBACK;
