# RESTRO NEX — PHASE 4: PRODUCTION ANDROID APK BUILD REPORT

- **Branch:** `release/phase-64-rc1`
- **EAS Build ID:** `a502281b-9168-4639-a4d6-9dc510a00051` (`@wafflehousevellore/restronex-pos`, project `34f558d4-5e31-4fcf-96ed-810040467e9b`)
- **Build Profile:** `production-mobile` (`buildType: apk`, `credentialsSource: remote`)
- **EAS Build URL:** `https://expo.dev/accounts/wafflehousevellore/projects/restronex-pos/builds/a502281b-9168-4639-a4d6-9dc510a00051`
- **Saved Artifact Path:** `/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-Mobile-production-v1.1.0.apk`

---

## 1. Verified APK Identity & Signing Certificate
| Property | Verified Value |
| --- | --- |
| **Package Name** | `com.restronex.mobile` |
| **Version Name / Code** | `1.1.0` / `2` |
| **OAuth Deep Link Scheme** | `restronexmobile` (`AndroidManifest.xml` intent-filter verified via `aapt2`) |
| **Production API Base URL** | `https://www.restronexpos.com` (verified in `assets/index.android.bundle`) |
| **Clerk Publishable Key** | `pk_live_Y2xlcmsucmVzdHJvbmV4cG9zLmNvbSQ` (verified in `assets/index.android.bundle`) |
| **File Size** | `126,727,132` bytes (`121M`) |
| **APK File SHA-256** | `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1` |
| **Signing Scheme** | APK Signature Scheme `v2` (`Build Credentials sGOIgm-rgm` on Expo EAS) |
| **Signing Certificate SHA-256** | `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80` |
| **Certificate Validity** | `Dec 7 10:09:28 2026 GMT` to `Apr 24 10:09:28 2054 GMT` |

---

## 2. Keystore Recovery & Future Updates
- The permanent signing keystore (`Build Credentials sGOIgm-rgm`) is stored remotely on Expo EAS under `@wafflehousevellore/restronex-pos` (`34f558d4-5e31-4fcf-96ed-810040467e9b`).
- **Owner Backup Command:** Run `npx eas-cli@latest credentials -p android` → select `production-mobile` → `Keystore` → `Download` to store an encrypted offline backup in the owner's vault.
- **Future Updates:** `scripts/publish-android-apk.ts` enforces `certSha256 === a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80` and strictly increasing `versionCode` (`> 2`).

---

## 3. Release Manifest & Public Publication Gate (`STOPPED FOR APPROVAL`)
- Updated `public/downloads/android-release.json` with exact `fileSizeBytes` (`126727132`), `sha256`, `certSha256`, and `status: "PUBLISHED"`.
- **Not Executed Yet (Awaiting Final Owner Publication Approval):**
  1. Upload `RestroNex-Mobile-production-v1.1.0.apk` to Cloudflare R2 at `releases/android/restronex-mobile-latest.apk` and set `ANDROID_MOBILE_APK_R2_URL` in Vercel Production.
  2. Add `restronexmobile://sso-callback` to Clerk Dashboard Allowed Redirect URLs.
  3. Deploy `release/phase-64-rc1` (merged to `main` with owner approval) to Vercel Production (`https://www.restronexpos.com`).
  4. Perform physical Redmi Note 10S (`6XZXNZVKC68PYDEU`) side-by-side install & printer QA (**NOT TESTED** in sandbox).
