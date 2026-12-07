# RESTRO NEX — PHASE 65: PRODUCTION CUTOVER PREPARATION & OWNER ACCEPTANCE PLAN

- **Release Candidate Branch:** `release/phase-64-rc1`
- **HEAD Commit:** `c9fe0a9894b4617a406b72b32e54c230ee6d72bb` (`c9fe0a9`)
- **Production Domain:** `https://www.restronexpos.com`
- **Approval Boundary:** **STOPPED BEFORE** production DB migration, Vercel production deployment, production Git `main` merge/push, app store publishing, or production data changes. All steps below require explicit owner approval before execution.

---

## 1. Git Reconciliation Plan

### Current Verified Refs
- `release/phase-64-rc1`: `c9fe0a9` (5 commits ahead of `main`)
- `main`: `b58b7e9` (Phase 58 deployed baseline, 28 commits ahead of common ancestor `52ab0d3`)
- `origin/main`: `5bb7337` (`Release: RestroNex Security and RLS Integration (#1)`, 1 squashed commit ahead of `52ab0d3`)
- `git rev-list --left-right --count main...origin/main`: `28` (local `main` ahead) / `1` (`origin/main` ahead)

### Safe Owner-Approved Reconciliation Commands
1. **Merge release candidate into local `main` (fast-forward from `b58b7e9`):**
   ```bash
   git checkout main
   git merge --ff-only release/phase-64-rc1
   ```
2. **Reconcile `origin/main` (`5bb7337`) without force-push or history rewrite:**
   - Pull `origin/main` with a merge commit favoring local `main` (`-X ours` only if `5bb7337`'s squashed diff conflicts with newer Phase 38–64 commits, after inspecting `git diff origin/main..main`), OR open a GitHub PR from `release/phase-64-rc1` -> `main`:
   ```bash
   git fetch origin
   git merge origin/main --no-ff -m "chore: reconcile origin/main (#1) with Phase 58-64 release candidate"
   git push origin main
   ```
- **Preservation Guarantee:** Uncommitted work in `/Users/ajayg/Documents/RESTRO NEX /restronex` (`feature/mobile-app-rebuild` `763a528`) and all existing phase branches remain untouched.

---

## 2. Production Migration Validation Report

- **Migration:** `prisma/migrations/20261207000001_user_appearance_preferences/migration.sql`
- **Exact SQL:**
  ```sql
  -- Phase 62: User-level appearance preferences (Light / Dark / System, accent, density, text scale)
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appearancePreferencesJson" TEXT;
  ```
- **Ordering & Idempotency:** Runs cleanly after `20261019152928_init` and all 11 `supabase/migrations/*.sql` files. Uses `ADD COLUMN IF NOT EXISTS`, making re-execution idempotent and non-blocking (metadata-only nullable `TEXT` column addition in PostgreSQL 17).
- **Isolated Staging Validation:** Verified on ephemeral PostgreSQL 17 under `restronex_app` (`NOBYPASSRLS`) via `npx tsx scripts/test-user-appearance-rls.ts` (**3/3 checks passed**: User A persistence, User A/B `FORCE RLS` isolation, cross-device re-read).
- **Rollback Implication:** Do **not** run `DROP COLUMN` during an emergency web rollback; `appearancePreferencesJson` is nullable, so the previous Phase 58 deployment (`82f2142`) safely ignores it.

### Production Backup & Migration Checklist (Owner Execution)
- [ ] Take a Supabase pre-release backup / PITR checkpoint on project `lyazkknncizzhqzamqmd`.
- [ ] Execute `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appearancePreferencesJson" TEXT;` against production Supabase.
- [ ] Verify column presence (`\d "User"`) and confirm existing `User` rows have `NULL` without locking or downtime.

---

## 3. Environment Readiness Matrix & Vercel Deployment Plan

### Required Production Environment Variables (Names Only — Secrets Redacted)
| Category | Variables Required in Vercel Production |
| --- | --- |
| **App & Domain** | `NEXT_PUBLIC_APP_URL` (`https://www.restronexpos.com`), `JWT_SECRET`, `CRON_SECRET`, `INVOICE_SIGNING_SECRET`, `PAYMENT_ENCRYPTION_KEY` |
| **Supabase / DB** | `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| **Clerk Auth** | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (`pk_live_...`), `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SIGNING_SECRET` |
| **Razorpay** | `NEXT_PUBLIC_RAZORPAY_KEY_ID`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| **WhatsApp / Meta** | `NEXT_PUBLIC_META_APP_ID`, `NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `META_INVOICE_UTILITY_TEMPLATE`, `META_GRAPH_API_VERSION` |

- **CORS & Security Headers (`next.config.ts`):** `NEXT_PUBLIC_APP_URL` drives `allowedCorsOrigin` and `allowedDevOrigins`; `X-Frame-Options: SAMEORIGIN`, `HSTS`, `nosniff`, and `Referrer-Policy` are enforced in production.
- **Deployment Steps (Owner Execution):**
  1. Confirm production env vars in Vercel Dashboard (`restronex` project) match the matrix above.
  2. Deploy approved `main` commit (`c9fe0a9` merged) to Vercel Production (`vercel --prod`).
  3. Run post-deploy health checks:
     - `GET https://www.restronexpos.com/api/health` → `200 OK`
     - `GET https://www.restronexpos.com/owner/login` → `200 OK`
     - `GET https://www.restronexpos.com/api/user/preferences` (unauthenticated) → `401 AUTH_MISSING_HEADER`
     - `POST https://www.restronexpos.com/api/webhooks/razorpay` (unsigned) → `401`

---

## 4. Android & iOS Build Readiness Report

| Platform | Config / IDs | Signing & Tooling Status | Exact Owner Build Command |
| --- | --- | --- | --- |
| **Android** | `com.restronex.pos` (`app.json`), `production` profile in `eas.json` (`EXPO_PUBLIC_API_BASE_URL=https://www.restronexpos.com`, `pk_live_...`) | **NOT BUILT** (`eas` CLI not installed in sandbox; original keystore preserved untouched) | `cd apps/mobile && eas build --platform android --profile production` |
| **iOS** | `com.restronex.pos`, `supportsTablet: true`, `usesAppleSignIn: true`, `userInterfaceStyle: "automatic"` | **NOT READY FOR STORE** (`NO_XCODE` in sandbox; no signed IPA or simulator/device QA yet) | `cd apps/mobile && eas build --platform ios --profile production` (plus Apple Developer provisioning & TestFlight QA) |

---

## 5. Manual Device & Hardware Acceptance Checklist

> **Current Status:** Physical Redmi Note 10S (`6XZXNZVKC68PYDEU`) & ESC/POS thermal printer hardware are **NOT TESTED** in Phase 65 (`adb` and printer hardware unavailable in sandboxed shell). Complete every box below before broad rollout:

- [ ] **Login & Session Persistence:** Google OAuth sign-in on Redmi Note 10S → cold restart app → verify `/api/mobile/context` restores active session without `SESSION EXPIRED` flash.
- [ ] **Owner Permissions & Outlet Selection:** Switch active outlet in Settings → verify POS, Orders, Inventory, and Reports scope to selected outlet.
- [ ] **Appearance System:** Toggle `LIGHT`, `DARK`, and `SYSTEM` on mobile Settings + web `/app/settings/appearance` → verify cross-device sync, accent presets (`EMERALD`, `TEAL`, `FOREST`, `AMBER`), density, and text scale.
- [ ] **POS, Orders, Menu, Inventory & KDS:** Create test order with add-ons → verify KOT in KDS → bump status → verify stock deduction in Inventory.
- [ ] **Realtime Bidirectional Sync:** Create/update menu item or order on website → verify mobile updates automatically; update on mobile → verify website updates.
- [ ] **Offline & Reconnect:** Disable Wi-Fi/cellular → queue draft operation → reconnect → verify offline queue drains without duplicates.
- [ ] **Printer Hardware (NOT TESTED in sandbox):** Discover Bluetooth/LAN printer → pair → Test Print → Kitchen KOT Print → Bill Print → Reprint from Orders history.

---

## 6. Release & Rollback Plan

1. **Previous Production Baseline:** Phase 58 deployment (`82f2142` on `main`, aliased to `https://www.restronexpos.com`).
2. **Instant Web Rollback:** Re-alias `https://www.restronexpos.com` in Vercel Dashboard (`Deployments` → previous Phase 58 deployment → `Promote to Production`).
3. **Database Compatibility:** `20261207000001_user_appearance_preferences` is additive and nullable. Rolling back web/mobile to Phase 58 works with the new column present; do **not** drop the column during rollback.
4. **Subscription & Payment Integrity Checks:** Verify `Subscription` and `SubscriptionPayment` records remain untouched; confirm `/api/webhooks/razorpay` rejects invalid signatures (`401`) and never downgrades paid active periods on unrelated failed orders.
5. **Mobile Compatibility:** Existing Phase 59+ mobile clients ignore `appearancePreferencesJson`; halt Play Store staged rollout or redistribute previous signed APK if any mobile regression appears.

---

## 7. Explicit Approval Gates (Owner Sign-Off Required)

1. Approve merging `release/phase-64-rc1` (`c9fe0a9`) into `main` and reconciling `origin/main` (`5bb7337`).
2. Approve taking Supabase backup and running `20261207000001_user_appearance_preferences/migration.sql` on production.
3. Approve Vercel Production deployment and post-deploy health checks.
4. Approve EAS production Android build (using original keystore) and physical Redmi + thermal printer acceptance before Play Store release.
