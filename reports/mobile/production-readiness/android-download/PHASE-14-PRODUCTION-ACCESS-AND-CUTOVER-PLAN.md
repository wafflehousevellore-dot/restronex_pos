# RESTRO NEX — PHASE 14: PRODUCTION ACCESS HANDOFF & CONTROLLED CUTOVER PLAN

> **Worktree / Branch:** `phase11-reconcile-wt` / `reconcile/phase-11-rc1` (`5e660ea`)  
> **Execution Boundary:** Preparation & handoff only. No Git merge/push, production DB migration, R2 upload, Vercel env/deploy change, or signing-key replacement was executed.

---

## 1. Confirmed Facts & Preserved Release State

### Git & Branch State (`VERIFIED`)
- **Active Branch (`phase11-reconcile-wt`):** `reconcile/phase-11-rc1` at `5e660eae2e2280dba31a668652c4519c6a68fdca` (`5e660ea`)
  - **Staged (`25` `origin/main` files):** `.node-version`, `.nvmrc`, 4 `public/images/*.webp`, 16 `scripts/*.ts`, `src/app/global-error.tsx`, `src/components/auth/ClerkSessionGuard.tsx`, `src/components/auth/LoginSignOutSync.tsx`.
  - **Unstaged (`4` Phase 12 fixes):** [BulkSalesManager.tsx](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/components/app/inventory/BulkSalesManager.tsx), [IndustryRatingsSection.tsx](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/components/marketing/IndustryRatingsSection.tsx), [BarcodeScannerModal.tsx](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/components/ui/BarcodeScannerModal.tsx), [db.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/lib/db.ts).
  - **Untracked:** [test-db-config.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/scripts/test-db-config.ts), plus Phase 11–14 reports under `reports/mobile/production-readiness/android-download/`.
- **Preserved Branches (untouched):**
  - `release/phase-64-rc1`: `5e660eae2e2280dba31a668652c4519c6a68fdca`
  - `main`: `b58b7e965383ecc34653fdd0b883c72642a6af03`
  - `origin/main`: `5bb7337713b810760139df763f6f1fa8e2dcbf5d`
  - Original Repo (`feature/mobile-app-rebuild`): `763a5283a216e0366ae013616324cbd28b267287`

### Preserved Phase 13 Validation Evidence
- **PostgreSQL 17.10 Isolated RLS Suite (`NOBYPASSRLS` `restronex_app`):** **84/84** checks/scenarios passed (`0` errors) — `test-user-appearance-rls` (`3/3`), `test-postgres-rls` (`13/13`, `77/77` tables, `308` policies), `test-identity-tenant-outlet-rls-integration` (`18/18`), `test-orders-rls-integration` (`12/12`), `test-menu-inventory-rls-integration` (`16/16`), `test-floor-kds-rls-integration` (`22/22`).
- **Build, Lint & TypeScript:** `test-db-config.ts` (`4/4`), `tsc --noEmit` (`0` errors), `npm run lint` (`0` errors, `489` warnings), `env -u DATABASE_URL npm run build` (`exit 0`, `140/140` static pages).
- **APK Integrity:** `RestroNex-Mobile-production-v1.1.0.apk` (`com.restronex.mobile`, `1.1.0`, `versionCode: 2`) File SHA-256 `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1`, V2 Signer Cert SHA-256 `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80`; legacy `com.restronex.pos` (`d7b893e9...` / `06587dcb...`) untouched.

---

## 2. Vercel Owner Handoff & Authorization Checklist

- **Current Access (`BLOCKED` for production):** Authenticated Vercel MCP account `ajaydpi2005@gmail.com` (`team_LfXA8D3sWirqJbZbYQA0z4Dq` — `ajaydpi2005-6088's projects`) only exposes `restro-nex` (`prj_UBeVRa4ptpZHT56b3D0wcodGNPdv`, domain `restro-nex.vercel.app`, `envs: []`). It does **not** own `restronexpos.com` or `www.restronexpos.com` (`76.76.21.21`).
- **Required Owner Authorization:**
  - [ ] Switch Vercel CLI / MCP / Dashboard session to the **Vercel team/account that owns `restronexpos.com` and `www.restronexpos.com`** (or grant this account read/deploy access to that team & project).
  - [ ] Confirm the exact production Vercel **Team ID** and **Project ID** bound to `www.restronexpos.com`.
  - [ ] Confirm whether `ClerkSessionGuard` / `LoginSignOutSync` should remain unstaged/unwired (`release/phase-64-rc1` behavior) or be wired before commit.

---

## 3. Production Configuration Verification Checklist (Once Authorized — Names Only, No Secrets)

All items below are currently **`BLOCKED`** pending Vercel production team access:
- [ ] **Project & Domain:** Verify `www.restronexpos.com` and `restronexpos.com` are attached to the target Vercel project's **Production** branch (`main`).
- [ ] **Node.js Runtime:** Verify Project Settings Node.js version aligns with `.node-version` / `.nvmrc` (`26.3.0` / `>=26.0.0 <27.0.0`; note unrelated `restro-nex` had `24.x`).
- [ ] **App & Security (5):** `NEXT_PUBLIC_APP_URL` (`https://www.restronexpos.com`), `JWT_SECRET`, `CRON_SECRET`, `INVOICE_SIGNING_SECRET`, `PAYMENT_ENCRYPTION_KEY` present in **Production**.
- [ ] **Supabase (4):** `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` present in **Production**.
- [ ] **Clerk (4 + Callback):** `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (`pk_live_...`), `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` (`sk_live_...`), `CLERK_WEBHOOK_SIGNING_SECRET` present in **Production**; `restronexmobile://sso-callback` allowed in Clerk Production Dashboard.
- [ ] **Razorpay (4):** `NEXT_PUBLIC_RAZORPAY_KEY_ID`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` present in **Production**.
- [ ] **Meta / WhatsApp (6):** `NEXT_PUBLIC_META_APP_ID`, `NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `META_INVOICE_UTILITY_TEMPLATE`, `META_GRAPH_API_VERSION` present in **Production**.
- [ ] **Sentry:** Confirm `NEXT_PUBLIC_SENTRY_DSN` (optional override; fallback DSN is configured in `sentry.{client,edge,server}.config.ts`).
- [ ] **Android APK R2 URL:** Confirm `ANDROID_MOBILE_APK_R2_URL` points to `https://<r2-public-domain>/releases/android/restronex-mobile-latest.apk` so `resolveR2ApkUrl("mobile")` does not fall back to legacy `ANDROID_APK_R2_URL`.

---

## 4. Controlled Cutover Plan (Prepared — Not Executed)

1. **Keystore & Database Backups (Owner):**
   - Back up EAS remote keystore `sGOIgm-rgm` (`apps/mobile` → `npx eas-cli@latest credentials -p android`).
   - Create a manual Supabase backup / PITR checkpoint (`lyazkknncizzhqzamqmd`).
2. **Git Reconciliation & Merge (Owner):**
   ```bash
   # In phase11-reconcile-wt (reconcile/phase-11-rc1):
   git add src/components/app/inventory/BulkSalesManager.tsx \
           src/components/marketing/IndustryRatingsSection.tsx \
           src/components/ui/BarcodeScannerModal.tsx \
           src/lib/db.ts scripts/test-db-config.ts
   git commit -m "chore(release): reconcile origin/main and resolve Phase 12 build/lint blockers"

   git checkout main
   git merge --ff-only reconcile/phase-11-rc1
   git fetch origin
   git merge origin/main --no-ff -X ours -m "chore: reconcile origin/main (#1) with Phase 58-67 RC1"
   git push origin main
   ```
3. **Production Database Migration (Owner — MUST PRECEDE DEPLOY):**
   - Pre-check `information_schema.columns` for `User.appearancePreferencesJson` (expect `0` rows).
   - Apply [migration.sql](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/prisma/migrations/20261207000001_user_appearance_preferences/migration.sql): `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appearancePreferencesJson" TEXT;`.
   - Post-check `information_schema.columns` (expect `1` row: `text`, `IS_NULLABLE = YES`).
4. **Android APK R2 Upload (Owner):**
   ```bash
   npx wrangler r2 object put restronex-assets/releases/android/restronex-mobile-latest.apk \
     --file="/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-Mobile-production-v1.1.0.apk" \
     --content-type="application/vnd.android.package-archive"
   ```
5. **Vercel Production Deployment (Owner):**
   - Verify all Production env vars (Section 3) and deploy `vercel --prod` from reconciled `main` (in the `www.restronexpos.com` project).
6. **Post-Deployment & APK Verification (Owner):**
   - `curl -sI https://www.restronexpos.com/api/health` → `200 OK`
   - `curl -sI https://www.restronexpos.com/download` → `200 OK`
   - `curl -s https://www.restronexpos.com/api/releases/android` → `com.restronex.mobile`, `1.1.0`, `sha256: 9472f748...`
   - `curl -sIL https://www.restronexpos.com/downloads/restronex-mobile-latest.apk` → `200 OK`, downloaded `shasum -a 256` equals `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1`.
   - Install on Android device via `https://www.restronexpos.com/download`, sign in via Clerk, and smoke-test outlet selection, POS order creation, appearance sync, and thermal printing.

---

## 5. Rollback Procedure & Outstanding Risks

- **Web Rollback:** Promote the previous Production deployment in the `www.restronexpos.com` Vercel Dashboard.
- **Database Rollback:** Leave `User.appearancePreferencesJson` in place (nullable, ignored by prior builds — **do not `DROP COLUMN`**).
- **APK Distribution Rollback:** Unset `ANDROID_MOBILE_APK_R2_URL` (fails closed `503 APK_NOT_PUBLISHED`) and purge Cloudflare cache if needed; legacy `com.restronex.pos` stays untouched.
- **Outstanding Risks:**
  1. Production Vercel env vars & `www.restronexpos.com` project settings are `BLOCKED` / unverified until owner grants access to the production Vercel team.
  2. Physical-device POS order persistence, inventory stock mutation, and thermal printer output remain pending post-cutover smoke testing (as documented in Phase 8).
