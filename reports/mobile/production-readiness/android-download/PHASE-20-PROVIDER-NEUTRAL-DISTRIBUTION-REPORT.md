# RESTRO NEX — PHASE 20: PROVIDER-NEUTRAL ANDROID DISTRIBUTION HARDENING REPORT

> **Worktree / Branch:** `phase11-reconcile-wt` / `reconcile/phase-11-rc1` (Base `5e660ea`)  
> **Selected Distribution Provider:** **GitHub Releases** (`wafflehousevellore-dot/restronex_pos`, `PUBLIC`)  
> **Execution Boundary:** No GitHub Release created, no APK uploaded, no Vercel env var changed, no deployment, no DB migration, no Git merge/push, and no signing keystore replacement.

---

## 1. Files Inspected & Modified

- **Inspected:**
  - [src/lib/android-release.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/lib/android-release.ts)
  - [src/app/downloads/restronex-mobile-latest.apk/route.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/app/downloads/restronex-mobile-latest.apk/route.ts)
  - [src/app/downloads/restronex-android-latest.apk/route.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/app/downloads/restronex-android-latest.apk/route.ts)
  - `public/downloads/android-release.json`
- **Modified:**
  - [src/lib/android-release.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/lib/android-release.ts)
  - [src/app/downloads/restronex-mobile-latest.apk/route.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/app/downloads/restronex-mobile-latest.apk/route.ts)
  - [src/app/downloads/restronex-android-latest.apk/route.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/app/downloads/restronex-android-latest.apk/route.ts)
  - Updated Phase 17, 18, and 19 reports to reference `ANDROID_MOBILE_APK_URL`.
- **Added:**
  - [scripts/test-android-distribution.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/scripts/test-android-distribution.ts)

---

## 2. Configuration & Security Hardening

- **Provider-Neutral Variable:** Introduced **`ANDROID_MOBILE_APK_URL`** (`ANDROID_LEGACY_APK_URL` for legacy track) via `resolveAndroidApkUrl(track)` in [android-release.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/lib/android-release.ts), preserving `ANDROID_MOBILE_APK_R2_URL` as a backward-compatible fallback and removing the legacy `ANDROID_APK_R2_URL` fallback from the `mobile` track.
- **Strict URL & Open-Redirect Validation (`validateHostedApkUrl`):**
  - Parses with `new URL()` (rejects malformed URLs).
  - Enforces `https:` only (rejects `http:`, `javascript:`, `file:`, etc.).
  - Rejects embedded credentials (`username` / `password`).
  - Enforces a strict host & path allowlist: `github.com` only for `/wafflehousevellore-dot/restronex_pos/releases/download/<tag>/<file>.apk` (2 path segments, `.apk` suffix), or `objects.githubusercontent.com` ending in `.apk`.
  - Fails closed (`null` → HTTP `503 APK_NOT_PUBLISHED`) when absent, malformed, or untrusted. No GitHub release URL is hardcoded in source code.

---

## 3. Verified Tests vs Unverified External Actions

| Check | Result | Scope / Evidence |
|---|---|---|
| **Distribution Security & Route Test (`scripts/test-android-distribution.ts`)** | **PASS (`10/10`)** | Missing URL (`503`), 5 invalid/untrusted URLs (`503`), valid GitHub asset URL via `ANDROID_MOBILE_APK_URL` (`302`, exact `Location`, `Cache-Control: public, max-age=300`), `ANDROID_MOBILE_APK_R2_URL` compat (`302`), `/api/releases/android` (`200`, manifest identity/checksum). |
| **DB Config Regression (`scripts/test-db-config.ts`)** | **PASS (`4/4`)** | Missing, SQLite, and valid PostgreSQL `DATABASE_URL` checks. |
| **TypeScript (`npx tsc --noEmit`)** | **PASS (`0` errors)** | `TSC_OK`. |
| **ESLint (`npm run lint`)** | **PASS (`0` errors)** | `0 errors, 489 warnings`. |
| **Next.js Build (`env -u DATABASE_URL npm run build`)** | **PASS (`exit 0`)** | `140/140` static pages + dynamic routes. |
| **Live GitHub Release Publication & Anonymous Public Download** | **NOT EXECUTED (Owner Pending)** | Release `mobile-v1.1.0` has not been created yet; anonymous public download of the published asset has **not** occurred and will be verified after owner publication. |

---

## 4. Android APK Integrity & GitHub Release Readiness

- **Package / Version:** `com.restronex.mobile` | `1.1.0` | `versionCode: 2`
- **Asset File:** `/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-Mobile-production-v1.1.0.apk` (`126,727,132` bytes / ~120.9 MiB)
- **APK SHA-256:** `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1`
- **Signing Cert SHA-256:** `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80` (EAS `sGOIgm-rgm` — preserved untouched)
- **Secret Scan:** `unzip -p ... assets/index.android.bundle | strings | grep -E "sk_live_|SUPABASE_SERVICE_ROLE_KEY|RAZORPAY_KEY_SECRET|DATABASE_URL|PAYMENT_ENCRYPTION_KEY|CLERK_SECRET_KEY"` returned **`0` matches**.
- **Repository:** `wafflehousevellore-dot/restronex_pos` (`PUBLIC`, `gh` CLI authenticated with `repo` scope).
- **Prepared GitHub Release Metadata (Do Not Publish Yet):**
  - **Tag:** `mobile-v1.1.0`
  - **Title:** `RestroNex Mobile v1.1.0`
  - **Asset Filename:** `RestroNex-Mobile-production-v1.1.0.apk`
  - **Notes:** `Signed production Android APK (com.restronex.mobile v1.1.0, versionCode 2, SHA-256: 9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1).`

---

## 5. Rollback & Next Owner Action

- **Rollback:** `vercel env rm ANDROID_MOBILE_APK_URL production` (fails closed `503` within 300s cache TTL) or delete/draft GitHub Release `mobile-v1.1.0`.
- **Exact Next Action Required to Publish APK (Owner):**
  1. Approve & run `gh auth switch --user wafflehousevellore-dot` and `gh release create mobile-v1.1.0 ...` to publish `RestroNex-Mobile-production-v1.1.0.apk`.
  2. Verify anonymous download (`curl -sfIL https://github.com/wafflehousevellore-dot/restronex_pos/releases/download/mobile-v1.1.0/RestroNex-Mobile-production-v1.1.0.apk`).
  3. Set `ANDROID_MOBILE_APK_URL` in Vercel Production (`restronex`), alongside `CLERK_WEBHOOK_SIGNING_SECRET` and `CRON_SECRET`, after executing the Phase 18 Git merge + `User.appearancePreferencesJson` migration.
