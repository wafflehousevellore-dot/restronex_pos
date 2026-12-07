# RESTRO NEX — PHASE 23: OWNER ACTION PREPARATION & EXECUTION READINESS

> **Worktree / Branch:** `phase11-reconcile-wt` / `reconcile/phase-11-rc1` (Base `5e660ea`)  
> **Boundaries:** Preparation only. Zero production deployments, DB migrations, GitHub Release publications, env changes, commits, merges, or pushes were executed.

---

## 1. Completed Autonomous Preparation vs Blocked Owner Actions

| Workstream | Status | Evidence / Blocker |
|---|---|---|
| **Code, Tests & Build** | **COMPLETED** | `test-android-distribution` (`11/11`), `test-db-config` (`4/4`), `tsc` (`0`), `eslint` (`0` errors), `env -u DATABASE_URL npm run build` (`exit 0`, `140/140`), isolated PG17 RLS (`84/84` across 6 suites). |
| **EAS Keystore Backup (`sGOIgm-rgm`)** | **PREPARED (Owner Interactive)** | `eas` CLI authenticated as `wafflehousevellore` (`Owner`); project `34f558d4-5e31-4fcf-96ed-810040467e9b`. Interactive download required (`eas credentials` prompts for keystore export & vault storage). |
| **Supabase Backup (`lyazkknncizzhqzamqmd`)** | **BLOCKED (Dashboard / Sign-in)** | `supabase` CLI absent; `supabase_mcp` unsigned. Requires owner Supabase Dashboard access to trigger/verify snapshot & PITR. |
| **Git Final Reconciliation** | **PREPARED (Approval Required)** | `reconcile/phase-11-rc1` (`5e660ea`) has `25` staged `origin/main` files, `7` unstaged fixes, `2` new test scripts, and Phase 11–22 reports (`0 D, 0 R` vs both `main` and `origin/main`). |
| **GitHub Release (`mobile-v1.1.0`)** | **PREPARED (Auth Switch + Approval)** | `gh` active user is `webintax-byte` (`viewerPermission: READ`); owner must switch to `wafflehousevellore-dot` (`Active account: false`, `repo` scope) to publish `RestroNex-Mobile-production-v1.1.0.apk` (`126,727,132` bytes, SHA-256 `9472f748...`). |
| **Vercel Prod Env & Deploy (`restronex`)** | **PREPARED (3 Missing Vars + Deploy)** | `prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk` (`wafflehousevellore-4547`, `26.x`, `www.restronexpos.com`) awaits `ANDROID_MOBILE_APK_URL`, `CLERK_WEBHOOK_SIGNING_SECRET`, `CRON_SECRET`, and `vercel --prod`. |

---

## 2. Exact Owner Procedures (Step-by-Step)

### Step A: EAS Signing Keystore Backup (`sGOIgm-rgm`)
1. Run from `/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile`:
   ```bash
   npx eas-cli@latest credentials -p android
   ```
2. Select **`production-mobile`** → **`Keystore`** → **`Download existing keystore`** and store the `.jks` + metadata in an encrypted offline vault (**never** commit to Git or upload to GitHub; **never** generate a replacement key).

### Step B: Supabase Backup & Pre-Deploy Migration (`lyazkknncizzhqzamqmd`)
1. In **Supabase Dashboard → `lyazkknncizzhqzamqmd` → Database → Backups**, verify latest PITR/snapshot timestamp and trigger a manual backup.
2. In **SQL Editor**, run pre-check (`0` rows), apply `prisma/migrations/20261207000001_user_appearance_preferences/migration.sql` (`ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appearancePreferencesJson" TEXT;`), and run post-check (`1` row: `text`, `IS_NULLABLE = YES`).

### Step C: Git Final Reconciliation
- **What `-s ours` discards:** Only the older `origin/main` (`5bb7337`) versions of `95` files already superseded by Phases 38–67 + Phase 11–22 (`0` deleted files, `0` missing `origin/main` scripts/assets/migrations).
- **Commands:**
  ```bash
  cd "/Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt"
  git add src/app/downloads/restronex-android-latest.apk/route.ts \
          src/app/downloads/restronex-mobile-latest.apk/route.ts \
          src/components/app/inventory/BulkSalesManager.tsx \
          src/components/marketing/IndustryRatingsSection.tsx \
          src/components/ui/BarcodeScannerModal.tsx \
          src/lib/android-release.ts src/lib/db.ts \
          scripts/test-android-distribution.ts scripts/test-db-config.ts
  git commit -m "chore(release): reconcile origin/main and harden build, lint, and APK distribution"

  git checkout main
  git merge --ff-only reconcile/phase-11-rc1
  git fetch origin
  git merge -s ours origin/main --no-ff -m "chore: reconcile origin/main (#1) preserving validated RC1"
  git push origin main
  ```
  *(Rollback: `git revert -m 1 <merge-sha>` on `main`.)*

### Step D: GitHub Release Publication (`mobile-v1.1.0`)
1. Verify APK checksum:
   `shasum -a 256 "/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-Mobile-production-v1.1.0.apk"` → `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1`.
2. Switch `gh` account and publish:
   ```bash
   gh auth switch --user wafflehousevellore-dot
   gh release create mobile-v1.1.0 \
     "/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-Mobile-production-v1.1.0.apk" \
     --repo wafflehousevellore-dot/restronex_pos \
     --title "RestroNex Mobile v1.1.0" \
     --notes "Signed production Android APK (com.restronex.mobile v1.1.0, versionCode 2, SHA-256: 9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1, Cert SHA-256: a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80)."
   ```
3. Verify anonymous download:
   `curl -sfIL https://github.com/wafflehousevellore-dot/restronex_pos/releases/download/mobile-v1.1.0/RestroNex-Mobile-production-v1.1.0.apk` → `200 OK` (after `302`).

### Step E: Vercel Production Configuration & Deployment (`restronex`)
| Variable | Source | Purpose & Validation |
|---|---|---|
| `ANDROID_MOBILE_APK_URL` | `https://github.com/wafflehousevellore-dot/restronex_pos/releases/download/mobile-v1.1.0/RestroNex-Mobile-production-v1.1.0.apk` | Enables `302` redirect on `/downloads/restronex-mobile-latest.apk`. Validate via `curl -sfL` + `shasum -a 256`. |
| `CLERK_WEBHOOK_SIGNING_SECRET` | Clerk Production Dashboard → Webhooks (`https://www.restronexpos.com/api/webhooks/clerk`) | Required for `POST /api/webhooks/clerk` Svix signature check. Validate via Clerk test webhook (`200`). |
| `CRON_SECRET` | `openssl rand -hex 32` | Authorizes `POST /api/jobs/process` & `/api/subscription/reminders`. Validate with `Authorization: Bearer <CRON_SECRET>` (`200`). |

Deploy from linked repo (`prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk`):
```bash
cd "/Users/ajayg/Documents/RESTRO NEX /restronex"
vercel --prod
```

### Step F: Post-Release Verification & Rollback
- **Probes:** `curl -sf https://www.restronexpos.com/api/health` (`200`), `curl -sf https://www.restronexpos.com/api/releases/android` (`200`), `curl -sfL -o /tmp/prod-mobile.apk https://www.restronexpos.com/downloads/restronex-mobile-latest.apk && shasum -a 256 /tmp/prod-mobile.apk` (`9472f748...`).
- **Device Smoke Test:** Install from `/download`, Clerk login (`restronexmobile://sso-callback`), outlet switch, test POS order, appearance sync, Bluetooth/LAN thermal print.
- **Rollback:** Promote `dpl_C8k9aMnFzqHsTxaTWJqi4tv5xK9Y` in Vercel; `vercel env rm ANDROID_MOBILE_APK_URL production` (`503`); keep `User.appearancePreferencesJson` in place.

---

## 3. Owner Approvals & Exact Next Action

- [ ] Approve EAS keystore (`sGOIgm-rgm`) & Supabase (`lyazkknncizzhqzamqmd`) backups
- [ ] Approve `User.appearancePreferencesJson` migration on production Supabase
- [ ] Approve `reconcile/phase-11-rc1` commit, `main` merge (`-s ours`), and `git push origin main`
- [ ] Approve `gh auth switch --user wafflehousevellore-dot` & GitHub Release `mobile-v1.1.0` publication
- [ ] Approve Vercel Production env additions & `vercel --prod`

**Exact Next Action:** Execute **Step A (EAS keystore backup)** and **Step B (Supabase backup + `User.appearancePreferencesJson` migration)** first, then authorize Steps C–E in order.
