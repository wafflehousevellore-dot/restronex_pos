# RESTRO NEX — OFFICIAL ANDROID APK DISTRIBUTION & DOWNLOAD SYSTEM REPORT

- **Branch:** `release/phase-64-rc1`
- **Production Website:** `https://www.restronexpos.com`
- **Official Download Page:** `https://www.restronexpos.com/download`
- **Stable APK URL:** `https://www.restronexpos.com/downloads/restronex-android-latest.apk`
- **Release Metadata Endpoint:** `https://www.restronexpos.com/api/releases/android`
- **Android Package ID:** `com.restronex.pos`

---

## 1. Distribution Status Matrix

| Stage | Status | Details |
| --- | --- | --- |
| **IMPLEMENTED** | **COMPLETE** | `/download` page, `AndroidDownloadClient`, Homepage/Navbar/Footer CTAs, `GET /api/releases/android`, `GET /downloads/restronex-android-latest.apk`, `eas.json` `production-apk` profile, `scripts/publish-android-apk.ts`, `.gitignore` APK exclusion, and `proxy.ts` `.apk` pass-through. |
| **BUILT** | **NOT BUILT (BLOCKED)** | `eas` CLI is not installed in the sandbox, and the original release upload keystore (`RESTRONEX_UPLOAD_*` / EAS remote credentials) is not present locally. Zero fake/debug-signed APKs were produced. |
| **SIGNATURE VERIFIED** | **NOT TESTED (BLOCKED)** | Pending owner-signed `com.restronex.pos` APK via EAS `production-apk` profile or original keystore. |
| **HOSTED** | **CONFIGURED / PENDING BINARY** | Route supports Cloudflare R2 (`ANDROID_APK_R2_URL` or `CLOUDFLARE_R2_PUBLIC_DOMAIN`) and local static streaming (`public/downloads/restronex-android-latest.apk`), returning HTTP `503 APK_NOT_PUBLISHED` until a real signed APK is uploaded. |
| **DOWNLOAD VERIFIED** | **PARTIAL** | Web `tsc --noEmit`, ESLint, and `next build --webpack` verified (`/download`, `/api/releases/android`, `/downloads/restronex-android-latest.apk` compiled); live Android Chrome download pending hosted signed APK. |
| **DEVICE INSTALL VERIFIED** | **NOT TESTED** | Pending physical Redmi Note 10S (`6XZXNZVKC68PYDEU`) install & in-place update test over existing `com.restronex.pos`. |
| **PRODUCTION PUBLISHED** | **NOT PUBLISHED** | Stopped at production approval gate; no Vercel deployment or Play Store publishing performed. |

---

## 2. Implemented Files

- `src/lib/android-release.ts`: Manifest loader (`loadAndroidReleaseManifest`), R2 URL resolution (`resolveR2ApkUrl`), SHA-256 computation, and byte formatting.
- `public/downloads/android-release.json`: Versioned release manifest (`version`, `versionCode`, `releaseDate`, `downloadUrl`, `fileName`, `fileSizeBytes`, `sha256`, `minimumAndroidVersion`, `status`, `releaseNotes`).
- `src/app/api/releases/android/route.ts`: Public JSON metadata endpoint.
- `src/app/downloads/restronex-android-latest.apk/route.ts`: Stable HTTPS APK download endpoint (redirects to R2 HTTPS URL when configured, streams verified non-empty local APK if present, or returns `503 APK_NOT_PUBLISHED` — never serves a placeholder).
- `src/app/download/page.tsx` & `src/components/marketing/AndroidDownloadClient.tsx`: Light/dark-themed download page with `ReadableStream` download progress, direct APK fallback link, error banner, SHA-256 copy button, changelog, 6-step installation guide, in-place update guide, and troubleshooting.
- `src/app/page.tsx`, `src/components/marketing/Navbar.tsx`, `src/components/marketing/Footer.tsx`: Prominent **Download Android App** / **Android App** CTAs linking to `/download`.
- `src/proxy.ts`: Added `apk` to static extension skip list so Clerk middleware never intercepts APK downloads.
- `apps/mobile/eas.json`: Added dedicated `production-apk` profile (`distribution: internal`, `buildType: apk`, `EXPO_PUBLIC_API_BASE_URL=https://www.restronexpos.com`, `pk_live_...`).
- `scripts/publish-android-apk.ts` & `.gitignore`: Release manifest updater + `apksigner` verification helper; `*.apk` excluded from Git.

---

## 3. Release Management Runbook (Publishing a New APK Version)

1. **Increment Version:** Update `version` and increment `versionCode` in `apps/mobile/app.json`.
2. **Build Signed APK (Using Original Signing Identity):**
   ```bash
   cd apps/mobile
   eas build --platform android --profile production-apk
   ```
   *(Or supply original `RESTRONEX_UPLOAD_STORE_FILE`, `RESTRONEX_UPLOAD_KEY_ALIAS`, `RESTRONEX_UPLOAD_STORE_PASSWORD`, `RESTRONEX_UPLOAD_KEY_PASSWORD` for local Gradle `assembleRelease`.)*
3. **Verify Signature, Package & Manifest:**
   ```bash
   npx tsx scripts/publish-android-apk.ts --apk /path/to/restronex-signed.apk --version 1.0.1 --version-code 2
   ```
   Confirm `apksigner verify --print-certs` matches the original RestroNex production SHA-256 certificate and `package` is `com.restronex.pos`.
4. **Upload APK to Cloudflare R2:**
   Upload the verified binary to `releases/android/restronex-android-latest.apk` in the configured R2 bucket (and set `ANDROID_APK_R2_URL` or `CLOUDFLARE_R2_PUBLIC_DOMAIN` in Vercel Production).
5. **Deploy & Verify Public Download:**
   Deploy updated `public/downloads/android-release.json`, then verify:
   - `curl -s https://www.restronexpos.com/api/releases/android`
   - `curl -sIL https://www.restronexpos.com/downloads/restronex-android-latest.apk`
   - `shasum -a 256` on the downloaded file matches `sha256` in the manifest.
6. **Device Update Test:** Install over an existing `com.restronex.pos` installation on Android Chrome without uninstalling, confirming session/data preservation, login, POS, orders, inventory, printing, and subscription checks.
