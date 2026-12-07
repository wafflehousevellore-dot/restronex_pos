# RESTRO NEX — PHASE 5: ANDROID DEVICE QA REPORT

- **Branch:** `release/phase-64-rc1`
- **Tested APK:** `/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-Mobile-production-v1.1.0.apk`
- **Verified APK SHA-256:** `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1`
- **Package / Version:** `com.restronex.mobile` (`versionName=1.1.0`, `versionCode=2`, `minSdk=24`, `targetSdk=36`)

---

## 1. Environment & Device Detection
- **ADB Path:** `/Users/ajayg/Library/Android/sdk/platform-tools/adb` (Android Debug Bridge `1.0.41`, `37.0.3-16887417`).
- **`adb devices -l` Output:**
  - `emulator-5554` (`sdk_gphone64_arm64`, `device`, `transport_id:4`) — **CONNECTED**
  - Physical Redmi Note 10S (`6XZXNZVKC68PYDEU`) — **NOT CONNECTED**

---

## 2. Observed Test Results on `emulator-5554`

| Check | Status | Evidence |
| --- | --- | --- |
| **APK Checksum Verification** | **PASS** | `shasum -a 256` = `9472f748915414a8b88e4ae5d6544fd0a424320e637096cf048e607238d571a1` |
| **Fresh Install (`adb -s emulator-5554 install -r`)** | **PASS** | `Performing Streamed Install` → `Success` |
| **Side-by-Side Coexistence (`pm list packages`)** | **PASS** | `com.restronex.pos`, `com.restronex.mobile`, and `com.restronex.pos.qa` all installed concurrently without removing legacy `com.restronex.pos` |
| **Installed Version (`dumpsys package`)** | **PASS** | `versionCode=2 minSdk=24 targetSdk=36`, `versionName=1.1.0` |
| **App Launch & Clerk Hydration** | **PASS** | Process PID `29795` running; `p67_emu_launch.png` & `p67_emu_settled.png` show RestroNex Login UI cleanly rendered |
| **Crash / Exception Check (`logcat`)** | **PASS** | `adb logcat -d -t 80 "AndroidRuntime:E" "ReactNativeJS:E" "*:S"` returned 0 errors |

### Captured Screenshots
- `p67_emu_launch.png` (`/Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/p67_emu_launch.png`)
- `p67_emu_settled.png` (`/Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/p67_emu_settled.png`)

---

## 3. Untested Items (`NOT TESTED`)
- **Physical Redmi Note 10S (`6XZXNZVKC68PYDEU`):** **NOT TESTED** (device not connected via USB/ADB).
- **Authenticated Workflows on Device (Login, Logout, Clerk Google OAuth, Outlet Selection, POS Billing, Order Creation, Menu, Add-ons, Inventory, Subscription Enforcement, Realtime Sync, Offline Recovery):** **NOT TESTED** (requires interactive owner sign-in on device; also ensure `restronexmobile://sso-callback` is added to Clerk Dashboard Allowed Redirect URLs before OAuth testing).
- **Thermal Printer Hardware:** **NOT TESTED** (no physical ESC/POS printer attached).
- **Public R2 Upload & Vercel Production Deploy:** **NOT EXECUTED** (stopped before public release).

---

## 4. Exact Steps to Connect & Authorize Redmi Note 10S (`6XZXNZVKC68PYDEU`)
1. On the Redmi Note 10S: open **Settings → About phone** and tap **MIUI version** 7 times until Developer Mode is enabled.
2. Open **Settings → Additional settings → Developer options**:
   - Enable **USB debugging**.
   - Enable **Install via USB** and **USB debugging (Security settings)** (required by MIUI for `adb install` and input testing).
3. Connect the Redmi Note 10S to the Mac with a data-capable USB cable and tap **Allow** (check *Always allow from this computer*) on the RSA fingerprint prompt.
4. Verify in terminal:
   ```bash
   /Users/ajayg/Library/Android/sdk/platform-tools/adb devices -l
   /Users/ajayg/Library/Android/sdk/platform-tools/adb -s 6XZXNZVKC68PYDEU install -r "/Users/ajayg/Documents/RESTRO NEX /restronex/apps/mobile/release-artifacts/RestroNex-Mobile-production-v1.1.0.apk"
   ```
