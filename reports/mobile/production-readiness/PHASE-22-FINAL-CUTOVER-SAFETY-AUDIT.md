# RESTRO NEX — PHASE 22: FINAL PRODUCTION CUTOVER SAFETY AUDIT

> **Worktree / Branch:** `phase11-reconcile-wt` / `reconcile/phase-11-rc1` (Base `5e660ea`)  
> **Restrictions:** Read-only safety audit. Zero production deployments, DB mutations, migrations, env changes, APK uploads, GitHub publications, commits, merges, or pushes were executed.

---

## Section-by-Section Gate Results

| Section | Result | Key Evidence |
|---|---|---|
| **1. Git Integrity** | **PASS** | `reconcile/phase-11-rc1` (`5e660ea`): `25` staged `origin/main` files (`A`), `7` unstaged modified files, `2` new test scripts, Phase 11–21 reports. vs `main` (`b58b7e9`): `59 A, 43 M, 0 D, 0 R`. vs `origin/main` (`5bb7337`): `128 A, 95 M, 0 D, 0 R` — zero deleted/missing `origin/main` files or migrations. |
| **2. Database Migration Safety** | **PASS** | `20261205000001_platform_coupons_rls.sql` is already in `main` (`b58b7e9`). Only `prisma/migrations/20261207000001_user_appearance_preferences/migration.sql` (`ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appearancePreferencesJson" TEXT;`) is new: idempotent, nullable, non-blocking, required before `vercel --prod` (`src/app/api/user/preferences/route.ts`), rollback leaves column in place (zero data loss). |
| **3. Backup Readiness** | **BLOCKED (Owner Action Pending)** | No backups have been created yet. `eas` CLI is authenticated (`wafflehousevellore` Owner) for keystore `sGOIgm-rgm`; `supabase` CLI is absent so Supabase `lyazkknncizzhqzamqmd` PITR/snapshot backup must be triggered & verified in Supabase Dashboard. |
| **4. GitHub Release Readiness** | **PASS (Pending Owner Publish)** | `RestroNex-Mobile-production-v1.1.0.apk` (`126,727,132` bytes, `com.restronex.mobile` `1.1.0` `versionCode: 2`, SHA-256 `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1`, V2 Cert `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80`, `0` server secrets in bundle) ready for `wafflehousevellore-dot/restronex_pos` (`PUBLIC`, `gh` authenticated). |
| **5. Vercel Readiness** | **BLOCKED (3 Missing Prod Env Vars)** | `ANDROID_MOBILE_APK_URL`, `CLERK_WEBHOOK_SIGNING_SECRET`, and `CRON_SECRET` are missing in `restronex` (`prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk`). All 3 fail closed safely when unset (`503` on `/downloads/restronex-mobile-latest.apk`, `401` on `/api/webhooks/clerk`, `401`/`403` on `/api/jobs/process` & `/api/subscription/reminders`). |
| **6. Rollback & Monitoring** | **PASS** | Git, DB, Vercel (`dpl_C8k9aMnFzqHsTxaTWJqi4tv5xK9Y`), GitHub Release/APK rollback, endpoint probes, and physical-device smoke checklist documented below. |

---

## 1. Vercel Production Configuration Requirements

| Missing Variable | Correct Source & Purpose | Fail-Safe When Missing |
|---|---|---|
| `ANDROID_MOBILE_APK_URL` | Set after publishing GitHub Release `mobile-v1.1.0` (`https://github.com/wafflehousevellore-dot/restronex_pos/releases/download/mobile-v1.1.0/RestroNex-Mobile-production-v1.1.0.apk`). | `/downloads/restronex-mobile-latest.apk` returns **`503 APK_NOT_PUBLISHED`**. |
| `CLERK_WEBHOOK_SIGNING_SECRET` | Copy from **Clerk Production Dashboard → Webhooks** (`https://www.restronexpos.com/api/webhooks/clerk`). | `POST /api/webhooks/clerk` fails closed with **`401 Invalid webhook signature`**. |
| `CRON_SECRET` | Generate fresh 32-byte random hex (`openssl rand -hex 32`) for scheduled callers. | `POST /api/jobs/process` and `POST /api/subscription/reminders` reject unauthenticated calls (**`401`/`403`**). |

*(Preserve `PAYMENT_ENCRYPTION_KEY` unset so existing `TenantPaymentGatewayConfig` rows encrypted under `RAZORPAY_KEY_SECRET` continue decrypting.)*

---

## 2. Rollback & Post-Release Verification Procedures

- **Git Rollback:** `git revert -m 1 <merge-sha>` on `main` (never force-push shared `main`).
- **Database Rollback Limitation:** Do **not** `DROP COLUMN "appearancePreferencesJson"`; leave it nullable (ignored by Phase 58).
- **Vercel Rollback:** Promote previous Production deployment `dpl_C8k9aMnFzqHsTxaTWJqi4tv5xK9Y` in Vercel Dashboard (`restronex`).
- **Android Distribution Rollback:** `vercel env rm ANDROID_MOBILE_APK_URL production` (fails closed `503` within 300s cache TTL) and/or delete/draft GitHub Release `mobile-v1.1.0`.
- **Monitoring & Smoke-Test Checklist:**
  1. `curl -sf https://www.restronexpos.com/api/health` → `200` (`database.status: "healthy"`).
  2. `curl -sf https://www.restronexpos.com/api/releases/android` → `com.restronex.mobile`, `1.1.0`, `sha256: 9472f748...`.
  3. `curl -sfL -o /tmp/prod-mobile.apk https://www.restronexpos.com/downloads/restronex-mobile-latest.apk && shasum -a 256 /tmp/prod-mobile.apk` → `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1`.
  4. Verify Clerk webhook delivery (`200`) in Clerk Dashboard and Cron endpoint (`200` with `Authorization: Bearer <CRON_SECRET>`).
  5. **Android Device Smoke Test:** Install from `/download`, sign in via Clerk (`restronexmobile://sso-callback`), switch outlet, create & verify a test POS order, verify appearance sync, and test Bluetooth/LAN thermal print.

---

## 3. Final Decision, Blockers, Owner Approvals & Safest Execution Order

### Final Decision: **`CONDITIONAL GO`**

### Exact Blockers
1. **Backups not yet created:** EAS keystore `sGOIgm-rgm` download and Supabase `lyazkknncizzhqzamqmd` snapshot/PITR verification.
2. **Missing Production env vars (`3`):** `ANDROID_MOBILE_APK_URL`, `CLERK_WEBHOOK_SIGNING_SECRET`, `CRON_SECRET`.
3. **Pending External Actions:** GitHub Release `mobile-v1.1.0` publication, `User.appearancePreferencesJson` production migration, Git merge/push, and `vercel --prod`.

### Exact Owner Approvals Required
- [ ] Approve EAS keystore (`sGOIgm-rgm`) & Supabase (`lyazkknncizzhqzamqmd`) backups
- [ ] Approve `reconcile/phase-11-rc1` commit, `main` merge (`-s ours`), and `git push origin main`
- [ ] Approve `20261207000001_user_appearance_preferences` migration on production Supabase
- [ ] Approve GitHub Release `mobile-v1.1.0` publication (`wafflehousevellore-dot/restronex_pos`)
- [ ] Approve adding `ANDROID_MOBILE_APK_URL`, `CLERK_WEBHOOK_SIGNING_SECRET`, `CRON_SECRET` to Vercel Production and running `vercel --prod`

### Safest Execution Order
1. **Backups:** Download EAS keystore `sGOIgm-rgm` + create/verify Supabase `lyazkknncizzhqzamqmd` backup.
2. **Database Migration:** Apply `20261207000001_user_appearance_preferences/migration.sql` and verify 1 row in `information_schema.columns`.
3. **Git Reconciliation:** Commit `reconcile/phase-11-rc1`, fast-forward `main`, merge `origin/main` with `-s ours`, and `git push origin main`.
4. **GitHub Release:** Switch `gh` to `wafflehousevellore-dot`, publish `mobile-v1.1.0` with `RestroNex-Mobile-production-v1.1.0.apk`, and verify anonymous download.
5. **Vercel Env & Deploy:** Add `ANDROID_MOBILE_APK_URL`, `CLERK_WEBHOOK_SIGNING_SECRET`, and `CRON_SECRET` to Production on `restronex`, then run `vercel --prod`.
6. **Verify & Smoke Test:** Run `curl` health/release/checksum probes and physical-device Android smoke tests.
