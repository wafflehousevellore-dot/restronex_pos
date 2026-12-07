# RESTRO NEX — PHASE 17: CONTROLLED PRODUCTION RELEASE PLAN

> **Target Production:** `https://www.restronexpos.com` | Vercel `restronex` (`prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk`, Team `team_hcCHY6xFMdLfQ912jxd5Pd6z`, Branch `main`, Node.js `26.x`)  
> **Release Candidate:** `phase11-reconcile-wt` / `reconcile/phase-11-rc1` (Base `5e660ea` + 25 `origin/main` files + 4 Phase 12 fixes + `scripts/test-db-config.ts`)  
> **Safety Boundary:** Zero production merges, pushes, migrations, GitHub Release uploads, env changes, or deployments were executed.

---

## Final Release Gate Status

**`READY FOR OWNER CUTOVER APPROVAL (WITH 4 PRE-DEPLOY OWNER ACTIONS)`**

The exact integration, migration, build, lint, download-endpoint, and isolated PostgreSQL 17 RLS sequence was rehearsed end-to-end in an isolated temporary worktree (`rehearsal/phase-17-check`) with **zero conflicts** and **100% pass rate**.

---

## 1. Exact Release Commit & Git Reconciliation Strategy

- **Base Commit:** `5e660eae2e2280dba31a668652c4519c6a68fdca` (`release/phase-64-rc1`)
- **Local `main`:** `b58b7e965383ecc34653fdd0b883c72642a6af03` (19 commits behind `5e660ea`, clean fast-forward)
- **`origin/main`:** `5bb7337713b810760139df763f6f1fa8e2dcbf5d` (1 squashed commit `#1` ahead of `52ab0d3`)
- **Reconciliation Strategy Verified in Rehearsal:**
  During rehearsal, `-X ours` still pulled non-conflicting `origin/main` diffs across 58 files, whereas **`git merge -s ours origin/main --no-ff`** preserves the exact validated `reconcile/phase-11-rc1` tree (which already includes all 25 `origin/main`-only files cleanly) with zero unintended regressions:
  ```bash
  # 1. Commit reconciled state in phase11-reconcile-wt (reconcile/phase-11-rc1):
  git add src/components/app/inventory/BulkSalesManager.tsx \
          src/components/marketing/IndustryRatingsSection.tsx \
          src/components/ui/BarcodeScannerModal.tsx \
          src/lib/db.ts scripts/test-db-config.ts
  git commit -m "chore(release): reconcile origin/main and resolve Phase 12 build/lint blockers"

  # 2. Fast-forward main and record origin/main merge non-destructively:
  git checkout main
  git merge --ff-only reconcile/phase-11-rc1
  git fetch origin
  git merge -s ours origin/main --no-ff -m "chore: reconcile origin/main (#1) preserving validated Phase 11-17 RC1"
  git push origin main
  ```

---

## 2. Database Migration Sequence, Locking & Rollback

- **Only Migration Since `main` (`b58b7e9`):** [migration.sql](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/prisma/migrations/20261207000001_user_appearance_preferences/migration.sql)
  ```sql
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appearancePreferencesJson" TEXT;
  ```
- **Risk & Ordering:** Additive, nullable `TEXT` column, idempotent (`IF NOT EXISTS`), zero table rewrite/lock risk in PostgreSQL 17. **MUST run BEFORE `vercel --prod`** because `src/app/api/user/preferences/route.ts` selects `User.appearancePreferencesJson`.
- **Verification SQL:**
  - Pre-check: `SELECT column_name FROM information_schema.columns WHERE table_name='User' AND column_name='appearancePreferencesJson';` → `0` rows.
  - Post-check: Expect `1` row (`text`, `IS_NULLABLE = YES`).
- **Rollback:** Leave column in place (Phase 58 ignores nullable column — **never `DROP COLUMN`**).

---

## 3. Production Integration & Environment Variables

- **Already Present in Production (`14` keys on `restronex`):** `NEXT_PUBLIC_APP_URL`, `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `JWT_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `SENTRY_AUTH_TOKEN`.
- **Required Owner Additions Before/During Cutover (`3`):**
  1. `ANDROID_MOBILE_APK_URL` → set to the verified GitHub Releases asset URL (`https://github.com/wafflehousevellore-dot/restronex_pos/releases/download/mobile-v1.1.0/RestroNex-Mobile-production-v1.1.0.apk`).
  2. `CLERK_WEBHOOK_SIGNING_SECRET` → copy from Clerk Production Dashboard (`https://www.restronexpos.com/api/webhooks/clerk`).
  3. `CRON_SECRET` → fresh 32-byte random hex for `/api/jobs/process` & `/api/subscription/reminders`.
- **Preserve Unchanged (`DO NOT ROTATE BLINDLY`):**
  - `PAYMENT_ENCRYPTION_KEY`: leave unset unless migrating existing encrypted `TenantPaymentGatewayConfig.keySecretEncrypted` rows (currently uses `RAZORPAY_KEY_SECRET` fallback in [encryption.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/lib/encryption.ts#L13-L22)).
  - `INVOICE_SIGNING_SECRET`: optional (falls back to `CLERK_SECRET_KEY`).
- **Optional Feature-Specific:** Meta/WhatsApp (`6` keys) remain optional and disabled until owner supplies approved Meta App credentials.

---

## 4. Android APK GitHub Releases Distribution Procedure (Replacing Cloudflare R2)

- **Selected Provider:** **GitHub Releases** on public repository `wafflehousevellore-dot/restronex_pos` (Cloudflare R2 removed per Phase 19 decision; "Postrangel" unidentifiable). `gh` CLI already has `wafflehousevellore-dot` authenticated (`repo` scope).
- **Verified Artifact:** `RestroNex-Mobile-production-v1.1.0.apk` (`com.restronex.mobile`, `1.1.0`, `versionCode: 2`), `126,727,132` bytes (~120.9 MiB, under GitHub's 2 GiB asset limit), SHA-256 `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1`, V2 Cert `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80`.
- **Release Publish Command (Owner):**
  ```bash
  gh auth switch --user wafflehousevellore-dot
  gh release create mobile-v1.1.0 \
    "/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-Mobile-production-v1.1.0.apk" \
    --repo wafflehousevellore-dot/restronex_pos \
    --title "RestroNex Mobile v1.1.0" \
    --notes "Signed production APK (com.restronex.mobile v1.1.0, versionCode 2, SHA-256: 9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1)"
  ```

---

## 5. Staging Release Rehearsal Evidence (Executed in Isolated `/tmp/phase17-rehearsal-wt`)

All checks executed on rehearsal merge commit `d4d2f97` (later removed cleanly after verification):
- **Git Integration (`git merge -s ours origin/main`):** **PASS** (`0` conflicts, `30` files committed on `c08fcf6`, merged on `d4d2f97`).
- **DB Config Regression (`npx tsx scripts/test-db-config.ts`):** **PASS (`4/4` assertions)**.
- **TypeScript (`npx tsc --noEmit`):** **PASS (`exit 0`)**.
- **ESLint (`npm run lint`):** **PASS (`exit 0`, `0` errors)**.
- **Next.js Production Build (`env -u DATABASE_URL npm run build`):** **PASS (`exit 0`, `140/140` static pages)**.
- **Download Route Handler:** **PASS** (`503` fail-closed without R2 URL; `302` redirect with `ANDROID_MOBILE_APK_URL`).
- **Isolated PostgreSQL 17 RLS:**
  - `npx tsx scripts/test-user-appearance-rls.ts`: **PASS (`3/3`)**.
  - `npx tsx scripts/test-postgres-rls.ts`: **PASS (`13/13` scenarios, `77/77` tables, `308` policies, `0` errors)**.

---

## 6. Backup, Rollback & Outstanding Owner Approvals

- **Backups:** (1) Download EAS keystore `sGOIgm-rgm` (`apps/mobile` → `npx eas-cli@latest credentials -p android`), (2) Create Supabase PITR/manual backup (`lyazkknncizzhqzamqmd`).
- **Rollback:** Promote previous deployment (`dpl_C8k9aMnFzqHsTxaTWJqi4tv5xK9Y`) in Vercel; leave `User.appearancePreferencesJson` in place; unset `ANDROID_MOBILE_APK_URL` to fail closed (`503`).
- **Owner Approvals Required:**
  - [ ] Approve EAS keystore & Supabase backups
  - [ ] Approve `reconcile/phase-11-rc1` commit, `main` merge (`-s ours`), and `git push origin main`
  - [ ] Approve `20261207000001_user_appearance_preferences` migration before deploy
  - [ ] Approve GitHub Release `mobile-v1.1.0` publication (`wafflehousevellore-dot/restronex_pos`), set `ANDROID_MOBILE_APK_URL`, `CLERK_WEBHOOK_SIGNING_SECRET`, and `CRON_SECRET` in Vercel Production
  - [ ] Approve `vercel --prod` deployment and post-deploy smoke checks (`https://www.restronexpos.com/api/health`, `/downloads/restronex-mobile-latest.apk` SHA-256, Android POS/print smoke test)
