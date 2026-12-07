# RESTRO NEX — PHASE 26: COMPLETE BACKUP VERIFICATION & RELEASE EXECUTION PLAN

> **Worktree / Branch:** `phase11-reconcile-wt` / `reconcile/phase-11-rc1` (Base `5e660ea`)  
> **Distribution Mode:** Android APK-Only (`https://www.restronexpos.com` → GitHub Releases `wafflehousevellore-dot/restronex_pos`)  
> **Boundaries:** Zero production deployments, DB migrations, env changes, APK publications, commits, merges, or pushes were executed.

---

## Priority 1 — EAS Keystore Backup Verification (`PASS — GENUINELY RECOVERABLE`)

| Verification Check | Observed Evidence |
|---|---|
| **Protected File Path** | `/Users/ajayg/.restronex-vault/android/sGOIgm-rgm/@wafflehousevellore__restronex-pos.jks` (outside all Git repositories) |
| **Size & File SHA-256** | `2,194` bytes \| `80c81c2f805a8c73cdb5c3c8ee2961099c57966e808f630a1b5132344aa29a27` |
| **Keystore Format & Entry** | `Java KeyStore` (`JKS`), Alias `256d2c4ab57aa508a3b125d18072e1ab` (`PrivateKeyEntry`) |
| **Certificate SHA-256** | `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80` (matches `RestroNex-Mobile-production-v1.1.0.apk`) |
| **Permissions & Encryption** | Vault directories `drwx------` (`700`), JKS file `-rw-------` (`600`), **`FileVault is On`** (macOS disk encryption enabled). |
| **Recoverability** | **Genuinely recoverable** (valid JKS `PrivateKeyEntry` with matching production certificate; no passwords or private key material printed). |
| **Password Rotation (Prepared)** | Rotate only store/key passwords on a temporary copy via `keytool -storepasswd` + `keytool -keypasswd -alias 256d2c4ab57aa508a3b125d18072e1ab`, verify cert SHA-256 remains `a0e62adf...`, and upload via `npx eas-cli@latest credentials -p android` → `production-mobile` → `Upload existing keystore` (**never** regenerate). |

---

## Priority 2 — Supabase Recovery (`BLOCKED — Owner Sign-In / Dashboard Required`)

- **Project:** `lyazkknncizzhqzamqmd`
- **Status:** **`UNVERIFIED / BLOCKED`** — `supabase_mcp` is waiting on user sign-in and `supabase` CLI is not installed locally. Live PITR/manual backup evidence and live `User.appearancePreferencesJson` column state could **not** be inspected autonomously.
- **Prepared Migration (`prisma/migrations/20261207000001_user_appearance_preferences/migration.sql`):**
  `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appearancePreferencesJson" TEXT;`
  *(Do not execute until Supabase backup coverage and owner approval are confirmed.)*

---

## Priority 3 — Git Reconciliation (`PASS — Ready for Approval`)

- **Branch / HEAD:** `reconcile/phase-11-rc1` (`5e660ea`) — `25` staged `origin/main` files (`A`), `7` unstaged Phase 12–21 files (`M`), `2` new test scripts (`test-android-distribution.ts`, `test-db-config.ts`), and Phase 11–26 reports.
- **Preservation:** `0 D, 0 R` vs both `main` (`b58b7e9`) and `origin/main` (`5bb7337`); `-s ours` discards only older superseded pre-Phase-64 versions of `95` files on `origin/main`.
- **Commands (Do Not Execute Without Approval):**
  ```bash
  cd "/Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt"
  git add src/app/downloads/restronex-android-latest.apk/route.ts \
          src/app/downloads/restronex-mobile-latest.apk/route.ts \
          src/components/app/inventory/BulkSalesManager.tsx \
          src/components/marketing/IndustryRatingsSection.tsx \
          src/components/ui/BarcodeScannerModal.tsx \
          src/lib/android-release.ts src/lib/db.ts \
          scripts/test-android-distribution.ts scripts/test-db-config.ts
  git commit -m "chore(release): reconcile origin/main and finalize APK-only distribution"

  git checkout main
  git merge --ff-only reconcile/phase-11-rc1
  git fetch origin
  git merge -s ours origin/main --no-ff -m "chore: reconcile origin/main (#1) preserving validated RC1"
  git push origin main
  ```

---

## Priority 4 — APK Publication Preparation (`PASS — Ready for Approval`)

- **Package / Version:** `com.restronex.mobile` | `1.1.0` | `versionCode: 2`
- **File & SHA-256:** `RestroNex-Mobile-production-v1.1.0.apk` (`126,727,132` bytes) | `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1`
- **Certificate SHA-256:** `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80`
- **Publish Command (Owner):**
  ```bash
  gh auth switch --user wafflehousevellore-dot
  gh release create mobile-v1.1.0 \
    "/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-Mobile-production-v1.1.0.apk" \
    --repo wafflehousevellore-dot/restronex_pos \
    --title "RestroNex Mobile v1.1.0" \
    --notes "Signed production Android APK (com.restronex.mobile v1.1.0, versionCode 2, SHA-256: 9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1)."
  ```

---

## Priority 5 — Vercel Production Configuration, Deploy & Rollback (`restronex` / `prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk`)

- **Missing Production Variables (`3`):**
  1. `ANDROID_MOBILE_APK_URL`: `https://github.com/wafflehousevellore-dot/restronex_pos/releases/download/mobile-v1.1.0/RestroNex-Mobile-production-v1.1.0.apk` (enables `302` redirect on `/downloads/restronex-mobile-latest.apk`).
  2. `CLERK_WEBHOOK_SIGNING_SECRET`: from **Clerk Production Dashboard → Webhooks** (`https://www.restronexpos.com/api/webhooks/clerk`).
  3. `CRON_SECRET`: `openssl rand -hex 32` (authorizes `/api/jobs/process` & `/api/subscription/reminders`).
- **Deploy (`main`):** `cd "/Users/ajayg/Documents/RESTRO NEX /restronex" && vercel --prod`
- **Health & Download Checks:**
  - `curl -sf https://www.restronexpos.com/api/health` (`200`)
  - `curl -sf https://www.restronexpos.com/api/releases/android` (`200`)
  - `curl -sfL -o /tmp/prod-mobile.apk https://www.restronexpos.com/downloads/restronex-mobile-latest.apk && shasum -a 256 /tmp/prod-mobile.apk` (`9472f748...`)
- **Rollback:** Promote `dpl_C8k9aMnFzqHsTxaTWJqi4tv5xK9Y` in Vercel; `vercel env rm ANDROID_MOBILE_APK_URL production` (`503`); keep `User.appearancePreferencesJson` in place.

---

## Exact Remaining Owner Action

Sign in to **Supabase** (via the Supabase MCP card or Supabase Dashboard for `lyazkknncizzhqzamqmd`) to verify/create a recoverable backup, then authorize execution of: (1) `User.appearancePreferencesJson` migration, (2) Git commit/merge/push, (3) GitHub Release `mobile-v1.1.0` publish, and (4) Vercel Production env additions + `vercel --prod`.
