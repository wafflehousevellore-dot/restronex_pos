# RESTRO NEX — PHASE 18: FINAL OWNER CUTOVER PREFLIGHT RUNBOOK

> **Release Candidate:** `phase11-reconcile-wt` / `reconcile/phase-11-rc1` (Base `5e660ea` + 25 `origin/main` files + 4 Phase 12 fixes + `scripts/test-db-config.ts`)  
> **Production Target:** `https://www.restronexpos.com` (`restronex` / `prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk` / `team_hcCHY6xFMdLfQ912jxd5Pd6z` / `main` / Node.js `26.x`)  
> **Restrictions:** Read-only preflight only. Zero production merges, pushes, migrations, GitHub Release uploads, env changes, or deployments were executed.

---

## 1. Git Verification & File-Level Reconciliation Report

- **Proposed Merge Graph:**
  - Parent 1 (Fast-forwarded `main`): `b58b7e9` → `5e660ea` (`release/phase-64-rc1`) → Phase 11–12 commit (`reconcile/phase-11-rc1`).
  - Parent 2 (`origin/main`): `5bb7337713b810760139df763f6f1fa8e2dcbf5d` (`Release: RestroNex Security and RLS Integration (#1)`).
- **Exact File-Level Comparison vs `origin/main` (`5bb7337`):**
  - **Files only on `origin/main` not in our tree:** **`0`** (all 25 `origin/main`-only files — `.node-version`, `.nvmrc`, 4 `public/images/*.webp`, 16 `scripts/*.ts`, `src/app/global-error.tsx`, `src/components/auth/ClerkSessionGuard.tsx`, `src/components/auth/LoginSignOutSync.tsx` — are already staged on `reconcile/phase-11-rc1`).
  - **Migrations diff (`origin/main` → `reconcile/phase-11-rc1`):** Only additions (`A prisma/migrations/20261207000001_user_appearance_preferences/migration.sql`, `A supabase/migrations/20261205000001_platform_coupons_rls.sql`). Zero `origin/main` migrations are missing.
  - **Files modified (`223` files):** `origin/main` (`5bb7337`) is an older squashed snapshot from before Phases 38–67.
  - **What `git merge -s ours origin/main --no-ff` Discards:** It discards **only** the older `origin/main` (`5bb7337`) versions of those 223 superseded files (for example, `origin/main`'s older `src/app/layout.tsx` / `src/app/login/page.tsx` Clerk wiring, older `src/lib/db.ts`, older `prisma/schema.prisma`, and pre-Phase-64 UI/mobile code), while keeping 100% of our validated `reconcile/phase-11-rc1` tree and all 25 `origin/main`-only files. *(Note: `ClerkSessionGuard.tsx` and `LoginSignOutSync.tsx` are preserved as files, though unwired in `layout.tsx`/`login/page.tsx` per `release/phase-64-rc1`.)*

### Exact Git Commands (Owner Approval Required)
```bash
cd "/Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt"
git add src/components/app/inventory/BulkSalesManager.tsx \
        src/components/marketing/IndustryRatingsSection.tsx \
        src/components/ui/BarcodeScannerModal.tsx \
        src/lib/db.ts scripts/test-db-config.ts
git commit -m "chore(release): reconcile origin/main and resolve Phase 12 build/lint blockers"

git checkout main
git merge --ff-only reconcile/phase-11-rc1
git fetch origin
git merge -s ours origin/main --no-ff -m "chore: reconcile origin/main (#1) preserving validated Phase 11-18 RC1"
git push origin main
```

---

## 2. Backup Readiness

| Asset | Tooling Status | Backup Identifier / Procedure |
|---|---|---|
| **Android Keystore (`sGOIgm-rgm`)** | **READY** (`eas` CLI `wafflehousevellore` authenticated as Owner) | Project `34f558d4-5e31-4fcf-96ed-810040467e9b`, Credentials ID `sGOIgm-rgm`, Cert SHA-256 `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80`. Run `cd apps/mobile && npx eas-cli@latest credentials -p android` → `production-mobile` → `Keystore` → download to encrypted offline vault. |
| **Production Supabase (`lyazkknncizzhqzamqmd`)** | **MANUAL DASHBOARD** (`supabase` CLI not installed; `supabase_mcp` unsigned) | Open Supabase Dashboard (`lyazkknncizzhqzamqmd`) → **Database → Backups** → record latest PITR/snapshot timestamp & trigger manual backup before running migration. |

---

## 3. Database Migration Readiness (MUST PRECEDE `vercel --prod`)

- **Current Production Migration Status:** Unverified directly against live DB (read-only rule); however, Phase 58 production already runs `20261019152928_init` + `20261202000001_comprehensive_rls_and_app_role.sql`.
- **Required Migration:** [migration.sql](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/prisma/migrations/20261207000001_user_appearance_preferences/migration.sql):
  ```sql
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appearancePreferencesJson" TEXT;
  ```
- **Compatibility & Ordering:** Idempotent, additive, nullable `TEXT` (zero table rewrite/lock). **Must execute before `vercel --prod`** so `src/app/api/user/preferences/route.ts` never queries a missing column.
- **Pre/Post Check SQL:**
  ```sql
  SELECT column_name, data_type, is_nullable
  FROM information_schema.columns
  WHERE table_name = 'User' AND column_name = 'appearancePreferencesJson';
  -- Pre: 0 rows | Post: 1 row (text, YES)
  ```
- **Rollback Limitation:** On web rollback to `dpl_C8k9aMnFzqHsTxaTWJqi4tv5xK9Y`, **do not `DROP COLUMN`** (nullable column is safely ignored by Phase 58).

---

## 4. Vercel Environment Configuration Checklist (`restronex` / `prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk`)

- **Present in Production (`14` keys — DO NOT OVERWRITE):** `NEXT_PUBLIC_APP_URL`, `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `JWT_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `SENTRY_AUTH_TOKEN`.
- **Mandatory Missing Additions (`3`):**
  1. `ANDROID_MOBILE_APK_URL` (set via `vercel env add ANDROID_MOBILE_APK_URL production` to `https://github.com/wafflehousevellore-dot/restronex_pos/releases/download/mobile-v1.1.0/RestroNex-Mobile-production-v1.1.0.apk`).
  2. `CLERK_WEBHOOK_SIGNING_SECRET` (copy from Clerk Production Dashboard → Webhooks `https://www.restronexpos.com/api/webhooks/clerk`).
  3. `CRON_SECRET` (fresh 32-byte random hex: `openssl rand -hex 32`).
- **Do Not Change:** Leave `PAYMENT_ENCRYPTION_KEY` unset (preserves `RAZORPAY_KEY_SECRET` decryption compatibility for existing `TenantPaymentGatewayConfig` rows).

---

## 5. GitHub Releases APK Distribution Steps (Replacing Cloudflare R2)

- **Provider:** Public GitHub Releases on `wafflehousevellore-dot/restronex_pos` (`gh` CLI has `wafflehousevellore-dot` authenticated with `repo` scope).
- **Pre-Upload Checksum Verification:**
  `shasum -a 256 "/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-Mobile-production-v1.1.0.apk"`
  → `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1`
- **Publish Release & Asset (Owner Approval Required):**
  ```bash
  gh auth switch --user wafflehousevellore-dot
  gh release create mobile-v1.1.0 \
    "/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-Mobile-production-v1.1.0.apk" \
    --repo wafflehousevellore-dot/restronex_pos \
    --title "RestroNex Mobile v1.1.0" \
    --notes "Signed production APK (com.restronex.mobile v1.1.0, versionCode 2, SHA-256: 9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1)"
  ```

---

## 6. Vercel Deployment, Health Checks & Rollback

1. **Deploy (`restronex` project, `main` branch):**
   ```bash
   cd "/Users/ajayg/Documents/RESTRO NEX /restronex"   # linked to prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk
   vercel --prod
   ```
   *(Or trigger Production Deploy of `main` in Vercel Dashboard for `restronex`.)*
2. **Post-Deploy Health & Download Verification:**
   ```bash
   curl -sf https://www.restronexpos.com/api/health
   curl -sfI https://www.restronexpos.com/download
   curl -sf https://www.restronexpos.com/api/releases/android
   curl -sfL -o /tmp/prod-mobile.apk https://www.restronexpos.com/downloads/restronex-mobile-latest.apk
   shasum -a 256 /tmp/prod-mobile.apk   # must equal 9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1
   ```
3. **Rollback Procedure:**
   - **Web:** Promote `dpl_C8k9aMnFzqHsTxaTWJqi4tv5xK9Y` in Vercel Dashboard (`restronex`).
   - **Database:** Keep `User.appearancePreferencesJson` (nullable, no-op on Phase 58).
   - **APK:** Remove `ANDROID_MOBILE_APK_URL` (`vercel env rm ANDROID_MOBILE_APK_URL production`) to fail closed (`503`).

---

## 7. Owner Approvals Required

- [ ] Approve EAS keystore (`sGOIgm-rgm`) & Supabase (`lyazkknncizzhqzamqmd`) backups
- [ ] Approve Git commit, `main` fast-forward + `-s ours` merge, and `git push origin main`
- [ ] Approve `20261207000001_user_appearance_preferences` SQL execution on production Supabase
- [ ] Approve GitHub Release `mobile-v1.1.0` publication + APK asset upload + Vercel Production env additions (`ANDROID_MOBILE_APK_URL`, `CLERK_WEBHOOK_SIGNING_SECRET`, `CRON_SECRET`)
- [ ] Approve `vercel --prod` deployment and post-deploy smoke testing
