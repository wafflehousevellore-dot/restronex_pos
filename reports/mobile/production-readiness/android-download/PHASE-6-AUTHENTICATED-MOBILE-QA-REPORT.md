# RESTRO NEX — PHASE 6: AUTHENTICATED MOBILE WORKFLOW QA REPORT

- **Branch:** `release/phase-64-rc1`
- **Device:** Physical **Redmi Note 10S** (`6XZXNZVKC68PYDEU`, model `M2101K7BI`, 4G+, MIUI)
- **Package / Version:** `com.restronex.mobile` (`v1.1.0`, `versionCode 2`)
- **Production Backend:** `https://www.restronexpos.com` / `clerk.restronexpos.com`

---

## 1. Verified Results on Physical Redmi Note 10S (`PASS`)

| Test Case | Status | Observed Evidence |
| --- | --- | --- |
| **Clerk OAuth (`restronexmobile://sso-callback`) & Owner Login** | **PASS** | Owner signed in cleanly on Redmi Note 10S; loaded `AJAY's Organization` and `EB OFFICE · OWNER` |
| **Cold Restart Session Restoration** | **PASS** | `adb -s 6XZXNZVKC68PYDEU shell am force-stop com.restronex.mobile` + relaunch restored the authenticated Dashboard directly (`p67_redmi_cold_restore.png`) |
| **Printers & ESC/POS Screen** | **PASS** | Displayed `1 printer(s) · 1 job(s)`, `Main Billing Printer ★` (`CONNECTED`, `BLUETOOTH_THERMAL · BILLING · 58mm`), and `Add Thermal Printer` sheet (`p67_redmi_dashboard.png`) |
| **Realtime Sync Indicator & Navigation** | **PASS** | Dashboard rendered `POLL FALLBACK · Connected`, `Sync`, `Quick Operations`, `Recent Orders`, and bottom tabs (`Dashboard`, `POS`, `Orders`, `Inventory`, `More`) |
| **Crash & JS Exception Logcat Audit** | **PASS** | `adb logcat -d -t 80 "AndroidRuntime:E" "ReactNativeJS:E" "*:S"` returned **0** crashes or JS exceptions across launch, OAuth, Printers modal, and cold restart |

### Captured Screenshots
- `p67_redmi_launch.png` — Clean Login UI on Redmi Note 10S
- `p67_redmi_dashboard.png` — Authenticated `Printers & ESC/POS` + `Add Thermal Printer` sheet
- `p67_redmi_cold_restore.png` — Authenticated `AJAY's Organization` (`EB OFFICE · OWNER`) Dashboard after cold restart

---

## 2. Untested / MIUI-Blocked Items (`NOT TESTED`)
- **Automated ADB Tap-Through (Logout, Outlet Switch, POS Billing, Order Creation, Menu/Add-ons, Inventory, Customers, Subscription Restrictions, Offline Recovery):** **NOT TESTED** via ADB because MIUI blocked `adb shell input keyevent/tap` with `java.lang.SecurityException: Injecting input events requires ... INJECT_EVENTS permission` (**USB debugging (Security settings)** disabled on device; per policy, MIUI security restrictions were not bypassed).
- **Physical Thermal Printer Output:** **NOT TESTED** (no physical ESC/POS printer hardware attached for live print/cut verification).
- **R2 Upload & Vercel Deployment:** **NOT EXECUTED** (stopped before public release).

---

## 3. Optional Owner Follow-Up (If Automated ADB Taps Are Desired)
To allow ADB tap automation on MIUI, enable **Settings → Additional settings → Developer options → USB debugging (Security settings)** on the Redmi Note 10S, or manually tap **POS**, **Orders**, **Inventory**, **More**, and **Settings → Sign Out** directly on the phone.
