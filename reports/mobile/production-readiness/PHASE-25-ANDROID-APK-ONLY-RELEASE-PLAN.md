# RESTRO NEX — PHASE 25: ANDROID APK-ONLY RELEASE PLAN

> **Product Decision:** RestroNex Mobile is distributed **solely as a signed Android APK** directly from `https://www.restronexpos.com`. Google Play Store, Apple App Store, iOS `.ipa` builds, TestFlight, and store-review submissions are **not required** and are excluded from all active release checklists.  
> **Boundaries:** Documentation only. No APK published, no production env/DB/deployment modified, and no Git commit/merge/push executed.

---

## 1. Architecture & Preserved Identity

```text
Customer Browser / Android Chrome
  └─▶ https://www.restronexpos.com/download  (manifest: /api/releases/android)
        └─▶ GET https://www.restronexpos.com/downloads/restronex-mobile-latest.apk
              ├─ ANDROID_MOBILE_APK_URL valid  ──▶ 302 Location: https://github.com/wafflehousevellore-dot/restronex_pos/releases/download/<tag>/<asset>.apk (Cache-Control: public, max-age=300)
              └─ missing / invalid / untrusted ──▶ 503 APK_NOT_PUBLISHED (fail closed)
```

- **Hosting Provider:** **GitHub Releases** on `wafflehousevellore-dot/restronex_pos` (`PUBLIC`, anonymous download, $0 egress).
- **EAS Scope:** Retained **only** for Android APK builds (`production-mobile` profile in `apps/mobile/eas.json`) and Android keystore management (`sGOIgm-rgm`).
- **Preserved Production Identity:**
  - **Package:** `com.restronex.mobile`
  - **Version / Version Code:** `1.1.0` / `2`
  - **APK SHA-256:** `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1` (`126,727,132` bytes)
  - **Signing Cert SHA-256:** `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80` (`sGOIgm-rgm`, backed up at `/Users/ajayg/.restronex-vault/android/sGOIgm-rgm/@wafflehousevellore__restronex-pos.jks`, SHA-256 `80c81c2f805a8c73cdb5c3c8ee2961099c57966e808f630a1b5132344aa29a27`)

---

## 2. Security Requirements

- **Strict URL Allowlist (`ANDROID_MOBILE_APK_URL`):** `validateHostedApkUrl()` in [android-release.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase11-reconcile-wt/src/lib/android-release.ts) permits **only** `https://github.com/wafflehousevellore-dot/restronex_pos/releases/download/<tag>/<asset>.apk` (no HTTP, no credentials, no query/fragment injection, no R2 fallback).
- **Checksum & Signature Verification:** Every published APK must pass `shasum -a 256` matching `public/downloads/android-release.json`, `apksigner verify --print-certs` matching `a0e62adf...`, and anonymous `curl -sfL` download verification.
- **No Store Secrets / No Keystore Regeneration:** Never delete or regenerate `sGOIgm-rgm`.

---

## 3. Customer Installation & Future Update Procedures

### Customer Android Installation (`https://www.restronexpos.com/download`)
1. Open `https://www.restronexpos.com/download` in Android Chrome and tap **Download Android APK**.
2. If prompted by Android, allow Chrome (**Settings → Install unknown apps → Allow from this source**).
3. Tap **Install** (installs `com.restronex.mobile` cleanly side-by-side without overwriting legacy `com.restronex.pos`), open the app, and sign in via Clerk (`restronexmobile://sso-callback`).

### Future APK Updates (`versionCode > 2`)
1. Increment `version` and `versionCode` (> `2`) in `apps/mobile/app.config.ts` / `app.json` while keeping `package: "com.restronex.mobile"`.
2. Build via EAS (`eas build -p android --profile production-mobile`) using existing keystore `sGOIgm-rgm`.
3. Verify `apksigner verify --print-certs` (`a0e62adf...`) and `shasum -a 256`.
4. Publish a new GitHub Release tag (e.g., `mobile-v1.1.1`) on `wafflehousevellore-dot/restronex_pos`, update `public/downloads/android-release.json`, update `ANDROID_MOBILE_APK_URL` in Vercel Production, and verify anonymous `curl -sfL` SHA-256.

---

## 4. APK-Only Release Checklist & Remaining Owner Actions

- [x] Code, ESLint (`0` errors), TypeScript (`0` errors), Build (`exit 0`), Distribution Tests (`11/11`), PG17 RLS (`84/84`)
- [x] EAS Keystore `sGOIgm-rgm` backed up & verified outside Git (`/Users/ajayg/.restronex-vault/android/sGOIgm-rgm/`)
- [ ] **Owner:** Verify/create Supabase backup on `lyazkknncizzhqzamqmd` and apply `20261207000001_user_appearance_preferences/migration.sql`
- [ ] **Owner:** Commit `reconcile/phase-11-rc1`, merge to `main` (`-s ours` on `origin/main`), and `git push origin main`
- [ ] **Owner:** Publish GitHub Release `mobile-v1.1.0` (`RestroNex-Mobile-production-v1.1.0.apk`) via `wafflehousevellore-dot` and verify anonymous download
- [ ] **Owner:** Add `ANDROID_MOBILE_APK_URL`, `CLERK_WEBHOOK_SIGNING_SECRET`, and `CRON_SECRET` to Vercel Production (`restronex`), run `vercel --prod`, and verify `/api/health`, `/downloads/restronex-mobile-latest.apk` SHA-256, and physical-device smoke tests
