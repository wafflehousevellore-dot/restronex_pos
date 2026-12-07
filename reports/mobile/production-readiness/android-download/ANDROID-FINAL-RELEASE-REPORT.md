# RESTRO NEX — ANDROID FINAL RELEASE REPORT

- **Branch:** `release/phase-64-rc1`
- **Base Commit:** `61b2c69`
- **New Production Package:** `com.restronex.mobile` (`version: 1.1.0`, `versionCode: 2`, OAuth scheme `restronexmobile://sso-callback`)
- **Legacy Package Preserved:** `com.restronex.pos` (`version: 1.0.0`, `versionCode: 1`, `RestroNex-POS-production-v1.0.0.apk`, cert SHA-256 `06587dcbe3d7187c5252d0cd5c5aee82a721cfd35e0143e666774bd25a3cbc48`)

---

## 1. Configuration & OAuth Verification (`VERIFIED`)
- `apps/mobile/app.config.ts` (`EXPO_PUBLIC_APP_ENV=production`, `EXPO_PUBLIC_ANDROID_TRACK=mobile`):
  - Package: `com.restronex.mobile`
  - Version: `1.1.0`, `versionCode`: `2`
  - Scheme: `restronexmobile` (`restronexmobile://sso-callback` in `login.tsx` via `Constants.expoConfig?.scheme`)
- `apps/mobile/eas.json` (`production-mobile` profile):
  - `buildType`: `"apk"` (produces installable `.apk`, not `.aab`)
  - `EXPO_PUBLIC_API_BASE_URL`: `"https://www.restronexpos.com"`
  - `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`: `"pk_live_Y2xlcmsucmVzdHJvbmV4cG9zLmNvbSQ"`

---

## 2. Authentication, Signing & APK Build Status (`BLOCKED AT EAS LOGIN`)
- **`eas whoami`:** Returned `Not logged in` (`EXPO_TOKEN` and `~/.expo` are absent; no local JDK runtime for Gradle/keytool).
- **Production APK Build:** **BLOCKED / NOT BUILT** — stopped at the EAS authentication gate without using `debug.keystore` or generating unapproved local keys.
- **Signing Certificate Fingerprint & SHA-256 Checksum (`com.restronex.mobile`):** **PENDING** EAS build completion (`0d6a2afd-bdb6-4f29-9707-5cd4fe1ba26e` EAS project ID ready to link once authenticated).

---

## 3. Website Distribution Readiness (`VERIFIED`)
- **`/download` (`src/app/download/page.tsx` & `AndroidDownloadClient.tsx`):** Compiled in `next build --webpack`; displays `com.restronex.mobile` (`v1.1.0`, `versionCode 2`), SHA-256 verification, 6-step install guide, and `legacyRelease` (`com.restronex.pos`) migration notice.
- **`/api/releases/android`:** Returns HTTP `200` with `packageId: "com.restronex.mobile"`, `version: "1.1.0"`, `versionCode: 2`, `status: "AWAITING_SIGNED_APK"`, and isolated `legacyRelease` metadata.
- **`/downloads/restronex-mobile-latest.apk` & `/downloads/restronex-android-latest.apk`:** Track-isolated routes (`ANDROID_MOBILE_APK_R2_URL` vs `ANDROID_APK_R2_URL`); return HTTP `503 APK_NOT_PUBLISHED` until the real signed APK is hosted (never serve placeholders).
- **Manifests:** `public/downloads/android-release.json` (`com.restronex.mobile`) and `public/downloads/android-release-legacy.json` (`com.restronex.pos`) are strictly isolated, and `scripts/publish-android-apk.ts` enforces `versionCode` monotonicity and certificate SHA-256 matching.

---

## 4. Automated Test & Build Results (`VERIFIED` After Final Code Edit)
| Check | Result |
| --- | --- |
| `./node_modules/.bin/tsc --noEmit` (Root) | **PASS** (0 errors) |
| `cd apps/mobile && ./node_modules/.bin/tsc --noEmit` | **PASS** (0 errors) |
| `./node_modules/.bin/eslint ... --quiet` | **PASS** (0 errors) |
| `npx tsx apps/mobile/scripts/test-realtime-sync.ts` | **PASS (5/5)** |
| `npx tsx apps/mobile/scripts/test-mobile-workflows.ts` | **PASS (9/9)** |
| `npx tsx scripts/test-user-appearance-rls.ts` | **PASS (3/3)** |
| `npx tsx scripts/test-postgres-rls.ts` | **PASS (13/13 scenarios, 77/77 tables, 308 policies)** |
| `npx tsx scripts/test-mobile-auth-bearer-rls.ts` | **PASS (11/11)** |
| `npx tsx scripts/test-razorpay-webhook-subscription.ts` | **PASS (6/6)** |

---

## 5. Device & Hardware QA Results (`NOT TESTED`)
- **ADB / Connected Hardware:** `adb not found` / `NO_ADB`.
- **Fresh Install, Side-by-Side Install (`com.restronex.pos` + `com.restronex.mobile`), Device OAuth, POS, Inventory, Offline Recovery & Thermal Printer Hardware:** **NOT TESTED** (pending EAS-signed APK + physical Redmi Note 10S + ESC/POS printer).

---

## 6. Exact Single Owner Action Required to Complete Release
1. **Authenticate Expo EAS in your terminal (never share password/OTP in chat):**
   ```bash
   cd "/Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/main-release-wt/apps/mobile"
   npx eas-cli@latest login
   npx eas-cli@latest init --id 0d6a2afd-bdb6-4f29-9707-5cd4fe1ba26e
   npx eas-cli@latest credentials -p android   # generate & back up keystore for production-mobile
   npx eas-cli@latest build --platform android --profile production-mobile
   ```
2. **Add `restronexmobile://sso-callback`** to Clerk Dashboard Allowed Redirect URLs.
3. **Verify & Host APK (after download from EAS):**
   ```bash
   npx tsx scripts/publish-android-apk.ts --apk /path/to/restronex-mobile.apk --version 1.1.0 --version-code 2 --package-id com.restronex.mobile
   # Upload to Cloudflare R2 at releases/android/restronex-mobile-latest.apk and deploy Vercel with owner approval
   ```
4. **Rollback Plan:** Set `ANDROID_MOBILE_APK_R2_URL` / manifest `status` or promote previous Vercel Phase 58 deployment (`82f2142`) to `https://www.restronexpos.com`; `com.restronex.pos` legacy track remains untouched.
