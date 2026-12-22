# Database change proposals (NOT APPLIED to Production or Staging)

Status: **proposed, reviewed in a disposable PostgreSQL only**. Nothing here is in `supabase/migrations/`, and
neither the route patch nor the schema patch is in the branch. Verification: `npx tsx scripts/test-frd-db-proposals.ts`
(13 checks, PostgreSQL started and removed by the script on port 55611, never touches Staging or Production).

| ID | Proposal | Files |
|----|----------|-------|
| FRD-QR-03 | Unique `Table.qrToken` | `20261222000001_proposed_table_qrtoken_unique.sql.proposed`, `table-qrtoken-unique-schema.patch` |
| FRD-SUB-02 | Block guest QR orders when the subscription is not entitled | `20261222000002_proposed_qr_ordering_entitlement.sql.proposed`, `guest-order-entitlement-gate.patch` |

The two are independent. Either can ship without the other.

---------------------------------------------------------------------------------------------------

## A. FRD-QR-03 Enforce QR-code uniqueness

**Problem.** The guest link authorizes with `Table WHERE qrToken = <token>`. New tokens are 128-bit random, but the
database allows two rows to hold the same value (manual edit, script, import). A duplicate could route a guest to the
wrong table or restaurant. Today only a plain (non-unique) index `Table_qrToken_idx` exists.

**Affected objects.** Table `public."Table"` only: one new unique index `Table_qrToken_key` (the name Prisma generates
for `qrToken String? @unique`, so no schema drift). No column, policy or function changes.

**SQL.** `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "Table_qrToken_key" ON public."Table" ("qrToken");`
A plain unique index already permits many NULLs, so no partial predicate is needed.

**Locking and downtime.** `CONCURRENTLY` takes only a `SHARE UPDATE EXCLUSIVE` lock, so reads and writes continue.
It must run outside a transaction (`psql -v ON_ERROR_STOP=1 -f`, same rule as
`20261202000002_rls_supporting_indexes_concurrently.sql`). Production has 14 rows, so the build takes milliseconds.
Zero downtime. Writers pay one extra index probe; negligible.

**Existing-data conflicts (Production, read-only counts, 21 Dec 2026).** 14 tables, 0 NULL tokens, 0 duplicate tokens,
all distinct even ignoring case. Pre-flight query (must return zero rows) is in the file. If it ever returns rows, fix
the data first (rotate the duplicate token with the Rotate QR button), do not apply.

**Backup requirement.** The change touches no data, but Production is on the Free plan with no automated backups, so
take a manual dump first per `reports/BACKUP-AND-RESTORE-RUNBOOK.md`
(`supabase db dump --remote=lyazkknncizzhqzamqmd`), as for any Production DDL.

**Failure mode (tested).** If a duplicate appears while the index builds, the statement fails (23505) and leaves an
INVALID index; `IF NOT EXISTS` would then silently skip a retry. Recovery: `DROP INDEX CONCURRENTLY IF EXISTS
public."Table_qrToken_key";`, fix data, rerun. Post-check: `indisvalid = true`.

**Rollback.** `DROP INDEX CONCURRENTLY IF EXISTS public."Table_qrToken_key";` Instant, no data change. The old index
stays until a later optional cleanup (step 4 in the file), so lookups are never unindexed.

**Order.** SQL first, then (optionally, any later release) the one-line `prisma/schema.prisma` change in
`table-qrtoken-unique-schema.patch` so Prisma knows about it. The application works with or without the schema change.

**Tests (all passing).** valid and unique after build on today's data shape; idempotent re-run; duplicate rejected on
insert and update (23505); several NULLs allowed; token rotation works; RLS guest lookup and cross-table isolation
unchanged as `restronex_app`; failure and recovery path; rollback leaves the old index.

---------------------------------------------------------------------------------------------------

## B. FRD-SUB-02 Block guest QR orders when the subscription has expired

**Problem.** `POST /api/orders` (staff) is gated by `requireSubscription` (FRD-SUB-01). The guest route
`POST /api/qr/[token]/orders` is not, because the guest database context (`public_qr`) deliberately cannot read
`"Subscription"`. An expired restaurant therefore still takes guest orders.

**Design (recommended, "Option B").** A read-only SECURITY DEFINER function
`public.get_public_qr_ordering_entitlement(p_tenant_id text) RETURNS boolean`, the same pattern as the existing
`get_public_qr_gateway_summary`: `SET search_path TO 'pg_catalog'`, no PUBLIC, executable by `restronex_app` and
`service_role` only. It answers only if the caller already holds a valid, enabled QR context for that tenant
(`is_qr_authorized`) or is a tenant member / platform admin, so it cannot be used to probe other tenants. The rule is
exactly `src/lib/entitlements.ts`: any subscription that is ACTIVE inside its period, or ACTIVE / PAST_DUE after it until
`gracePeriodEndsAt` (default period end + 7 days). Unpaid checkouts are ignored. A cancelled plan that would have run
longer ends access unless a later payment was made (updated 22 Dec 2026 together with the application rule).

*Option A (rejected):* add the entitlement check inside `is_qr_authorized`. That would also stop guests viewing the menu
and paying an already-open bill, and it changes every RLS policy that uses the function. Too broad.

**Affected objects.** One new function. No table, policy, grant or existing function changes. Nothing calls it until
the route patch ships.

**Route patch** (`guest-order-entitlement-gate.patch`, 29 lines): after the idempotent-replay check and before pricing,
`SELECT public.get_public_qr_ordering_entitlement(${tenantId})` inside `withRlsTransaction(qrRlsCtx, ...)`; if not true,
return 403 `{ error: "This restaurant is not taking online orders right now.", code: "ORDERING_UNAVAILABLE" }`.
Replays of an already-accepted idempotency key still return the original order. Typechecked; **must not ship before the
function exists**, otherwise every guest order would fail.

**Locking and downtime.** `CREATE OR REPLACE FUNCTION` takes no table lock. Transactional, instant, zero downtime.

**Existing-data conflicts / business impact (Production, read-only counts, 21 Dec 2026).**
- 3 tenants ACTIVE and paid (10 QR tables, 41 orders in 30 days): unaffected.
- 1 tenant in grace (4 QR tables, 7 orders in 30 days): **ordering stops on 26 Dec 2026** unless they renew
  (then 2027-01-06, -11, -24 for the other three, if none renew). The owner should warn that restaurant.
- 2 tenants with no subscription (0 QR tables, 0 orders): no effect.
- `Order.channel` is NULL on 629 orders and the QR route does not set it, so guest-order usage cannot be proven from
  data; the table counts above are QR-enabled tables, not guest orders.
- Time zone: the function compares `timestamp(3)` (UTC, as Prisma writes it) with `now()`. Supabase sessions are UTC. The
  verification ran in `Asia/Kolkata` and still matched the TypeScript rule, but if a session time zone were ever set
  non-UTC, the grace edge would shift by that offset. Acceptable (matches existing RLS functions); noted for review.

**Backup requirement.** Additive function, but take the same manual dump before any Production DDL.

**Rollback.** Revert the route patch first (redeploy or Vercel rollback), then
`DROP FUNCTION IF EXISTS public.get_public_qr_ordering_entitlement(text);`. Rolling back only the function while the
route still calls it would block all guest orders.

**Order of operations.** (1) manual dump; (2) apply the function SQL; (3) smoke it
(`SELECT` from a `public_qr` context for a known paid and a known expired tenant); (4) merge and deploy the route patch;
(5) smoke a guest order for a paid tenant (must succeed) and, in Staging, an expired one (must return 403).

**Tests (all passing).** 15 subscription situations (paid; ended 1/6/8 days ago; PAST_DUE inside, past, and within the
period; PENDING; CANCELLED; longer and shorter explicit grace; latest-subscription-decides both ways; none), each
compared with the real `getEntitlements()` on the same rows; no-context, other-tenant token, unknown token,
QR-ordering-disabled and suspended-tenant all return false; ACL and SECURITY DEFINER / search_path / STABLE properties;
the exact route query through `withRlsTransaction` as `restronex_app`; rollback leaves nothing.

**Still to add when the route patch is adopted:** an HTTP-level test (expired tenant gets 403, replay of an accepted key
still succeeds, paid tenant unaffected) in the E2E suite. It cannot run before the function exists in the target DB.
