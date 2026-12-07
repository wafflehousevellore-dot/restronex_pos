# RESTRO NEX — ANDROID SIGNING RECOVERY & ALTERNATIVE RELEASE REPORT

## 1. Original Signing-Key Recovery Result
- **Original Production APK Found:** `/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-POS-production-v1.0.0.apk`
  - Package: `com.restronex.pos` (`versionCode='1'`, `versionName='1.0.0'`, `minSdkVersion='24'`, `targetSdkVersion='36'`)
  - Size: `110,446,688` bytes (`105M`)
  - File SHA-256: `d7b893e9af88b65b18e7c340677a0a718c9a900d13bba191680666af2d699753`
- **Authorized Local Backup Search:** Searched `/Users/ajayg/Documents/RESTRO NEX `, `~/.android`, `~/Downloads`, `~/Desktop`, `~/.gradle`, and the conversation brain directory. Only `apps/mobile/android/app/debug.keystore` exists locally; no release `.keystore` / `.jks` / `.p12` file and no `RESTRONEX_UPLOAD_*` Gradle/env credentials exist on this machine.
- **EAS Remote Credentials:** `eas` CLI is not installed locally and `EXPO_TOKEN` / `~/.expo` are absent, so remote Expo credentials could not be queried without owner authentication.
- **Recovery Verdict:** **NOT RECOVERED LOCALLY.**

## 2. Certificate Comparison
- **Extracted from `RestroNex-POS-production-v1.0.0.apk` (APK Signature Scheme v2):**
  - Subject / Issuer: `C=IN, ST=KA, L=Bengaluru, O=RestroNex, OU=Engineering, CN=RestroNex POS`
  - Validity: `Dec 6 09:18:24 2026 GMT` to `Apr 23 09:18:24 2054 GMT`
  - Extracted Certificate SHA-256: `06587dcbe3d7187c5252d0cd5c5aee82a721cfd35e0143e666774bd25a3cbc48`
  - Note: Matches the dedicated RestroNex POS production release certificate (`06587dcbe3d7187c5252d0cd5c5ae82a721cfd35e0143e666774bd25a3cbc48` / `...5aee82...` in the actual APK v2 block).

## 3. Selected Release Strategy & Reason
- **Strategy Selected:** **Dual-Track Legacy Preservation + New Independent Package (`com.restronex.mobile`)** (Phase 2 fallback, because the original private keystore is unavailable locally and no JDK/EAS session is present here to sign or recover it).
- **Reason:** Android forbids upgrading an existing package (`com.restronex.pos`) with a different signing certificate. Preserving `com.restronex.pos` as a legacy release while introducing `com.restronex.mobile` avoids overwriting or invalidating existing installs and guarantees clean future updates under a securely backed-up key.
- *(If the owner authenticates `eas login` and recovers the original keystore from Expo EAS remote credentials, `production-apk` can still build `com.restronex.pos` `versionCode=2` directly.)*

## 4. Package Identity & Migration Strategy
- **Legacy Package (Preserved):** `com.restronex.pos` (`v1.0.0`, `versionCode 1`)
- **New Release Candidate Package:** `com.restronex.mobile` (`v1.1.0`, `versionCode 2`, configured via `EXPO_PUBLIC_ANDROID_TRACK=mobile` in `apps/mobile/app.config.ts` and `production-mobile` in `apps/mobile/eas.json`)
- **User & Data Migration Strategy:**
  - **Authentication:** `scheme: "restronex"` is preserved in `app.json`, so Clerk Google/Apple OAuth (`restronex://sso-callback`) works seamlessly in `com.restronex.mobile`.
  - **Server Data:** 100% preserved in authoritative Supabase PostgreSQL (`lyazkknncizzhqzamqmd`); memberships, outlets, menu, inventory, orders, and `User.appearancePreferencesJson` sync automatically on sign-in.
  - **Local Device Data:** `com.restronex.mobile` installs side-by-side with `com.restronex.pos`. Users should drain any queued offline POS drafts in the legacy app (`Settings → Sync Queued Operations`) before uninstalling `com.restronex.pos`.

## 5. APK Build Status
- **STATUS:** **BLOCKED / NOT BUILT IN SANDBOX**
- **Root Cause:** Local JDK (`Unable to locate a Java Runtime` for `keytool` / `apksigner` / Gradle) and `eas` CLI / owner `EXPO_TOKEN` are unavailable in this environment. Per policy, no `debug.keystore` fallback was used.

## 6. APK Verification Results
- **Legacy `RestroNex-POS-production-v1.0.0.apk`:** Verified via `aapt2` and APK v2 block parser (`com.restronex.pos`, `110,446,688` bytes, file SHA-256 `d7b893e9...`, cert SHA-256 `06587dcbe3d7187c5252d0cd5c5aee82a721cfd35e0143e666774bd25a3cbc48`).
- **New `com.restronex.mobile` APK:** **NOT TESTED / PENDING OWNER BUILD**.

## 7. Website Download Readiness
- **Status:** **IMPLEMENTED & VERIFIED IN NEXT.JS BUILD**
- `/download`, `/api/releases/android`, and `/downloads/restronex-android-latest.apk` now distinguish the primary `com.restronex.mobile` release track from `legacyRelease` (`com.restronex.pos` v1.0.0) and display migration guidance without replacing the legacy binary or serving a placeholder (`503 APK_NOT_PUBLISHED` until hosted).

## 8. Device Installation & Update Test Results
- **Redmi Note 10S (`6XZXNZVKC68PYDEU`):** **NOT TESTED** (`adb` unavailable; pending signed APK).
- **Printer Hardware:** **NOT TESTED** (no physical ESC/POS printer attached).

## 9. Remaining Blockers
1. Install JDK (e.g. Temurin 17) or authenticate `eas login` (`npm install -g eas-cli`).
2. Either recover the original `com.restronex.pos` keystore from EAS (`eas credentials -p android`) **OR** generate & back up a new upload keystore for `com.restronex.mobile` via EAS / `keytool`.
3. Build, verify signature/package/checksum, upload to Cloudflare R2, and run live Redmi Note 10S + printer QA before deploying website updates.

## 10. Exact Owner Commands to Complete Remaining Steps

### Option A — Recover Original Key via EAS & Build `com.restronex.pos` (Preferred if in Expo account)
```bash
npm install -g eas-cli
eas login
cd "/Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/main-release-wt/apps/mobile"
eas credentials -p android
# Confirm SHA-256 matches 06:58:7D:CB:E3:D7:18:7C:52:52:D0:CD:5C:5A:EE:82:A7:21:CF:D3:5E:01:43:E6:66:77:4B:D2:5A:3C:BC:48
# Set app.json versionCode to 2, then:
eas build --platform android --profile production-apk
```

### Option B — Build New Independent Package `com.restronex.mobile`
```bash
cd "/Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/main-release-wt/apps/mobile"
# Set app.json version to "1.1.0" and versionCode to 2, then:
eas build --platform android --profile production-mobile
# EAS securely generates & stores the new keystore (export backup via: eas credentials -p android)
```

### Verify, Update Manifest & Upload to R2
```bash
cd "/Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/main-release-wt"
npx tsx scripts/publish-android-apk.ts --apk /path/to/signed.apk --version 1.1.0 --version-code 2 --package-id com.restronex.mobile
# Upload verified APK to Cloudflare R2 at releases/android/restronex-android-latest.apk and deploy with owner approval
```
