# RESTRO NEX — PHASE 3: SIGNING, APK BUILD AND DEVICE VALIDATION REPORT

- **Branch:** `release/phase-64-rc1`
- **Target Package:** `com.restronex.mobile` (`version: 1.1.0`, `versionCode: 2`)
- **Legacy Package Preserved:** `com.restronex.pos` (`version: 1.0.0`, `versionCode: 1`)

---

## 1. Clerk OAuth Callback Routing & Coexistence Fix (`VERIFIED`)
- **Resolved Intent Collision:** Updated `apps/mobile/app.config.ts` so `EXPO_PUBLIC_ANDROID_TRACK=mobile` sets:
  - `name`: `"RestroNex Mobile"`
  - `version`: `"1.1.0"`
  - `android.versionCode`: `2`
  - `android.package`: `"com.restronex.mobile"`
  - `scheme`: `"restronexmobile"` (with matching `android.intentFilters` data scheme `"restronexmobile"`)
- **Dynamic OAuth Redirect URI (`apps/mobile/app/(auth)/login.tsx`):** Updated `AuthSession.makeRedirectUri` to read `Constants.expoConfig?.scheme` instead of hardcoding `"restronex"`, eliminating Android chooser ambiguity when `com.restronex.mobile` and `com.restronex.pos` coexist on the same device.
- **Verified Resolved Config (`EXPO_PUBLIC_APP_ENV=production EXPO_PUBLIC_ANDROID_TRACK=mobile`):**
  `{"name":"RestroNex Mobile","version":"1.1.0","scheme":"restronexmobile","package":"com.restronex.mobile","versionCode":2}`.
- **Required Clerk Dashboard Action (Owner):** Add `restronexmobile://sso-callback` to **Clerk Dashboard → Native Applications / Allowed Redirect URLs** before testing Google/Apple OAuth on `com.restronex.mobile`.

---

## 2. Signing Identity, EAS Build & Keystore Backup Status (`BLOCKED`)
- **Status:** **NOT BUILT / REQUIRES OWNER EAS AUTHENTICATION**
- **Reason:** `eas` CLI is not installed globally, `EXPO_TOKEN` / `~/.expo` are absent, outbound network is restricted in the sandbox, and no local JDK runtime (`Unable to locate a Java Runtime`) is installed for local Gradle/keytool. Per policy, `debug.keystore` was not used and no unapproved local key was generated.
- **Exact Owner Commands (EAS Remote-Managed Credentials & Backup):**
  1. `npm install -g eas-cli && eas login`
  2. `cd apps/mobile && eas credentials -p android` → select `production-mobile` → generate & store permanent release keystore on Expo, then download/back up the keystore + alias to the owner's encrypted vault (never commit to Git).
  3. `eas build --platform android --profile production-mobile`
  4. Verify signature, package, version, and update manifest:
     `npx tsx ../../scripts/publish-android-apk.ts --apk /path/to/restronex-mobile.apk --version 1.1.0 --version-code 2 --package-id com.restronex.mobile`

---

## 3. Local Download Endpoint & Manifest Verification (`VERIFIED`)
- `GET /api/releases/android` → HTTP `200` (`com.restronex.mobile`, `version: 1.1.0`, `versionCode: 2`, `status: AWAITING_SIGNED_APK`).
- `GET /downloads/restronex-mobile-latest.apk` → HTTP `503` (`APK_NOT_PUBLISHED`, `com.restronex.mobile`) — fails closed cleanly until a verified signed APK is hosted.
- Root `tsc --noEmit` (0 errors), Mobile `tsc --noEmit` (0 errors), ESLint (0 errors), and `npm run build` (`next build --webpack`, 140 routes) all passed after final edits.

---

## 4. Device, Functional & Hardware Validation Status (`NOT TESTED`)
- **Side-by-Side Install (`com.restronex.mobile` + `com.restronex.pos`):** **NOT TESTED** (pending signed APK build & physical Redmi Note 10S `adb` access).
- **Live Device Login, Logout, POS, Menu, Inventory, Realtime Sync & Subscription Enforcement:** **NOT TESTED** on device in Phase 3 (pending signed APK build; automated backend/mobile suites passed in Phase 64).
- **Physical Thermal Printer Hardware:** **NOT TESTED** (no physical ESC/POS printer attached).
- **Cloudflare R2 Upload / Vercel Production Deploy:** **NOT EXECUTED** (stopped at explicit release approval gate).
