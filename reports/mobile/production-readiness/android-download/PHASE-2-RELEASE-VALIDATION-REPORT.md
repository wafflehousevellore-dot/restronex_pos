# RESTRO NEX — PHASE 2: RELEASE VALIDATION AND SIGNING REPORT

## 1. Independent Certificate Verification & Fingerprint Correction
- **Original Legacy APK:** `/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-POS-production-v1.0.0.apk`
- **Independent Python v2 Signing Block Extraction (`0x7109871a`):**
  - **File Size:** `110,446,688` bytes (`105M`, unmodified)
  - **File SHA-256:** `d7b893e9af88b65b18e7c340677a0a718c9a900d13bba191680666af2d699753`
  - **Extracted Certificate SHA-256 (64 hex chars):** `06587dcbe3d7187c5252d0cd5c5aee82a721cfd35e0143e666774bd25a3cbc48`
  - **Subject / Issuer:** `C=IN, ST=KA, L=Bengaluru, O=RestroNex, OU=Engineering, CN=RestroNex POS`
- **Correction Recorded:** The earlier prompt-reported string (`06587dcbe3d7187c5252d0cd5c5ae82a721cfd35e0143e666774bd25a3cbc48`) was 63 hex characters (missing one `e` in `5aee82`). Both our Node.js and independent Python v2 parsers confirm the exact 64-character SHA-256 is `06587dcbe3d7187c5252d0cd5c5aee82a721cfd35e0143e666774bd25a3cbc48`.
- **Integrity Check:** `aapt2 dump badging` confirms `package: name='com.restronex.pos' versionCode='1' versionName='1.0.0'`, completely unmodified.

## 2. New Package Audit (`com.restronex.mobile`) & Device Coexistence
- **App & EAS Config (`apps/mobile/app.config.ts`, `apps/mobile/eas.json`):**
  - `production-mobile` profile sets `EXPO_PUBLIC_APP_ENV="production"`, `EXPO_PUBLIC_ANDROID_TRACK="mobile"`, `EXPO_PUBLIC_API_BASE_URL="https://www.restronexpos.com"`, and `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY="pk_live_Y2xlcmsucmVzdHJvbmV4cG9zLmNvbSQ"`.
  - `app.config.ts` resolves `android.package = "com.restronex.mobile"` when `EXPO_PUBLIC_ANDROID_TRACK === "mobile"`, while preserving `com.restronex.pos` for legacy.
- **Clerk OAuth Callback & Coexistence (`apps/mobile/app/(auth)/login.tsx`, `app.json`):**
  - Both packages use `scheme: "restronex"` (`restronex://sso-callback`), matching Clerk's registered redirect URL.
  - Because `com.restronex.mobile` and `com.restronex.pos` have distinct Android `applicationId`s, they install **side-by-side** on one Android device with zero PackageManager signature conflict. If both are installed simultaneously during migration, Android may display a one-time chooser for `restronex://sso-callback` (select **RestroNex**); uninstalling legacy after draining offline drafts removes the chooser.
- **Supabase & Backend:** Both packages connect to the exact same production API (`https://www.restronexpos.com`) and authoritative Supabase project (`lyazkknncizzhqzamqmd`).

## 3. Track Isolation (Zero Overwrite Guarantee)
- **Legacy Track (`com.restronex.pos`):**
  - Manifest: `public/downloads/android-release-legacy.json`
  - Download route: `/downloads/restronex-android-latest.apk` (`ANDROID_APK_R2_URL` / `releases/android/restronex-android-latest.apk`)
- **New Mobile Track (`com.restronex.mobile`):**
  - Manifest: `public/downloads/android-release.json`
  - Download route: `/downloads/restronex-mobile-latest.apk` (`ANDROID_MOBILE_APK_R2_URL` / `releases/android/restronex-mobile-latest.apk`)
- **Publish Guards (`scripts/publish-android-apk.ts`):**
  - Refuses cross-track manifest overwrites (`packageId` mismatch check).
  - Enforces strictly increasing `versionCode` (`newVersionCode > existing.versionCode`) on published tracks.
  - Extracts APK v2/v3 `certSha256` and refuses any subsequent update signed with a different certificate.

## 4. Permanent Signing-Key Generation & Secure Backup Procedure (`com.restronex.mobile`)
1. **Generate & Store via EAS (Recommended) or Local Keytool (JDK 17+):**
   - **EAS Managed:** `cd apps/mobile && eas credentials -p android` → select `production-mobile` → generate/store new upload keystore on Expo servers, then export an encrypted backup copy to the owner's password manager / offline vault.
   - **Local Keytool (if building via Gradle):**
     ```bash
     keytool -genkeypair -v -keystore restronex-mobile-release.jks -alias restronex-mobile \
       -keyalg RSA -keysize 2048 -validity 10000 \
       -dname "CN=RestroNex Mobile, OU=Engineering, O=RestroNex, L=Bengaluru, ST=KA, C=IN"
     ```
     Store `.jks` + passwords in the owner's encrypted vault (never commit to Git) and export `RESTRONEX_UPLOAD_*` env vars.
2. **Build & Verify:**
   ```bash
   cd apps/mobile
   eas build --platform android --profile production-mobile
   npx tsx ../../scripts/publish-android-apk.ts --apk /path/to/restronex-mobile.apk --version 1.1.0 --version-code 2 --package-id com.restronex.mobile
   ```

## 5. Quality Gates (Re-Run After Final Code Edit)
- **Root TypeScript (`./node_modules/.bin/tsc --noEmit`):** PASS (0 errors)
- **Mobile TypeScript (`apps/mobile` `./node_modules/.bin/tsc --noEmit`):** PASS (0 errors)
- **ESLint (`android-release.ts`, download routes, `AndroidDownloadClient.tsx`):** PASS (0 errors)
- **Next.js Production Build (`next build --webpack` with `.env.staging.local`):** PASS (140 routes including `/download`, `/api/releases/android`, `/downloads/restronex-mobile-latest.apk`, `/downloads/restronex-android-latest.apk`)
- **APK Build / R2 Upload / Device Install:** **BLOCKED / NOT TESTED** (pending owner JDK/EAS credentials & physical device QA; zero production deploys performed).
