# Phase 6N — F-1: Outlet INSERT RBAC (OUTLET_MANAGER can insert outlets at the DB layer)

**Status:** Migration written and verified on an isolated clone. **Not applied to Staging or Production.** Applying it needs explicit owner approval.
**Date:** 2026-12-19
**Severity:** Medium (defence-in-depth gap; the API already blocks it). It predates 6M, so it is not a release blocker.

## 1. Finding

`public.is_tenant_admin(text)` accepts `OWNER, MANAGER, HEAD_OFFICE, ORG_ADMIN, OUTLET_MANAGER`. The Production `outlet_insert` policy was:

```sql
WITH CHECK ((is_tenant_member("tenantId") AND is_tenant_admin("tenantId"))
            OR current_access_mode() IN ('signup_flow','webhook_system')
            OR is_platform_admin())
```

So any ACTIVE OUTLET_MANAGER, MANAGER or ORG_ADMIN, even with no outlet assignment, could `INSERT` into `public."Outlet"` for their tenant. The app allows only `["OWNER","HEAD_OFFICE"]` (`POST /api/outlets`, `src/app/api/outlets/route.ts:208`).

## 2. Fix

Migration: `supabase/migrations/20261219000001_phase6n_f1_outlet_insert_rbac.sql`
**SHA-256:** `e02ae8ecfe462f602932e65209e44053159642bc84809581dec6e062566f85e2`

- New `public.can_create_outlet(p_tenant_id text)`: `LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog`, owner `postgres`. It runs the same tenant-context, ACTIVE-membership and ACTIVE-tenant checks as `is_tenant_admin`, but with roles limited to `('OWNER','HEAD_OFFICE')`.
- Execute privilege is revoked from `PUBLIC`, `anon` and `authenticated`, and granted to `restronex_app` and `service_role`.
- Only `outlet_insert` is recreated. `is_tenant_member(...) AND can_create_outlet(...)` replaces `is_tenant_member(...) AND is_tenant_admin(...)`. The `signup_flow`/`webhook_system` and `is_platform_admin()` branches are unchanged.
- `is_tenant_admin` and its other callers are **not modified**: 66 other policies plus 3 helper functions (`can_access_menu_item`, `can_access_addon_group`, `can_access_menu`).
- FORCE RLS, NOBYPASSRLS and role attributes are untouched. Verified after applying: `Outlet` has `relrowsecurity = t` and `relforcerowsecurity = t`, and both `restronex_app` and `restronex_app_login` have `rolbypassrls = f`.
- The migration is idempotent: re-applying it on the clone gave no errors.

## 3. Caller inventory

| Source | `is_tenant_admin` references |
|---|---|
| Prod schema dump `02_schema.sql` | 67 `CREATE POLICY` statements, 3 helper functions, 1 definition |
| `supabase/migrations/` | Defined and granted in `20261202000001_comprehensive_rls_and_app_role.sql`. All policy callers are in that file |
| After migration (clone) | 66 policies. `outlet_insert` was the only one removed |

## 4. App impact review (what inserts outlets under `tenant_member`)

| Path | Who | Result after fix |
|---|---|---|
| `POST /api/outlets` (`tx.outlet.create`) | `requireStaffContext({roles:["OWNER","HEAD_OFFICE"]})` | Allowed (matches the helper exactly) |
| `POST /api/onboarding/step`, step 3 (`tx.outlet.create`) | Membership must be `OWNER` (route lines 40–54) | Allowed |
| `ensureTenantDefaults` heal in `checkout/check-status` and `lib/auth.ts` | OWNER-only lookups (`role:"OWNER"`) | Allowed |
| `provisionTenantWithDefaults` / `checkout/verify` (`createMany`) | `signup_flow` / `webhook_system` access mode | Unchanged branch, allowed |
| Platform admin | `is_platform_admin()` | Unchanged branch |

Routes that rely on `is_tenant_admin` for OUTLET_MANAGER are not affected, because `is_tenant_admin` is unchanged:
- `src/app/api/integrations/route.ts:223`
- `src/app/api/whatsapp/send/route.ts:25`
- `src/lib/marketplace-access.ts:15`
- `src/app/api/platform/users/route.ts:126`

Case 11 in the clone test confirms `is_tenant_admin(T1)` is still `true` for the OUTLET_MANAGER.

Behaviour change: MANAGER and ORG_ADMIN also lose DB-level outlet INSERT. No app path ever allowed them to create outlets, so this only brings the DB in line with the API.

## 5. Clone test evidence

**Environment:** Docker `public.ecr.aws/supabase/postgres:17.12.0.006` (PostgreSQL 17.12), container `rnx-6n-f1-clone`, no published port.

**Backup:** `prod-20261219-phase6m`. All `SHA256SUMS` entries returned OK.

**Restore order:** `01_roles` → `02_schema` → `02b` → `session_replication_role=replica` + `03_app_data_public_security` → `03b`. There were 0 errors. The clone held 6 tenants, 9 outlets, 8 memberships and 4 migration rows.

**Test script:** `scripts/sql/phase6n-f1-outlet-insert-rls-test.sql` (SHA-256 `c7fc50e4a069f4b8d2a6e782eaf1c49c853bc344948acb6206cb7db757cc6b84`).
- Connected as `restronex_app_login` over TCP, with `bypassrls = f`.
- Sets `app.current_user_id`, `app.current_tenant_id` and `app.access_mode=tenant_member` per case.
- Everything runs in one transaction that ends with `ROLLBACK`.
- Fixtures are real restored rows:
  - T1 = `cmwg4d7d4…`, with an OWNER and an OUTLET_MANAGER that has no outlet
  - T2 = `cmw8zida7…`, with an OWNER

| # | Case | Expect | Before migration | After migration |
|---|---|---|---|---|
| 1 | OWNER T1 inserts into T1 | ALLOWED | ALLOWED | **ALLOWED ✅** |
| 2 | OWNER T1 inserts into T1 with `RETURNING` | ALLOWED | DENIED 42501 | DENIED 42501 ⚠️ (see §7, F-2) |
| 3 | **OUTLET_MANAGER T1 inserts into T1** | DENIED | **ALLOWED ❌ (F-1 reproduced)** | **DENIED 42501 ✅** |
| 4 | OWNER T1 (ctx T1) inserts row for T2 | DENIED | DENIED | DENIED ✅ |
| 5 | OWNER T1 (ctx T2, not a member) inserts into T2 | DENIED | DENIED | DENIED ✅ |
| 6 | OUTLET_MANAGER T1 (ctx T2) inserts into T2 | DENIED | DENIED | DENIED ✅ |
| 7 | OWNER T2 inserts into T2 | ALLOWED | ALLOWED | ALLOWED ✅ |
| 8 | OWNER T2 (ctx T2) inserts row for T1 | DENIED | DENIED | DENIED ✅ |
| 9 | No user context | DENIED | DENIED | DENIED ✅ |
| 10 | OWNER with no tenant context | DENIED | DENIED | DENIED ✅ |
| 11 | `is_tenant_admin(T1)` still true for OUTLET_MANAGER | true | true | true ✅ |

**Role matrix (after migration).** The T1 OUTLET_MANAGER membership was re-roled inside a rolled-back transaction, then each insert ran under `SET LOCAL ROLE restronex_app_login`:

| Role (no outlet) | Expect | Result |
|---|---|---|
| HEAD_OFFICE | ALLOWED | ALLOWED ✅ |
| MANAGER | DENIED | DENIED 42501 ✅ |
| ORG_ADMIN | DENIED | DENIED 42501 ✅ |
| OUTLET_MANAGER | DENIED | DENIED 42501 ✅ |
| CASHIER | DENIED | DENIED 42501 ✅ |
| OWNER | ALLOWED | ALLOWED ✅ |

**Interaction check.** `20261218000001_outlet_insert_returning_rls_fix.sql` was applied inside a rolled-back transaction on top of F-1:
- OWNER `INSERT … RETURNING` succeeds.
- OUTLET_MANAGER `INSERT … RETURNING` is still denied ("new row violates row-level security policy").

**Rollback hygiene:**
- After all runs, a fresh session shows `Outlet` count = 9 and 0 `f1*` test rows.
- The membership roles are unchanged.
- The rollback statement (§6) was executed inside `BEGIN … ROLLBACK`. It reproduced the original Production `outlet_insert` expression byte-for-byte against the dump and removed `can_create_outlet`.

## 6. Rollback statement

Run as `postgres`:

```sql
BEGIN;
DROP POLICY IF EXISTS outlet_insert ON public."Outlet";
CREATE POLICY outlet_insert ON public."Outlet" FOR INSERT TO restronex_app
  WITH CHECK (
    (public.is_tenant_member("tenantId") AND public.is_tenant_admin("tenantId"))
    OR public.current_access_mode() IN ('signup_flow', 'webhook_system')
    OR public.is_platform_admin()
  );
DROP FUNCTION IF EXISTS public.can_create_outlet(text);
COMMIT;
```

## 7. Other findings (not fixed here)

- **F-2 (needs confirmation, possibly High): Production `outlet_select` predates the RETURNING fix.**
  - In the `prod-20261219-phase6m` dump, `outlet_select` still uses `has_outlet_access("id")`.
  - `supabase_migrations.schema_migrations` lists only `20261202000001/2/3` and `20261205000001`. `20261209000000` and `20261218000001` are absent.
  - On the clone, OWNER `INSERT … RETURNING` fails with 42501 both before and after F-1. `tx.outlet.create` in `POST /api/outlets` and onboarding step 3 issues `RETURNING`, so adding a branch may fail in Production.
  - Check whether Stage A applied this fix out-of-band after the dump was taken. The F-1 migration is independent and composes correctly with `20261218000001` (§5).
- **F-3 (observation): `outlet_update` is `USING/WITH CHECK is_tenant_admin("tenantId")` with no `has_outlet_access`.** An OUTLET_MANAGER can therefore update any outlet in the tenant at the DB layer, including outlets they are not assigned to. This is out of scope for F-1 and needs its own review against the PATCH route roles.

## 8. Next steps (owner approval required)

1. Review this migration.
2. Apply it to **Staging** through the normal reviewed path (not `supabase db push`). Confirm with the checksum above and rerun `scripts/sql/phase6n-f1-outlet-insert-rls-test.sql` as `restronex_app_login`, adjusting the fixture IDs to Staging data.
3. Decide on F-2 before or alongside the Production apply.

---

## 8. Independent review and Staging verification (2026-12-19, 08:28–08:35 UTC)

**Status: STAGING VERIFIED — PRODUCTION NOT APPLIED (awaiting owner approval).**

### Review: PASS

- Only `outlet_insert` changes. Its `signup_flow`/`webhook_system` and `is_platform_admin()` branches match the current Production policy term for term; the only change is `is_tenant_admin` → `can_create_outlet` (`OWNER`, `HEAD_OFFICE`).
- `can_create_outlet` is SECURITY DEFINER, owned by `postgres`, with `search_path=pg_catalog`. EXECUTE is revoked from PUBLIC/anon/authenticated and granted only to `restronex_app` and `service_role`.
- Not changed: `is_tenant_admin`, `outlet_select` (the A3 fix), FORCE RLS, role attributes and data. It runs in one transaction and is safe to re-apply.
- All app paths that create outlets (`POST /api/outlets`, onboarding step 3, default-outlet heal, `signup_flow`/`webhook_system` provisioning) are OWNER-only or use the unchanged branches.
- Migration SHA-256: `e02ae8ecfe462f602932e65209e44053159642bc84809581dec6e062566f85e2` (untracked file in `hotfix-client-handover-audit`; **not committed**).

### Staging `restronex-staging` (`qzfqkhceqzebbzigsxbw`, PG 17.12): applied

Applied with `supabase db query --remote=qzfqkhceqzebbzigsxbw --yes -f <migration>`; rc=0. A second apply was a no-op.

| Check after apply | Result |
|---|---|
| `outlet_insert` | `(is_tenant_member AND can_create_outlet) OR signup_flow/webhook_system OR is_platform_admin()`, role `{restronex_app}` |
| `can_create_outlet` ACL | `{postgres, service_role, restronex_app}` |
| `outlet_select` still uses `can_access_outlet_row` (A3) | true |
| `is_tenant_admin` unchanged (still includes OUTLET_MANAGER) | true |
| FORCE RLS / public policies / anon SECURITY DEFINER exec | 79/79 / 315 (unchanged) / 0 |
| `restronex_app_login` BYPASSRLS | false |
| Staging `/api/health` | 200 |

Limitation: Staging's admin connection cannot assume `restronex_app_login`/`restronex_app` (`42501`, correct least-privilege), and the Staging app-login password is not held locally. Behavioural RLS tests therefore ran on (a) a clone matching Production state and (b) the repo's PG17 integration suites. Staging has only OWNER/CASHIER memberships, so a HEAD_OFFICE Staging account test would need a Staging test member created via the app.

### Behavioural tests: all PASS

| Suite | Environment | Result |
|---|---|---|
| `scripts/sql/phase6n-f1-outlet-insert-rls-test.sql` (`c7fc50e4…`) as `restronex_app_login` (NOBYPASSRLS) | Fresh PG 17.12 restore of `prod-20261219-phase6m` + Stage A + F-1 (= Production + F-1), rolled back | **11/11 PASS**: OWNER insert ✅, OWNER `INSERT…RETURNING` ✅ (so F-2 does not apply once A3 is present), OUTLET_MANAGER denied ✅, 5 cross-tenant/no-context cases denied ✅, `is_tenant_admin` unchanged ✅; Outlet count 9 → 9 |
| Role matrix (from §5, F-1 session) | Clone | HEAD_OFFICE/OWNER allowed; MANAGER/ORG_ADMIN/OUTLET_MANAGER/CASHIER denied |
| `test-identity-tenant-outlet-rls-integration.ts` | Ephemeral PG17 built from `supabase/migrations/` (includes F-1) | **18/18 PASS** |
| `test-phase58-provisioning-rls.ts` | Same | **15/15 PASS** |
| `test-postgres-rls.ts` | Same | **13 scenarios PASS** |
| `test-final-app-rls-integration.ts` | Local PG17 `restronex_staging` with F-1 applied | **9/9 PASS** |
| `test-tenant-isolation-rls.ts` | Same | **6/6 PASS** |

Notes: the test scripts are the working-copy versions in `hotfix-client-handover-audit`. The `pg_ctl` suites need `LC_ALL=en_US.UTF-8` on this Mac; without it Postgres refuses to start (an environment issue, not a test failure). F-1 was also applied to the local dev DB `restronex_staging` (localhost); the rollback in §6 reverts it.

### Production (not applied)

Confirmed read-only: Production `outlet_insert` does **not** use `can_create_outlet`. To promote, the owner approves, then the agent applies the same checksummed file via the Management API, verifies as above, and records `20261219000001` in `supabase_migrations`. Rollback is in §6.

---

## 9. Production rollout (owner-approved in chat, 2026-12-19)

**Status: APPLIED TO PRODUCTION — VERIFIED.**

| Step | UTC | Result |
|---|---|---|
| Checksum `e02ae8ec…85e2` | 08:32 | OK |
| Pre-state (read-only) | 08:32 | `outlet_insert` = the expected old policy (`is_tenant_admin`) |
| Apply via `supabase db query --remote=lyazkknncizzhqzamqmd --yes -f` | 08:32:37 | rc=0 |
| `outlet_insert` | — | `(is_tenant_member AND can_create_outlet) OR signup_flow/webhook_system OR is_platform_admin()`, role `{restronex_app}` |
| `can_create_outlet` | — | SECURITY DEFINER, owner `postgres`, `search_path=pg_catalog`, EXECUTE `{postgres, service_role, restronex_app}` |
| A3 `outlet_select` / `is_tenant_admin` | — | unchanged / unchanged |
| RLS / FORCE RLS | — | 79/79/79 |
| SECURITY DEFINER exec anon / authenticated | — | 0 / 0 |
| Indexes / policies / login BYPASSRLS | — | 313 / 315 / false |
| Data | — | 629 orders, 9 outlets (unchanged) |
| Supabase advisors | — | **No issues found** |
| `/api/health` ×3; unauthenticated `POST /api/outlets` | — | 200 ×3; 401 |
| Migration history | — | `20261219000001` recorded (`statements='{}'`, same convention as the Stage A rows), 7 → 8 rows |

App deployment unchanged (`dpl_Cn3sxCeEKyxw3ZPrGZFRm7UEDAMZ`, `e95f680d`); no redeploy is needed because the app already enforces OWNER/HEAD_OFFICE.

**Still to confirm:** in-app secondary outlet creation as OWNER (owner checklist item 4) after this change. The clone test of the same SQL on Production state passed (11/11).

**Rollback:** §6, then `DELETE FROM supabase_migrations.schema_migrations WHERE version='20261219000001';`.

**Repo:** the migration file and this report are still **uncommitted** in `hotfix-client-handover-audit`. Commit them to a branch to keep repo history in line with Production.
