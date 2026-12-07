# RESTRO NEX — FINAL EXECUTION: RC1 PRODUCTION RELEASE PREPARATION REPORT

- **Release Candidate Branch:** `release/phase-64-rc1`
- **Audited Base Commit:** `ed7488cb5b067aaf7c0194181c99051e6da343ad` (`ed7488c`)
- **Production Domain:** `https://www.restronexpos.com`
- **Supabase Project:** `lyazkknncizzhqzamqmd`
- **Overall Status:** **READY WITH EXPLICIT CONDITIONS (STOPPED AT PRODUCTION APPROVAL GATES)**

---

## 1. Safe Git Integration & PR Preparation

- **Current Refs:**
  - `release/phase-64-rc1`: `ed7488c` (6 commits ahead of `main`: `afdb8ef`, `45dd1aa`, `ea453de`, `1d28ae5`, `c9fe0a9`, `ed7488c`)
  - `main`: `b58b7e9` (28 commits ahead of common ancestor `52ab0d3`)
  - `origin/main`: `5bb7337` (`Release: RestroNex Security and RLS Integration (#1)`, 1 squashed commit ahead of `52ab0d3`)
- **Tooling Note:** `gh` CLI could not read `~/.config/gh/config.yml` inside the sandbox (`operation not permitted`) and outbound network to GitHub is blocked, so no remote branch/PR was pushed automatically.
- **Ready-to-Run Owner PR / Reconciliation Commands (Non-Destructive):**
  ```bash
  # 1. Push the release candidate branch (never force-push)
  git push -u origin release/phase-64-rc1

  # 2. Open PR on GitHub: release/phase-64-rc1 -> main
  #    Title: "release(rc1): integrate Phases 60-65 (mobile parity, realtime sync, appearance system)"
  #    Or reconcile locally with owner approval:
  git checkout main
  git merge --ff-only release/phase-64-rc1
  git fetch origin
  git merge origin/main --no-ff -m "chore: reconcile origin/main (#1) with Phases 58-65 RC1"
  git push origin main
  ```
- **Preserved Work:** Main repo `/Users/ajayg/Documents/RESTRO NEX /restronex` (`feature/mobile-app-rebuild` `763a528`) and all existing branches remain untouched.

---

## 2. Vercel Production Environment Verification Checklist (All 23 Variables — No Secrets)

Verify every variable below is configured in **Vercel Dashboard → `restronex` → Settings → Environment Variables (Production)** before deploying:

| # | Variable Name | Expected Production Target / Format |
| --- | --- | --- |
| 1 | `NEXT_PUBLIC_APP_URL` | `https://www.restronexpos.com` |
| 2 | `DATABASE_URL` | Production Supabase `lyazkknncizzhqzamqmd` pooler/direct Postgres URL (`restronex_app` / app user) |
| 3 | `NEXT_PUBLIC_SUPABASE_URL` | `https://lyazkknncizzhqzamqmd.supabase.co` |
| 4 | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Production Supabase anon key |
| 5 | `SUPABASE_SERVICE_ROLE_KEY` | Production Supabase service role key (server-only) |
| 6 | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `pk_live_...` (`clerk.restronexpos.com`) |
| 7 | `CLERK_PUBLISHABLE_KEY` | `pk_live_...` (`clerk.restronexpos.com`) |
| 8 | `CLERK_SECRET_KEY` | `sk_live_...` (server-only) |
| 9 | `CLERK_WEBHOOK_SIGNING_SECRET` | `whsec_...` for `/api/webhooks/clerk` |
| 10 | `JWT_SECRET` | Strong 32+ char production signing secret (staff/internal tokens) |
| 11 | `NEXT_PUBLIC_RAZORPAY_KEY_ID` | `rzp_live_...` |
| 12 | `RAZORPAY_KEY_ID` | `rzp_live_...` |
| 13 | `RAZORPAY_KEY_SECRET` | Live Razorpay secret (server-only) |
| 14 | `RAZORPAY_WEBHOOK_SECRET` | Live webhook secret for `/api/webhooks/razorpay` |
| 15 | `NEXT_PUBLIC_META_APP_ID` | Meta WhatsApp App ID |
| 16 | `NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID` | Meta Embedded Signup Config ID |
| 17 | `META_APP_SECRET` | Meta App Secret (server-only) |
| 18 | `WHATSAPP_VERIFY_TOKEN` | Webhook verification token for `/api/webhooks/whatsapp` |
| 19 | `META_INVOICE_UTILITY_TEMPLATE` | Approved WhatsApp utility template name |
| 20 | `META_GRAPH_API_VERSION` | Graph API version (e.g. `v21.0`) |
| 21 | `PAYMENT_ENCRYPTION_KEY` | AES encryption key for payment config |
| 22 | `INVOICE_SIGNING_SECRET` | HMAC secret for `/api/invoices/*` & `/invoice/[token]` |
| 23 | `CRON_SECRET` | Bearer secret for scheduled jobs (`/api/jobs/process`, `/api/subscription/reminders`) |

---

## 3. Supabase Production Backup & Migration Procedure

- **Staging Validation (`VERIFIED`):** `npx tsx scripts/test-user-appearance-rls.ts` passed **3/3 checks** on isolated PostgreSQL 17 under `restronex_app` (`NOBYPASSRLS`).
- **Migration File:** `prisma/migrations/20261207000001_user_appearance_preferences/migration.sql`
  ```sql
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appearancePreferencesJson" TEXT;
  ```
- **Owner Execution Steps (Production `lyazkknncizzhqzamqmd`):**
  1. **Backup:** Create a manual Supabase PITR/snapshot checkpoint in Supabase Dashboard (`lyazkknncizzhqzamqmd` → Database → Backups) before running DDL.
  2. **Apply Migration:** Execute `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appearancePreferencesJson" TEXT;` in Supabase SQL Editor (or `npx prisma migrate deploy` with production `DIRECT_URL`).
  3. **Verify:** Run `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'User' AND column_name = 'appearancePreferencesJson';` → expect 1 row (`text`, `YES`).
  4. **Recovery Consideration:** Do **not** run `DROP COLUMN` if rolling back web/mobile; Phase 58 ignores the nullable column safely.

---

## 4. Original Android Signing-Key Recovery Path (Read-Only Investigation)

- **Inspected:** `apps/mobile/android/app/build.gradle` (lines 100–134) and `apps/mobile/eas.json`.
- **Findings:**
  - Local Gradle `signingConfigs.release` reads `RESTRONEX_UPLOAD_STORE_FILE`, `RESTRONEX_UPLOAD_KEY_ALIAS`, `RESTRONEX_UPLOAD_STORE_PASSWORD`, and `RESTRONEX_UPLOAD_KEY_PASSWORD` from Gradle properties or env vars.
  - Only `debug.keystore` is present in `apps/mobile/android/app/`; if `RESTRONEX_UPLOAD_STORE_FILE` is unset locally, `buildTypes.release` falls back to `debug.keystore` (never valid for Play Store).
- **Recovery / Build Path (Without Replacing Keys):**
  1. **EAS Managed Credentials (Preferred):** Run `cd apps/mobile && eas credentials -p android` (authenticated as the owner's Expo account) to inspect/use the original remote upload keystore, then build via `eas build --platform android --profile production`.
  2. **Local Keystore:** Supply the original `.keystore` / `.jks` path and passwords via `RESTRONEX_UPLOAD_*` env vars (never commit them).
  3. **If Original Upload Key Is Lost (Play App Signing):** Request an official upload key reset in **Google Play Console → Setup → App integrity → Request upload key reset** (never generate an unapproved replacement key).

---

## 5. Redmi Note 10S (`6XZXNZVKC68PYDEU`) Manual Acceptance Checklist

> **Current Status:** **NOT TESTED** (`adb` unavailable in sandbox). Execute on physical Redmi Note 10S before Play Store rollout:

- [ ] **Install & Launch:** Install signed APK/AAB (`com.restronex.pos`) and verify RestroNex splash + launch without crash.
- [ ] **Google OAuth & Session Persistence:** Sign in with `ajaydpi2005@gmail.com` → verify `/api/mobile/context` loads OWNER membership → force-close & cold-relaunch → verify session persists without `SESSION EXPIRED` flash.
- [ ] **Outlet & Permissions:** Switch active outlet in Settings → verify Dashboard, POS, Orders, Inventory, and Reports scope to the chosen outlet.
- [ ] **Appearance Modes:** Test `LIGHT`, `DARK`, and `SYSTEM` (toggle MIUI Dark Mode) + Accent presets (`EMERALD`, `TEAL`, `FOREST`, `AMBER`), Density (`COMFORTABLE`, `COMPACT`), and Text Scale (`DEFAULT`, `LARGE`) → verify live UI update and cross-device sync with web `/app/settings/appearance`.
- [ ] **Core Workflows:** POS cart + add-ons + GST + order creation → KDS bump (`NEW` → `PREPARING` → `READY`) → Inventory barcode lookup & stock adjustment.
- [ ] **Offline & Reconnect:** Enable Airplane Mode → create offline draft → disable Airplane Mode → verify offline queue syncs once without duplicates.
- [ ] **MIUI-Specific Checks:** Verify no MIUI battery-saver / background-restriction kill interrupts SSE/network recovery; document any MIUI permission prompt required for Bluetooth/Camera.

---

## 6. Printer Hardware Acceptance Checklist

> **Current Status:** **NOT TESTED** (no physical ESC/POS Bluetooth/LAN/USB printer attached).

- [ ] **Discovery & Pairing:** Scan and discover Bluetooth / LAN thermal printer in `(app)/printers.tsx` (`80mm` / `58mm`).
- [ ] **Test Print:** Trigger **Test Print** → verify crisp character alignment and paper cut/feed.
- [ ] **Kitchen Print (KOT):** Place POS order → verify kitchen KOT prints automatically or via print queue.
- [ ] **Receipt / Bill Print:** Complete payment → verify itemized bill with GST, total, and restaurant name prints cleanly.
- [ ] **Reprint & Queue Retry:** Open `(app)/orders.tsx` → tap **Reprint Bill**; test retry on a failed print job in `(app)/printers.tsx`.

---

## 7. Browser Visual Acceptance Checklist (Light, Dark & System)

> **Current Status:** **BLOCKED** in built-in webview sandbox (`NAVIGATION_BLOCKED` on Clerk dev handshake redirect back to `localhost`). Execute in desktop Chrome/Safari against staging or post-deploy production:

- [ ] **Public Pages (`/`, `/pricing`, `/owner/login`):** Verify Light Mode, Dark Mode (`#0B1411` background, `#12201B` cards, `#ECF5F0` text), and System Mode (`prefers-color-scheme`) with zero FOUC on reload.
- [ ] **App Shell & Settings (`/app/settings/appearance`, `/app/dashboard`, `/app/pos`, `/app/orders`, `/app/kitchen`, `/app/reports`):** Verify sidebar, modals, forms, tables, and charts maintain readable contrast in both themes and across all 4 accent presets (`EMERALD`, `TEAL`, `FOREST`, `AMBER`), `COMPACT` density, and `LARGE` text scale.
- [ ] **Cross-Device Sync:** Change theme on web → reload mobile Settings → verify mobile adopts the exact saved preference (and vice versa).

---

## 8. Deployment, Webhook, Health-Check, Monitoring & Rollback

1. **Deploy (`Owner Action`):** Merge `release/phase-64-rc1` into `main`, apply Supabase migration, deploy `main` to Vercel Production (`vercel --prod`).
2. **Post-Deploy Health & Webhook Checks:**
   - `curl -sI https://www.restronexpos.com/api/health` → `200 OK`
   - `curl -sI https://www.restronexpos.com/owner/login` → `200 OK`
   - `curl -s https://www.restronexpos.com/api/user/preferences` → `401` (`AUTH_MISSING_HEADER`)
   - `curl -s -X POST https://www.restronexpos.com/api/webhooks/razorpay -H "Content-Type: application/json" -d '{}'` → `401` (signature enforced)
3. **Monitoring:** Watch Vercel Function Logs, Sentry error rate, and Supabase Postgres logs for 30 minutes post-cutover.
4. **Rollback:** In Vercel Dashboard, promote previous Phase 58 deployment (`82f2142`) to `https://www.restronexpos.com`. Leave `User.appearancePreferencesJson` in place (nullable, ignored by Phase 58).

---

## 9. Exact Owner Approvals Required to Proceed

1. Approve Git PR/merge (`release/phase-64-rc1` → `main`) and `origin/main` reconciliation.
2. Approve Vercel Production env verification (23 variables) and deployment.
3. Approve Supabase production backup (`lyazkknncizzhqzamqmd`) and `20261207000001_user_appearance_preferences` migration.
4. Approve EAS production Android build (`eas build --platform android --profile production`) using original credentials, followed by physical Redmi + printer + browser visual acceptance before Play Store rollout.
