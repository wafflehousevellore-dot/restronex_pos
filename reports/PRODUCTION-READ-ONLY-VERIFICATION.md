# Production Read-Only Verification (20 Dec 2026)

Scope: read-only. No order, payment, refund, message, data change, setting change, migration or deployment was made on Production during this audit. Staging and local functional tests are reported separately in `MODULE-BY-MODULE-TEST-RESULTS.md`.

## 1. Deployment identity
| Item | Evidence |
|---|---|
| Domain | www.restronexpos.com |
| Serving deployment | `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb`, state READY, target production (Vercel deployment list, 20 Dec 2026) |
| Source commit | `c01971d`. The deployment was a CLI upload, so Vercel stores no git SHA. Vercel's source listing (truncated at 469 of 1,535 files) gave 68 source files that exist in the repository: **68/68 SHA-1 identical to `c01971d`, 0 mismatches**. It was deployed in this programme from the clean worktree `phase81-deploy-c01971d`. |
| Release branch | `release/phase-7-mobile-pos` HEAD `f63654a` (docs only after `c01971d`; `src`, `tests`, `prisma`, `supabase` and `package.json` identical) |
| Previous / rollback | `dpl_GxJdmX5bTMijxJ54mjqwPq2gnyYk` (source `bf4e30f`), rollback candidate: yes |
| Staging | `restronex-staging` → `dpl_ELQxWY31pCJGYtPbRd4oDoNmDVpW` (same SHA `c01971d`) |
| Android on website | `/api/releases/android` → version **1.1.0**, versionCode 2, SHA-256 `9472f748…38d571a1`. APK 1.2.1 is deliberately **not** published (no physical printer evidence). |

## 2. HTTP smoke (2026-12-20T04:08:24Z)
| Check | Result |
|---|---|
| `/api/health` | 200 `{"status":"ok","database":{"status":"healthy"}}` |
| Public pages: `/`, `/pricing`, `/features`, `/get-started`, `/owner/signup`, `/owner/login`, `/staff/login`, `/download`, `/privacy`, `/terms`, `/refund-policy`, `/api/releases/android`, `/downloads/android-release.json` | 13 × 200, 0.20–0.63 s |
| Protected APIs without a session: `/api/orders`, `/api/print-jobs`, `/api/whatsapp/config`, `/api/outlets`, `/api/inventory`, `/api/reports`, `/api/platform/tenants`, `/api/tables`, `/api/menu`, `/api/kds`, `/api/staff` | 11 × **401** |
| Invalid QR: GET `tbl_000…0`, GET `not-a-token`, POST order to a forged `tbl_fff…f` | 404 / 404 / 404 |
| Razorpay webhook with forged signature | **401** |
| Clerk webhook without svix headers | **401** (logged by the app as a rejected verification) |
| Cron `/api/cron/cleanup-rate-limits` without the cron secret | **401** |
| Security headers on `/` | HSTS (2 years, preload), `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`. **No Content-Security-Policy** (P3). |

## 3. Runtime errors (Vercel, last 24 h at 04:09Z)
| Error group | Count | Assessment |
|---|---|---|
| pg `DeprecationWarning: client.query() when the client is already executing a query` (many routes, incl. `/api/tables`, `/api/kds`, `/api/orders` family) | 22 | Not a failure today (pg 8 queues the query). Will break on pg 9. **P3** |
| "Decryption failed … credential needs to be re-entered" on `/api/orders` | 1 (current deployment) | A stored WhatsApp sender token from an existing tenant can't be decrypted. Phase 8 made this surface as "Reconnect required" and log once. Known; owner must reconnect WhatsApp when it goes live. |
| Same message without fingerprint | 5 (previous deployment, 19 Dec) | Pre-fix duplicates; superseded |
| Clerk webhook verification failed (missing svix headers) | 1 | **The audit's own unsigned probe** → correct rejection |
| `/api/marketplace` TypeError null `id` | 1 | Older deployment (18–19 Dec); not seen on the current deployment. E2E covers the unauthenticated 401. Monitor. |

Hobby plan: Vercel keeps runtime logs for 1 hour only. Error groups are kept longer.

## 4. Configuration status (names only; no values read or decrypted)
| Area | Status |
|---|---|
| Clerk Production (`app_3LQYKXCXmzsTthbNmnhan3Yh76I`) | Email (code-verified) + password (min 15, breached-password check on sign-up and sign-in) + Google enabled. Apple disabled. Phone off. |
| Razorpay | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID` present (Production). Live mode (from the Phase 7/8 client-bundle check). |
| Supabase | `DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL/ANON_KEY` present |
| Encryption | `PAYMENT_ENCRYPTION_KEY`, `AGGREGATOR_ENCRYPTION_KEY`, `PLATFORM_MFA_SECRET`, `INVOICE_SIGNING_SECRET`, `JWT_SECRET` present (not rotated, not read) |
| Webhooks / cron | `CLERK_WEBHOOK_SIGNING_SECRET`, `CRON_SECRET` present |
| Sentry | No `SENTRY_DSN` env. The app falls back to a built-in Production DSN when the environment is production (`src/lib/sentry-config.ts`), so Sentry is **enabled**. Alert delivery: **NOT TESTED** (no Sentry access in this audit). |
| WhatsApp (Meta) | No `PLATFORM_WHATSAPP_*`, `META_*` or `WHATSAPP_*` → WhatsApp delivery not live (known) |
| Cloudflare R2 | Not configured. Menu images use Supabase Storage (`restaurant-assets` public 10 MB, `restaurant-documents` private 20 MB), so not needed. |

## 5. Database (Supabase `lyazkknncizzhqzamqmd`, eu-west-1, PostgreSQL 17.11, read-only SQL)
| Check | Result |
|---|---|
| Public tables / RLS enabled / FORCE RLS | 79 / 79 / 79 |
| Policies | 315 |
| App role `restronex_app_login` | BYPASSRLS **false**, SUPERUSER **false**, LOGIN true |
| Invalid indexes | 0 |
| Security advisors | 0 |
| Performance advisors | 3 unindexed foreign keys (`AggregatorMenuMapping` ×2, `OrganizationServiceActivation`), 58 unused indexes (INFO) |
| Migrations applied | 8, latest `20261219000001_phase6n_f1_outlet_insert_rbac`. No new migration in Phase 8 / 8.1 / this audit. |
| Size / connections | 24 MB / 14 |
| Volume | 6 tenants (all ACTIVE), 10 outlets, 635 orders, 14 tables, 22 menu items, 135 storage objects |
| Subscriptions | 5 ACTIVE, 2 PENDING |
| Payments table | 78 COMPLETED, 1 PARTIALLY_REFUNDED, 1 REFUNDED |
| Memberships | OWNER 6, KITCHEN_STAFF 1, **OUTLET_MANAGER 1** (see below) |
| Table QR tokens | 14/14 set; **14/14 legacy format** (4 = `tbl_` + 12 hex ≈ 48 bits; 10 = 20-character URL-safe). No token equals or contains a table id, tenant id or table number; all distinct; all QR-enabled. New tables get `tbl_` + 32 hex (128 bits). **P3**: rotate when a rotate button exists. |

**OUTLET_MANAGER membership (investigated, not changed):** ACTIVE, created 19 Nov 2026, not outlet-scoped, no custom permissions, in a tenant with 1 owner and 9 orders. With the current permission map the role has **0 permissions**: the person can sign in but every protected API refuses them. This is fail-closed, not an escalation. Fix requires an owner decision: change the role to MANAGER, or add custom permissions. See `FINAL-PENDING-WORK-REGISTER.md` P2-2.

## 6. Not verified on Production (by rule)
Real sign-up, real orders, real payments, refunds, WhatsApp sends, printing, and any write. These are covered on Staging/local (functional) or in `PHYSICAL-DEVICE-ACCEPTANCE-CHECKLIST.md` (physical).
