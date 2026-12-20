# Security and Database Audit (20 Dec 2026)

Release code `c01971d` / `f63654a` (Production `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb`). Audit fix branch `audit/final-customer-handover`.

Database checks on Production and Staging were read-only SQL. Write tests ran on an isolated local PostgreSQL 17 and disposable sandbox tenants only.

## Summary
**No P0 security or data-integrity defect found.**

Tenant and outlet isolation hold at the database (RLS + FORCE RLS on every table, NOBYPASSRLS app role) and at the API layer (membership, permission and outlet checks), with automated evidence. The open security-relevant items are hardening (P3) and one role-mapping defect that fails closed (P1-1, fixed on the audit branch).

## 1. Row-level security and database roles
| Check | Production | Staging | Disposable test DB |
|---|---|---|---|
| Public tables with RLS enabled + FORCE RLS | 79/79 | 79/79 | — |
| Policies | 315 | 315 | — |
| App role `restronex_app_login` | NOBYPASSRLS, NOSUPERUSER | NOBYPASSRLS, NOSUPERUSER | same migrations |
| Supabase security advisors | 0 | — | — |
| `test-postgres-rls` (13 scenarios against a real PG 17 with the migrations) | — | — | 13/13 scenarios, 77/77 tables forced, 308 policies, 0 unexpected errors |

Policies key off transaction-local settings (`app.current_tenant_id`, `app.current_user_id`, `app.current_qr_token`, access mode) set by `withRlsTransaction`. Public QR access (`public_qr`) only exposes a table whose token matches **and** whose QR ordering is enabled. This was confirmed in Phase 8.1: a disabled table is invisible to guests.

## 2. Migrations
Production has 8 applied, the latest `20261219000001_phase6n_f1_outlet_insert_rbac`. The audit branch adds **no** migration. No migration was applied anywhere during this audit.

## 3. Tenant / outlet isolation and IDOR
| Evidence | Result |
|---|---|
| E2E `tables-qr` cross-tenant: owner A edits, rotates, closes, deletes, lists and moves onto tenant B's table; guest orders B's menu item from A's QR | 403/404/400; B unchanged |
| E2E staff RBAC: cashier outside the assigned outlet | 403 |
| DB suites: identity/tenant/outlet RLS, orders RLS, floor/KDS RLS, payments-checkout-QR RLS, inventory | 44/44 DB suites passed on the audit branch (20 Dec) |
| Order, table and ticket lookups | Always scoped by `tenantId` from the membership, never from the request body alone; `tenantId` in a body is only a hint validated against membership |

## 4. Authentication and session
- Clerk Production: email code verification, password ≥ 15 characters with breached-password check, Google. Apple and phone off.
- Server routes resolve the user from the Clerk session and then the **app's own membership** (`requireOrganizationAccess`). Clerk organisations are not authoritative.
- Membership `status` and tenant `status` must be ACTIVE (403 otherwise).
- Unauthenticated access: 11 protected APIs 401 on Production; E2E "unauthenticated protected routes and APIs redirect or reject cleanly".

## 5. Authorization and role escalation
- Permission model: `src/lib/permissions.ts`. OWNER has all permissions. Seven roles have sets: MANAGER 43, CASHIER 12, KITCHEN_STAFF 6, WAITER 9, INVENTORY_MANAGER 10, ACCOUNTANT 12.
- Refunds need `pos.refund` (OWNER only). Business settings need `settings.manage` (OWNER only).
- Staff cannot change their own role, permissions or status (`/api/staff` 403 on self-modification). Only an OWNER can make the role-changing staff call (`roles: ["OWNER"]`, staff route line 437).
- Onboarding step 6 previously stored any submitted role except OWNER, HEAD_OFFICE and PLATFORM_OWNER. On the audit branch it allow-lists the six assignable roles and maps everything else to CASHIER (no escalation path; `scripts/test-onboarding-staff-roles.ts`).
- **Unmapped roles** (HEAD_OFFICE, OUTLET_MANAGER, ORG_ADMIN, KITCHEN) resolve to 0 permissions and fail closed. See P1-1, P2-2 and P2-3.

## 6. Guest QR token security
- New tokens: `tbl_` + 32 hex from `crypto.randomBytes(16)` (128 bits), random, not derived from IDs.
- Every guest order re-reads the table from the database under `public_qr` RLS (Phase 8.1 fix): rotated, disabled or deleted tables are refused immediately.
- Prices are always recomputed on the server (`validateAndPriceCartItems`); inactive or sold-out items and unknown variants are rejected.
- Guest orders are always unpaid until settled.
- Rate limit: 60 requests/min per token.
- Weaknesses: the legacy 48-bit and 20-character tokens on Production (P3-1); no unique constraint (P3-3); internal IDs in the GET response (P3-6).

## 7. Payments and webhooks
- Razorpay webhook: HMAC verification against `RAZORPAY_WEBHOOK_SECRET`. Forged signature → 401 on Production. Event deduplication by event id (`WebhookEvent`), covered by `test-razorpay-webhook-subscription`.
- Payment verify: signature + Razorpay API cross-check; tampered signature rejected (E2E payments test 3; `test-payment-security`).
- Refund bounds: cannot exceed the captured amount (E2E payments test 2).
- Historical: 5–6 Dec live events left PENDING before the Phase 6L fix. Not replayed (policy). The affected tenant is ACTIVE until 4 Jan 2027.
- Direct UPI: VPA validated (invalid → 400). The cashier confirms receipt manually; the app cannot see the bank.

## 8. Input validation and injection
- 7 raw-SQL calls (`$queryRawUnsafe` / `$executeRawUnsafe`) are all **parameterized** (`$1`, `$2`): advisory locks (`hashtext($1)`) and `SELECT … FOR UPDATE` row locks in the stock ledger, inventory, bulk sales, loyalty and offline payments. No string-built SQL found.
- `dangerouslySetInnerHTML`: 4 uses. A static theme-init script, and `JSON.stringify` of fixed marketing schema objects. No user input.
- No `eval` or `new Function`.
- Order and checkout bodies are validated with zod (`/api/orders` POST); invalid sign-in payloads return 4xx without stack traces (E2E).
- File uploads: MIME and size validation, tenant-prefixed object keys, sanitized file names (`/api/menu/upload`, `supabase-storage.ts`).

## 9. Rate limiting
Database-backed buckets (`src/lib/rate-limit.ts`). In Production, if the store is unavailable it **fails closed** (no memory fallback unless explicitly enabled). Client IP is taken from proxy headers only on Vercel or when `TRUST_PROXY_HEADERS=true`. A daily cron cleans the buckets; the cron route needs `CRON_SECRET` (401 without it).

## 10. Sensitive data handling
- Payment gateway secrets, aggregator credentials and the WhatsApp token are encrypted at rest (AES-GCM, `encryption.ts`) with a key ring. Undecryptable values surface as "reconnect required" and are logged once by fingerprint (never the value).
- Service-role Supabase key is used server-side only (invoice PDF storage, `invoice-storage.ts`, `supabase.ts`). Never sent to the client: only `NEXT_PUBLIC_SUPABASE_URL/ANON_KEY` are public.
- Public invoice links use a signed token (`INVOICE_SIGNING_SECRET`).
- Headers: HSTS preload, nosniff, X-Frame-Options SAMEORIGIN, strict referrer policy. **No CSP** (P3-4).

## 11. Data consistency and transaction boundaries
- Orders, payments, stock movements and table state change inside one RLS transaction per request.
- Stock uses row locks (`FOR UPDATE`) and advisory locks; reversal is idempotent (`REVERSAL-OF:<id>`). Covered by `test-phase7-ledger-concurrency` and `test-phase7-stock-reversal`.
- Idempotency keys on POS and guest orders. Under concurrency: 25 simultaneous identical POS submissions created exactly 1 order (load test, `PERFORMANCE-AND-RELIABILITY-REPORT.md`).
- Production pg DeprecationWarning shows some routes issue overlapping queries on one transaction client. pg 8 serializes them (no inconsistency observed), but it must be fixed before pg 9 (P3-5).

## 12. Open items
P1-1 (fixed on branch, not deployed), P2-2, P2-3, P3-1, P3-3, P3-4, P3-5, P3-6, NT-3. Details in `FINAL-PENDING-WORK-REGISTER.md`.
