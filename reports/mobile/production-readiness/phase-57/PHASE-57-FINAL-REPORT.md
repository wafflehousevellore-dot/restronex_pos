# Phase 57 — Production Subscription Recovery & Physical Device Acceptance Report

**Base Commit (`main`):** `bf2c53b`  
**Production URL:** `https://www.restronexpos.com`  
**Supabase Project:** `lyazkknncizzhqzamqmd` (`restaurant-pos-saas`)  
**Owner Account:** `ajaydpi2005@gmail.com` (`cmvyojuek000008jun5sc8teg`, `user_3LhpTvzQgXEdASZB7vIGsLLqmZt`)  
**Organization:** `"AJAY's Organization"` (`cmwg4d7d4000008jyvbext4pu`)  

---

## A. Subscription Investigation (`PAST_DUE` Root Cause)

### Finding: Incorrectly Marked `PAST_DUE` by Webhook Handler Bug (Not Genuinely Overdue)

Read-only inspection of `Subscription`, `SubscriptionPayment`, `WebhookEvent`, and `AuditLog` in production Supabase (`lyazkknncizzhqzamqmd`) revealed the exact cause:

1. **Paid Active Period Through `2026-12-19`**:
   - `Subscription cmwn8f9l6000207jmyrvk812u` (`planId: "plan_business"`, `billingCycle: "MONTHLY"`) has `currentPeriodStart = 2026-11-19T02:02:28.917Z` and **`currentPeriodEnd = 2026-12-19T02:02:28.917Z`**.
   - Paid via `SubscriptionPayment cmwn8fzlc000807jmjvc67gig` (`status: "COMPLETED"`, `amountPaise: 100`, `razorpayOrderId: "order_U1x77AFasj6M2S"`, `razorpayPaymentId: "pay_U1x7dQnoZKxjLF"`, `2026-11-19T02:02:29.808Z`) and activated via `SUBSCRIPTION_ACTIVATED_VIA_WEBHOOK`.
2. **Unrelated `payment.failed` on `plan_growth` (`2026-12-05`)**:
   - On `2026-12-05T08:53:43.044Z`, a separate `PENDING` checkout order (`order_U8Og0MLLNjlPXH`, `amountPaise: 1062` with coupon `PAY2`) was created on an older `PENDING` `plan_growth` subscription (`cmwn8emvy000007jm2h1ll2tq`).
   - That UPI attempt (`pay_U8OgCa8I0TJQUG`) failed (`insufficient_funds`), generating `WebhookEvent cmxai6wtn000n08l3qmzcre04` (`eventType: "payment.failed"`, `2026-12-05T08:54:04.301Z`).
3. **Webhook Bug (`src/app/api/webhooks/razorpay/route.ts:355-365`)**:
   - On `payment.failed`, the webhook handler queries `tx.subscription.findFirst({ where: { tenantId }, orderBy: { createdAt: "desc" } })` — ignoring which `subscriptionId` / `orderId` actually failed — and marks the newest subscription (`cmwn8f9l6000207jmyrvk812u`, `plan_business`) as `PAST_DUE` (`updatedAt: 2026-12-05T08:54:04.673Z`).

### Evidence-Based Recovery Procedure (Not Executed — Requires Approval)
1. **Data Fix (Approved SQL Transaction)**:
   - Restore `Subscription cmwn8f9l6000207jmyrvk812u` (`plan_business`, `currentPeriodEnd = 2026-12-19T02:02:28.917Z`, verified `COMPLETED` payment `pay_U1x7dQnoZKxjLF`) from `PAST_DUE` back to `ACTIVE`.
   - Leave `cmwn8emvy000007jm2h1ll2tq` (`plan_growth`) and its `PENDING` orders untouched (or mark stale abandoned orders expired via `classifyPendingSubscriptionPayment` in `src/lib/subscription-reconciliation.ts`).
   - Insert an `AuditLog` entry (`action: "SUBSCRIPTION_STATUS_RECOVERED"`, `entityId: "cmwn8f9l6000207jmyrvk812u"`, referencing `pay_U1x7dQnoZKxjLF` and `order_U8Og0MLLNjlPXH`).
2. **Code Fix (Next Approved Release)**:
   - Update `src/app/api/webhooks/razorpay/route.ts:355-365` so `payment.failed` resolves the `SubscriptionPayment` matching `order_id` (`razorpayOrderId`) first and only transitions that linked `subscriptionId` (never downgrading an unrelated paid `ACTIVE` subscription whose `currentPeriodEnd > now`).

---

## B. Physical Android Acceptance (`com.restronex.pos.qa`)

| Check | Status | Notes |
|---|---|---|
| ADB device check (`adb devices -l`) | **PASS** | `emulator-5554` attached; physical Redmi Note 10S (`6XZXNZVKC68PYDEU`) is **disconnected from USB** |
| Physical Redmi QA launch, OAuth, dashboard, outlet selection | **NOT TESTED** | Blocked by physical device `6XZXNZVKC68PYDEU` being disconnected |
| POS, order, payment, invoice, inventory on-device workflows | **BLOCKED / NOT TESTED** | Blocked both by physical device disconnection and by `PAST_DUE` entitlement flags (`canUsePOS: false`, `canUseInventory: false`) until approved subscription recovery |

---

## C. Regression & Production API Smoke Verification

| Check / Suite | Status | Evidence |
|---|---|---|
| TypeScript (`./node_modules/.bin/tsc --noEmit`) | **PASS** | 0 errors |
| Mobile ESLint (`./node_modules/.bin/eslint apps/mobile --quiet`) | **PASS** | 0 errors |
| Mobile OAuth (`apps/mobile/scripts/test-mobile-oauth.ts`) | **PASS** | `5/5` passed |
| Mobile Workflows (`apps/mobile/scripts/test-mobile-workflows.ts`) | **PASS** | `9/9` passed |
| Mobile Suite (`apps/mobile/scripts/test-mobile-suite.ts`) | **PASS** | `7/7` passed |
| PostgreSQL 17 RLS (`scripts/test-postgres-rls.ts`) | **PASS** | `77/77` tables RLS enabled & forced, `308` policies, `13` scenarios, `0` errors |
| Mobile Bearer Auth & RLS (`scripts/test-mobile-auth-bearer-rls.ts`) | **PASS** | `11/11` scenarios passed |
| Staging Tenant Isolation (`scripts/test-tenant-isolation-rls.ts`) | **PASS** | `6/6` security checks passed |
| Production API Smoke (`https://www.restronexpos.com/api/health`, `/api/mobile/context`) | **PASS** | `/api/health` -> `200`; no auth -> `401`; invalid JWT -> `401`; valid Clerk JWT -> `200` |
