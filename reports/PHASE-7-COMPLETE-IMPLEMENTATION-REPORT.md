# RestroNex Phase 7 — Complete Implementation Report

Date: 2026-12-19 · Branch `release/phase-7-mobile-pos` · Worktree `RESTRO NEX /phase7-mobile-pos`
Legend: PASS = run and passed with evidence · FAIL · BLOCKED (named external prerequisite) · NOT TESTED.

## 1. Executive summary
Production is unchanged and still runs `e95f680d` (deployment `dpl_ELtaicSBAvhhUJixGBhBuXjPtE71`). Nothing was deployed, pushed, or migrated in this phase.
On the release branch: F-1 parity, R-1/I-1, W-1/P-1, an exact and concurrency-safe inventory ledger for POS orders, a working website Download App link, and a native Android Bluetooth Classic (SPP) printer module wired into Printers and POS. Hardware, Meta, live payment and signed-release steps are BLOCKED on the items in §20.

## 2. Original Production commit
`e95f680d6bf65a6a66f89de37c83a2bb1ae04bb6`

## 3. Release commits (on top of e95f680d; none pushed)
| Commit | Content |
|---|---|
| `67983ca` | F-1 migration file (already applied in Production DB; read-only verified) |
| `3830513` | R-1 real tender mix, I-1 recipe picker, no hard-coded tax label |
| `d147cc6` | W-1 WhatsApp panel outlet default; P-1 honest Bluetooth print status (web) |
| `87c5146` | outlet-selection helper + W-1/P-1/ledger tests |
| `5686449` | POS stock deduction through the shared ledger; reversal only before preparation; refunds never restock |
| `fc971a1` | website Download App offers the published signed APK via the release manifest |
| `e282dee` | Android Bluetooth Classic (SPP) printer module, printer UI, POS print, animated launch screen |
| `5a88db7` | Sentry tree-shake (debug logging, Replay iframe/shadow-DOM) |
| `ca40117` | launch-screen logo alt text (a11y; clears the one new lint warning) |
| `4c6d33c` | ledger concurrency test with independent Prisma clients + negative controls |

Commit review: `e282dee` and `5a88db7` contain no secrets, keystores, build outputs or generated files, and nothing outside their stated scope (the Clerk `pk_live_` value in `eas.json` is a publishable key and was already committed).

## 4. Changed files (by area)
- DB/RLS: `supabase/migrations/20261219000001_phase6n_f1_outlet_insert_rbac.sql`, `scripts/sql/phase6n-f1-outlet-insert-rls-test.sql`.
- Reports/recipes: `src/lib/enterprise-reporting.ts`, `src/lib/menu-response.ts`, `src/components/app/reports/*Tab.tsx`, `src/components/app/inventory/RecipeManager.tsx`.
- Print/WhatsApp web: `src/lib/client-print.ts`, `src/components/app/POSClient.tsx`, `src/components/app/WhatsAppSettingsPanel.tsx`, `src/lib/outlet-selection.ts`.
- Inventory: `src/lib/inventory/stock-ledger.ts`, `src/app/api/orders/route.ts`, `src/app/api/payments/refund/route.ts`.
- Website: `src/components/pwa/InstallAppButton.tsx`, `src/app/download/page.tsx`, `next.config.ts`.
- Mobile: `apps/mobile/modules/restronex-bt-printer/**` (Kotlin module, manifest, TS wrapper), `apps/mobile/src/lib/{bluetooth-printer,escpos-status}.ts`, `apps/mobile/src/components/{BluetoothPrinterPanel,BrandSplash}.tsx`, `apps/mobile/app/(app)/{printers,pos}.tsx`, `apps/mobile/app/index.tsx`, `apps/mobile/app.json`, `apps/mobile/package.json` (lint script).
- Tests: `scripts/test-phase6o-reports-recipes.ts`, `scripts/test-phase7-print-and-outlet-selection.ts`, `scripts/test-phase7-stock-reversal.ts`, `apps/mobile/scripts/test-escpos-status.ts`.

## 5. Database migrations
Only F-1 (`20261219000001`), already live in Production and recorded in `supabase_migrations` (read-only check: `can_create_outlet` present, `outlet_insert` uses it, RLS/FORCE on `Outlet`). No new migration in this phase; the ledger changes need no schema change.

## 6. Onboarding fixes
F-1 (DB-level outlet INSERT limited to OWNER/HEAD_OFFICE, matching `POST /api/outlets`). Onboarding suites PASS (`test-phase58-provisioning-rls`, `test-phase8-restaurant-e2e`). Browser onboarding with real Clerk sign-up: BLOCKED (§16).

## 7. POS and inventory fixes
- Order creation deducts recipe stock via `deductRecipeStockForOrder` → `recordStockMovement` (row lock, before/after snapshot, cost, tenant + outlet scoped, id-ordered to avoid deadlocks, errors abort the order transaction). Raw decrements removed.
- Cancel restores stock only from DRAFT/OPEN/PLACED/ACCEPTED; PREPARING and later keep consumption (record waste or returns explicitly).
- Refunds (full or partial) never touch stock.
- Each reversal row is linked to its original movement (`REVERSAL-OF:<id>`); originals are never modified; a tenant+order advisory lock serialises concurrent cancels; legacy `CANCELLED-<n>` rows count as credit.
- Concurrency proof (`scripts/test-phase7-ledger-concurrency.ts`, 5/5 PASS): two INDEPENDENT Prisma clients on separate pg pools (backend pids differ), explicit barriers, and `pg_stat_activity` confirms request 2 is waiting on a lock while request 1 is uncommitted.
  - Oversell race: stock 5, two concurrent −4 with negative stock forbidden → second rejected (`InsufficientStockError`), stock 1, one ledger row 5 → 1.
  - Double-cancel race: one RETURN row 6 → 10 linked to the original movement.
  - Negative control A (advisory lock disabled): **FAILS** with a double restore. Negative control B (`FOR UPDATE` removed): **FAILS** with an oversell ("request 2 must be rejected, got ok"). Source restored byte-identical after each (`cmp`).
  - Earlier single-client race test (`test-phase7-stock-reversal`): with lock 24/24 PASS; lock disabled → FAIL (stock 14 instead of 10).
- Order idempotency (`tenantId_idempotencyKey`, RLS replay), duplicate payment verify (409) and webhook dedup: PASS in existing suites.
- Negative stock: manual OUT rejected (`InsufficientStockError`); recipe consumption may go negative (existing explicit rule).

## 8. Mobile implementation (apps/mobile, Expo SDK 58, RN 0.88.1 — kept, no Capacitor/TWA)
- Launch: native splash → animated brand screen (`BrandSplash`, RN Animated, no new dependency) → Clerk native login; the public website is never shown.
- Printers screen: new "Bluetooth printer (this phone)" panel — runtime permissions (Android 12+: SCAN/CONNECT; ≤11: location), paired + nearby devices with type (CLASSIC/LE/DUAL), pair via Android's own dialog (no PIN guessing), connect, remember, disconnect, test receipt.
- POS "Print Receipt": requests the server bill job (server builds 58/80 mm ESC/POS and de-duplicates per order), writes it over Bluetooth only for `BLUETOOTH_THERMAL` jobs, ACKs the honest status.
- Native module `restronex-bt-printer` (Kotlin, Android Bluetooth API only, no third-party library): RFCOMM/SPP UUID 00001101-…; secure then insecure socket; 512-byte chunked writes; ESC/POS DLE EOT 4 status read.

Emulator verification (local release variant, see §17; Android 17 / API 37 emulator, host GPU):
- Cold start 1.21 s (`am start -W` TotalTime); JS bundle runs.
- Launch sequence from a 5 s screen recording: native splash (logo) → animated brand screen "RestroNex POS · Preparing your counter…" with moving progress bar → native Clerk login (Email, Password, Sign In, Register & Start, Accept Invite). The public website is not shown; the old "Loading RestroNex Workspace..." screen is gone.
- Cosmetic: one blank frame between native splash and JS; native splash crops the logo round, brand screen shows it square.
- Permissions: no permission request at launch (logcat has no `REQUEST_PERMISSIONS`). Bluetooth permissions are requested only from the Printers panel's "Allow Bluetooth access" button (`requestBluetoothPermissions`); on open the panel only checks (`PermissionsAndroid.check`).
- The "Nearby devices" prompt seen earlier came from Expo's `LocalNetworkPermission` (`android.permission.ACCESS_LOCAL_NETWORK`), requested by `ReactActivityDelegateWrapper` only when `ReactBuildConfig.DEBUG` and SDK ≥ 37 so a debug build can reach Metro. On Android 17 that permission is in the Nearby devices group. Not present in release builds (verified in the release manifest and at runtime).
- Sign-in and everything behind it (POS, inventory, kitchen, reports, settings, Printers screen, discovery UI, connection-failure states): **BLOCKED** — no authorised development Clerk credentials; the app uses the Production Clerk instance and I do not enter real passwords.

## 9. Printer implementation and physical status
PRINTED only when the printer answers DLE EOT 4 with a valid byte and paper present; no reply → PRINT_REQUESTED ("sent, not confirmed"); paper-end → FAILED; connect/write error → OFFLINE. Unit test 5/5 PASS.
Physical EC58B: **BLOCKED** — the Mac never saw it (not paired, no serial node, no log entry), no Android phone is attached, and the emulator has no real Bluetooth radio. DISCOVERY / CONNECTION / TEST PRINT / POS-TO-PRINTER: NOT TESTED. Classic vs BLE: **UNDETERMINED**; the module targets Classic SPP (typical for EC58B-class 58 mm printers) and the panel shows each device's reported type (CLASSIC/LE/DUAL), so the first scan on a phone will settle it. Native module compiles (Gradle `compileDebugKotlin`, `assembleDebug`, `assembleRelease` rc=0) and is present in the APK DEX.

## 10. WhatsApp
Official Cloud API code exists (embedded signup, encrypted token, HMAC webhook, queue, delivery log, consent). Production has **none** of `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`/`META_APP_SECRET`, `NEXT_PUBLIC_META_APP_ID`, `NEXT_PUBLIC_META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_GRAPH_API_VERSION`, `META_INVOICE_UTILITY_TEMPLATE`; the live webhook returns 500 "WHATSAPP_VERIFY_TOKEN is not configured". BLOCKED on Meta app + business verification + approved utility template + those variables. Mocked suites PASS; no real message sent.

## 11. Invoices
Server invoice/PDF and 58/80 mm ESC/POS suites PASS (`test-whatsapp-printer-pipeline` 15/15, printing-messaging RLS). Tamil and ₹ on a physical printer: NOT TESTED.

## 12. Razorpay
Production client bundle carries a `rzp_live_` public key ID (live mode). Webhook signature, dedup, duplicate verify (409), subscription poll dedup: PASS in test-mode suites. No real charge made. Live end-to-end payment: NOT TESTED by policy.

## 13. Performance (Production, unauthenticated, 5 samples, TTFB seconds)
`/` 0.19–0.56 · `/pricing` 0.19–0.22 · `/owner/login` 0.20–0.44 · `/download` 0.43–0.63 · `/api/releases/android` 0.20–0.42 · `/api/health` 0.44–1.75 (cold). Home HTML 362 KB.
Largest client chunks: Sentry 427,824 B (global), recharts 396,852 B (async). Sentry tree-shake: 427,824 → 426,186 B (−0.4%, negligible). Authenticated POS/API latency: NOT TESTED (needs a signed-in session).

## 14. Typecheck, lint, build
Web: tsc PASS; ESLint 0 errors / 450 warnings (baseline 451); `next build` PASS (after the Sentry change). Mobile: tsc PASS; `expo lint` 0 errors / 5 warnings (all pre-existing).

## 15. Automated tests (disposable PostgreSQL 17, 127.0.0.1:55432, test-only credentials)
40/40 suites PASS on the final ledger code (`test-postgres-rls` run separately because it binds the same port: 13 scenarios, RLS+FORCE 77/77, 0 unexpected errors). Final targeted re-run after the last code change, all PASS: ledger-concurrency 5/5, stock-reversal 24/24, print-and-outlet-selection 11/11, reports-recipes 11/11, orders-rls, menu-inventory-rls, payments-checkout-qr-rls, identity-tenant-outlet-rls, phase8-restaurant-e2e, mobile escpos-status 5/5.

## 16. Browser E2E
BLOCKED: Playwright specs sign in through Clerk's backend API with a `sk_test_*` key; no Clerk development credentials in this worktree (Staging ones not copied by policy). Owner/manager/outlet permissions in the browser: NOT TESTED (DB-level role checks PASS).

## 17. Android APK
- Existing published v1.1.0 (versionCode 2, `com.restronex.mobile`, EAS build `a502281b`): APK Signature Scheme v2 verified; cert SHA-256 `a0e62adf…0f80`; file SHA-256 `9472f748…71a1`. Built from `5823682`, so it does not contain Phase 7 mobile changes.
- Phase 7 local builds (emulator testing only — never published, uploaded or treated as a release artifact; EAS signing untouched):
  - Debug APK: `assembleDebug` rc=0; native module class in DEX; Bluetooth permissions BLUETOOTH/BLUETOOTH_ADMIN/ACCESS_FINE_LOCATION (maxSdk 30), BLUETOOTH_SCAN (neverForLocation), BLUETOOTH_CONNECT.
  - Release variant: `assembleRelease` rc=0, `app-release.apk` 126,846,256 B, SHA-256 `ce7066f8ba18bf49829d1d34e12a601de1b62e31ed2f13d81fbe59a5ca1f9a3a`, `com.restronex.mobile` 1.1.0 / versionCode 2, APK Signature Scheme v2 valid with **CN=Android Debug** (cert `fac61745…3b9c`), JS bundle embedded, no `ACCESS_LOCAL_NETWORK`. Installed and launched on the emulator (§8).
- Signed Phase 7 test build (device testing; NOT published to the website, manifest still v1.1.0): EAS build `3774eaa7-758c-4538-81ce-fe3de9aee80c`, profile `production-mobile` (internal), commit `b801751`. `com.restronex.mobile` **1.2.0 / versionCode 3**, 126,829,708 B, SHA-256 `ec6a4aba05d3256edf6b3a9f3807e8276161b1be200c84f94361b2922b452826`, APK Signature Scheme v2 valid with the existing EAS key (cert `a0e62adf…0f80`, same as published v1.1.0, so it installs as an update). Contains the printer module (classes.dex), the Bluetooth panel strings and the new launch text; the old "Loading RestroNex Workspace..." text is absent. Bluetooth permissions as in the debug build; no ACCESS_LOCAL_NETWORK.

## 18. Download URL verification (Production)
`/downloads/restronex-mobile-latest.apk` → 302 → GitHub release asset → 200, `application/vnd.android.package-archive`, 126,727,132 bytes; SHA-256 and signing cert match `/downloads/android-release.json`. PASS. Bug found and fixed on branch: the Download App modal probed `/downloads/restronex.apk` (404) so it never offered the APK.

## 19. Production deployment
Not deployed in this phase. Current Production: `dpl_ELtaicSBAvhhUJixGBhBuXjPtE71` / `e95f680d`.

## 20. Remaining external blockers
1. EC58B physical test: an Android phone with the Phase 7 build + the printer in pairing mode (decides Classic vs BLE, then DISCOVERY / CONNECTION / TEST PRINT / POS-TO-PRINTER).
1a. Authorised development Clerk credentials (or the owner signing in on the emulator/phone) to verify in-app navigation and the Printers screen.
2. Meta: app, business verification, WABA phone number, approved utility template, the six variables in §10.
3. Clerk development keys for browser E2E (`.env.test.local`, gitignored).
4. Owner approval to build the signed APK on EAS (`production-mobile`, bump versionCode to 3) and to deploy the web release; the current published v1.1.0 does not include Phase 7 mobile changes.
5. Live Razorpay end-to-end payment (owner-run, small real amount) if desired.

## 21. Rollback
Web: promote `dpl_ELtaicSBAvhhUJixGBhBuXjPtE71` (current Production) in Vercel. Database: no new migrations; F-1 rollback SQL is in the migration header. APK: manifest `/downloads/android-release.json` keeps v1.1.0 until a new verified APK is published.
