# Phase 58 — Subscription Recovery & Razorpay Webhook Hardening Final Report

**Deployed Commit (`main`):** `82f2142` (`fix(webhook): scope Razorpay payment.failed to order-linked subscription and protect paid active periods`)  
**Vercel Production Deployment ID:** `dpl_C8k9aMnFzqHsTxaTWJqi4tv5xK9Y` (`C8k9aMnFzqHsTxaTWJqi4tv5xK9Y`)  
**Vercel Deployment URL:** `https://restronex-977oryc8c-wafflehousevellore-4547.vercel.app`  
**Production Alias:** `https://www.restronexpos.com`  
**Supabase Project:** `lyazkknncizzhqzamqmd`  

---

## 1. Code Changes (`82f2142`)

- **[src/app/api/webhooks/razorpay/route.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/main-release-wt/src/app/api/webhooks/razorpay/route.ts#L355-L418)**:
  - Replaced `tx.subscription.findFirst({ where: { tenantId }, orderBy: { createdAt: "desc" } })` in the `payment.failed` / `subscription.halted` handler with order-scoped `SubscriptionPayment` resolution (`razorpayOrderId` / `providerPaymentId` within `tenantId`) -> `targetSub = subPayment.subscriptionId`.
  - Unknown or unmatched order references no longer modify any subscription.
  - Marks `PENDING` `SubscriptionPayment` records as `FAILED`, while protecting already-`COMPLETED` payments and active, paid, unexpired subscriptions (`currentPeriodEnd > now` with a `COMPLETED` `SubscriptionPayment`) from out-of-order or unrelated `payment.failed` downgrades.
- **[scripts/test-razorpay-webhook-subscription.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/main-release-wt/scripts/test-razorpay-webhook-subscription.ts)**:
  - Added isolated PostgreSQL 17 `NOBYPASSRLS` regression suite covering missing/invalid signature rejection (`401`), multi-subscription tenant isolation, duplicate `eventId` deduplication, unknown `order_id` no-op, and out-of-order `payment.failed` protection.

---

## 2. Production Database Recovery Verification (Read-Only Check)

- **Subscription (`cmwn8f9l6000207jmyrvk812u`, `plan_business`)**: Confirmed `status = "ACTIVE"`, `currentPeriodEnd = 2026-12-19T02:02:28.917Z`, `updatedAt = 2026-12-06T23:36:28.051Z`.
- **AuditLog**: Confirmed recovery audit record `1b4d6925-3275-44eb-8056-5914d557ddf6` (`action = "SUBSCRIPTION_STATUS_RECOVERED"`, `entityId = "cmwn8f9l6000207jmyrvk812u"`, `createdAt = 2026-12-06T23:36:28.051Z`).

---

## 3. Regression & Build Results

| Check / Suite | Status | Evidence |
|---|---|---|
| TypeScript (`./node_modules/.bin/tsc --noEmit`) | **PASS** | 0 errors |
| ESLint (`./node_modules/.bin/eslint src/app/api/webhooks/razorpay/route.ts apps/mobile --quiet`) | **PASS** | 0 errors |
| Razorpay Webhook Subscription Hardening (`scripts/test-razorpay-webhook-subscription.ts`) | **PASS (6/6)** | Re-run post-deploy cleanly in isolated PostgreSQL 17 (`NOBYPASSRLS`); no production mutations |
| Subscription Lifecycle (`scripts/test-step15-subscription-platform.ts`) | **PASS (100%)** | All pricing, MRR/ARR, lifecycle, RBAC, and GST checks passed |
| PostgreSQL 17 RLS (`scripts/test-postgres-rls.ts`) | **PASS** | `77/77` tables RLS enabled & forced, `308` policies, `13` scenarios, `0` errors |
| Mobile Bearer Auth & RLS (`scripts/test-mobile-auth-bearer-rls.ts`) | **PASS (11/11)** | All Bearer JWT, RLS, and `AUTH_IDENTITY_MISMATCH` checks passed |
| Staging Tenant Isolation (`scripts/test-tenant-isolation-rls.ts`) | **PASS (6/6)** | All multi-tenant isolation and signature checks passed |
| Production Build (`npm run build`) | **PASS** | `prisma generate && next build --webpack` (`140/140` static pages, `0` errors) |

---

## 4. Production Deployment & Live Endpoint Verification

| Check | Status | Result |
|---|---|---|
| Vercel Deployment (`dpl_C8k9aMnFzqHsTxaTWJqi4tv5xK9Y`) | **PASS** | `● Ready`, `▲ Aliased https://www.restronexpos.com` |
| Deployment URL (`https://restronex-977oryc8c-wafflehousevellore-4547.vercel.app`) | **PASS** | `/`, `/owner/login`, `/api/health` -> `HTTP 302` (Vercel canonical redirect to `www.restronexpos.com`) |
| Production Alias (`https://www.restronexpos.com`) | **PASS** | `/` -> `HTTP 200`, `/owner/login` -> `HTTP 200`, `/api/health` -> `HTTP 200` |
| Live Razorpay Webhook (`POST /api/webhooks/razorpay`) | **PASS** | Missing signature -> `HTTP 401`; invalid signature -> `HTTP 401` |
| Live `/api/mobile/context` (valid Clerk JWT for `user_3LhpTvzQgXEdASZB7vIGsLLqmZt`) | **PASS** | **`HTTP 200`**, `activeRole: OWNER`, `subscriptionStatus: ACTIVE`, `hasActiveSubscription: true`, `canUsePOS: true`, `canUseInventory: true` |

---

## 5. Outstanding Blockers

- **Physical Redmi Note 10S (`6XZXNZVKC68PYDEU`)**: Remains disconnected from USB; on-device QA smoke check of `com.restronex.pos.qa` with `ACTIVE` POS/Inventory entitlements can be run as soon as the device is reconnected.
- **Git Remote Push**: `main` commits (`e1c060a`..`82f2142`+) are committed locally and deployed to Vercel Production; push `main` to `origin` when ready.
