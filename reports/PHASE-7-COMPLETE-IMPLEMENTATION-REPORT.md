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

## 22. v1.2.0 (versionCode 3) autonomous QA — 2026-12-19

**Artifact:** EAS build `3774eaa7-758c-4538-81ce-fe3de9aee80c` (commit `b801751`), `https://expo.dev/artifacts/eas/VOb4Lplpk7kqKu3KZ6SlyZpZXRkb0yJuv3M6YpeXCik.apk`. Not on the website; `/downloads/android-release.json` still v1.1.0.

### Static APK audit (exact artifact)
| Check | Result |
|---|---|
| Identity | `com.restronex.mobile`, versionName 1.2.0, versionCode 3, label "RestroNex Mobile" — PASS |
| Integrity | `unzip -t` no errors; SHA-256 `ec6a4aba05d3256edf6b3a9f3807e8276161b1be200c84f94361b2922b452826`; 126,829,708 B — PASS |
| Signing | 1 signer, APK Signature Scheme v2 (v1 not used; fine since minSdk 24). Cert SHA-256 `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80`, SHA-1 `b45b8cc7…e6c9` — **identical to published v1.1.0** — PASS |
| SDK / ABI | minSdk 24 (Android 7.0), targetSdk 36; native code arm64-v8a, armeabi-v7a, x86, x86_64 (29 libs each) — PASS |
| DEX / Hermes | `classes.dex` 8,924,108 B containing the printer module name and SPP UUID (R8-minified); `index.android.bundle` 5,972,744 B with Hermes magic `c61fbc03c103191f`; contains Bluetooth panel strings and the UTF-16 "Preparing your counter…"; old "Loading RestroNex Workspace" absent — PASS |
| Bluetooth permissions | BLUETOOTH / BLUETOOTH_ADMIN / ACCESS_FINE_LOCATION (maxSdk 30), BLUETOOTH_SCAN (neverForLocation), BLUETOOTH_CONNECT; no ACCESS_LOCAL_NETWORK — PASS |
| Other permissions | RECORD_AUDIO, SYSTEM_ALERT_WINDOW, READ/WRITE_EXTERNAL_STORAGE (≤32), USE_BIOMETRIC present — **pre-existing in v1.1.0**, not needed by a POS; recommend `android.blockedPermissions` (DEFECT-Q1, low) |

### Printer implementation audit
| Item | Status |
|---|---|
| Bluetooth Classic discovery (`startDiscovery`, ACTION_FOUND/DISCOVERY_FINISHED receivers) | implemented, compiled; device-tested: BLOCKED |
| Pairing | Android OS dialog via `createBond()`; no PIN in app — implemented |
| RFCOMM SPP | UUID `00001101-0000-1000-8000-00805F9B34FB`, secure then insecure socket — implemented |
| Bluetooth LE on mobile | **NOT SUPPORTED** in the app (Classic only). BLE exists only in the web client (Web Bluetooth). Device type (CLASSIC/LE/DUAL) is shown so an LE-only printer is identifiable. |
| Connection timeout | No explicit timeout; relies on Android's RFCOMM connect timeout (~12 s on most devices) (DEFECT-Q2, low) |
| ESC/POS init + 58 mm | Server builder: `ESC @`, alignment, bold, raster QR (`GS v 0`), 58/80 mm widths — suite PASS |
| Text encoding | UTF-8 bytes, no code-page selection; amounts as "Rs."; ASCII safe. **Tamil will not render** on typical ESC/POS firmware without rasterised text (DEFECT-Q3, medium, known limitation) |
| Failure handling / status accuracy | PRINTED only on valid DLE EOT 4 paper-OK reply; no reply → PRINT_REQUESTED; paper end → FAILED; connect/write error → OFFLINE (socket closed). Unit 5/5 + web mocks 11/11 — PASS |
| Duplicate print / order | server de-duplicates per order; retries only ACK the same job; network printers are never double-printed from the phone — PASS (mocks) |
| Reconnect / disconnect | remembered printer auto-connects on print; explicit Disconnect — implemented; device-tested: BLOCKED |
| Physical EC58B | **BLOCKED** — no Android phone + printer available to this session |

### Emulator QA (exact v1.2.0 APK)
Device: Android Emulator `Medium_Phone_API_37.0` (Android 17, API 37, arm64-v8a, Google Play image, host GPU). No real Bluetooth radio.
| Test | Result |
|---|---|
| Install exact APK | `Success`; dumpsys versionCode 3 / 1.2.0 — PASS |
| Launch sequence | native splash → animated "RestroNex POS · Preparing your counter…" (moving bar) → native login (`phase7-qa/01-launch-sequence.png`) — PASS |
| No website shown | top activity `com.restronex.mobile/.MainActivity`; no browser intent — PASS |
| Login UI + validation | empty submit → "Please enter both email and password." (`02`) — PASS. Real sign-in: BLOCKED (no authorised dev credentials; not attempted against Production Clerk) |
| Register / Accept Invite screens + Android back | open and return to login (`03`, `04`); back on login exits to launcher — PASS. Forms not submitted (would create Production records) |
| Offline cold start | login renders, no crash; recovers when network returns (`05`) — PASS; no offline banner on login (DEFECT-Q4, cosmetic) |
| Permission timing | logcat: 0 `REQUEST_PERMISSIONS` across all launches; Bluetooth requested only from Printers → "Allow Bluetooth access" (code) — PASS; in-app prompt not exercised (behind login): BLOCKED |
| Debug local-network prompt | absent in release (manifest + runtime) — PASS |
| Crashes / ANR | 0 `FATAL EXCEPTION`, 0 ANR for the app, crash buffer empty — PASS |
| POS, orders, inventory, KDS, invoices, reports, settings, Printers | **BLOCKED** (behind sign-in) |

### Performance (emulator, measured)
Cold start to first frame (`am start -W` TotalTime): 458, 724, 1,196 ms. Hot resume: 88, 83, 69 ms. Cold start to interactive login (UI-poll, includes ~0.3–0.5 s polling overhead): 3.86, 3.48, 3.35 s. Memory after launch: TOTAL PSS 81,604 KB (Java heap 7,220 KB, native heap 20,200 KB), RSS 219,944 KB. APK 126.8 MB (4 ABIs). Screen navigation latency and POS search latency: NOT TESTED (behind sign-in).

### Automated tests (this QA run, disposable PostgreSQL 17)
All PASS (25/25): mobile `test-mobile-suite` (7/7), `test-mobile-workflows`, `test-realtime-sync`, `test-mobile-oauth`, `test-escpos-status` (5/5); `test-android-distribution`, `test-mobile-theme-sync`, `test-mobile-inventory-platform`, `test-mobile-auth-bearer-rls`; printer `test-phase7-print-and-outlet-selection` (11/11), `test-whatsapp-printer-pipeline` (15/15), `test-printing-messaging-integrations-rls-integration`; inventory `test-phase7-ledger-concurrency` (5/5), `test-phase7-stock-reversal` (24/24), `test-menu-inventory-rls-integration`; POS/KDS `test-orders-rls-integration`, `test-floor-kds-rls-integration`, `test-kds-sse-rls-integration`, `test-phase8-restaurant-e2e`; payments `test-payments-checkout-qr-rls-integration`, `test-payment-security`; auth/tenancy `test-identity-tenant-outlet-rls-integration`, `test-final-app-rls-integration`, `test-authorization`; `test-postgres-rls` (13 scenarios, RLS+FORCE 77/77, 0 unexpected errors).

### Defects found in QA
- Q1 (low): unneeded RECORD_AUDIO / SYSTEM_ALERT_WINDOW / legacy storage permissions (pre-existing). Fix: `android.blockedPermissions` in app.json (needs a new build).
- Q2 (low): no explicit RFCOMM connect timeout (OS default ~12 s).
- Q3 (medium, known): Tamil text on thermal receipts needs rasterised rendering.
- Q4 (cosmetic): no offline indicator on the login screen.
- Q5 (cosmetic): one blank frame between native splash and JS; splash logo round vs square on brand screen.
No crash, data-integrity or security defect found.

### Final matrix
| Area | Status |
|---|---|
| APK identity, integrity, signing (same cert as v1.1.0) | PASS |
| Manifest / Bluetooth permissions | PASS (Q1 noted) |
| Launch, splash animation, native login, no website | PASS |
| Login validation, Register/Invite navigation, back | PASS |
| Real sign-in and all authenticated screens | BLOCKED (authorised account needed) |
| Bluetooth permission timing in-app | BLOCKED (behind sign-in); startup: PASS |
| Printer logic (status, dedup, failure) | PASS (mocks) |
| EC58B Classic vs BLE | BLOCKED (hardware) |
| EC58B DISCOVERY / CONNECTION / TEST PRINT / POS-TO-PRINTER | BLOCKED (hardware) |
| Tamil on thermal print | FAIL by design (Q3) / NOT TESTED physically |
| Mobile + regression + RLS suites | PASS (25/25) |
| Launch performance and memory | PASS (measured) |
| Navigation / POS search latency | NOT TESTED (behind sign-in) |
| Website APK route | unchanged (v1.1.0) |

### Remaining manual acceptance
1. Owner installs v1.2.0 on an Android phone and signs in (own credentials).
2. Printers → Allow → Scan: record THERMAL PRINTER type (CLASSIC/LE/DUAL) → Pair (printer's own PIN) → Use → Print test receipt → photo of paper.
3. POS order → Print Receipt → confirm one receipt, status PRINTED.
4. Spot-check POS, inventory, KDS, reports, settings navigation on the phone.

## 23. Tamil receipts and Bluetooth reliability — 2026-12-19

Commits: `24ce0ea` (Tamil raster receipts, server), `9901933` (Bluetooth reliability, mobile). Baseline v1.2.0 (`b801751`, EAS `3774eaa7`) is preserved and **does not contain these changes**.

### Tamil + English receipts (server, applies to web, mobile and bridge printing)
- Receipts containing any non-ASCII text are rendered line by line with the bundled Noto Sans Tamil font (sharp 0.35.5 / Pango / HarfBuzz) into ESC/POS `GS v 0` raster bands; English-only receipts keep the original text stream byte-for-byte.
- Layout from the existing padded lines (centred header, item | price, rules, indents); long names wrap within the column; 58 mm = 384 dots, 80 mm = 576 dots; UPI QR retained; one band per line (≤255 rows).
- Fontconfig limited to bundled fonts: cold first render 75 ms (was ~9 s without it), later lines 0–1 ms.
- Failure path: if rendering fails, the text stream is kept (`rendering: TEXT_FALLBACK`) so a receipt still prints.
- Test print slip now includes one Tamil line, so an EC58B test print exercises the raster path.
- Decoded preview of the generated 58 mm byte stream: `phase7-qa/06-tamil-receipt-58mm-decoded.png` (Tamil header, items, wrapped long name, right-aligned prices, GST, bold total, Tamil footer).

`scripts/test-phase7-tamil-raster.ts` — 8/8 PASS: detection; layout classification; English stream unchanged; Tamil 58 mm = pure raster (strict parser: only ESC @, GS v 0, LF, cut — no stray UTF-8), 32 bands, 171 ms; every line inked, prices reach the right edge; 80 mm = 72 bytes/row; QR kept; 80-item Tamil receipt 267 bands / 6,436 dot rows (~805 mm) / 304 KB / 103 ms, heap ≈ flat.

### Bluetooth reliability (mobile)
- Native: connect timeout (8 s; socket closed to abort the blocking connect), size-based write timeout (10 s + 1 s per 4 KB; 300 KB raster → 85 s), ACL-disconnect event, lock-free close (no deadlock when unblocking a stalled write). `compileDebugKotlin` + `compileReleaseKotlin` rc=0.
- Orchestrator (`src/lib/print-orchestrator.ts`): PRINTED only after a successful write and a valid paper-OK status reply; silent printer → PRINT_REQUESTED; paper end → FAILED; connect/write error or timeout → OFFLINE; one reconnect only before any byte is written; never auto-rewrite after writing started; concurrent taps share one job/write/ACK.
- Panel: "Pairing…" state, pairing failed/cancelled and paired toasts from bond events; disconnect toast and status.

`apps/mobile/scripts/test-print-orchestrator.ts` — 14/14 PASS (fake native + API).

### Verification after these changes
| Check | Result |
|---|---|
| Web tsc / ESLint / `next build` | PASS / 0 errors, 450 warnings (baseline 451) / PASS |
| Mobile tsc / expo lint | PASS / 0 errors, 5 warnings (pre-existing) |
| Full PostgreSQL 17 regression | 42/42 PASS (`test-postgres-rls` rerun alone after the known port collision: 13 scenarios, RLS+FORCE 77/77, 0 unexpected errors) |
| Mobile scripts | 6/6 PASS (suite 7/7, workflows, realtime, oauth, escpos-status 5/5, orchestrator 14/14) |

### Status and blockers
- Physical EC58B print (English or Tamil): **BLOCKED** — needs the phone + printer. Raster output is proven only as a byte stream; whether the EC58B firmware accepts `GS v 0` is unverified (most 58 mm ESC/POS printers do; the existing QR already used it).
- To reach devices: Tamil receipts need a **web deploy** (server builds the bytes); Bluetooth reliability needs a **new EAS build** (1.2.1 / versionCode 4). Neither done — owner approval required.

## 24. Signed test build 1.2.1 (versionCode 4)
EAS build `02fb41d6-07db-427e-b779-7101e56d21cb`, profile `production-mobile` (internal), commit `5f9ce50`. Not on the website (manifest still v1.1.0).
- `com.restronex.mobile` 1.2.1 / versionCode 4; 126,832,812 B; SHA-256 `c059f39697b92d3d0fe6e7f7440f00b5735aaed9af719845c5655f6403596ce1`; archive intact.
- APK Signature Scheme v2 valid, cert `a0e62adf…0f80` (same EAS key as v1.1.0 / v1.2.0, installs as an update).
- Contains the new native timeout/disconnect code (classes.dex markers) and the new pairing/disconnect/offline messages in the Hermes bundle; no ACCESS_LOCAL_NETWORK.
- Tamil raster receipts are built by the web server, so phone prints use them only after the web release is deployed; until then the phone prints the current Production (text) receipt.
- Physical EC58B tests: BLOCKED pending owner phone test.

## 25. Emulator QA of 1.2.1 — Android and iOS

### Android (exact EAS APK `02fb41d6`, Android 17 / API 37 arm64 emulator, host GPU)
| Test | Result |
|---|---|
| Install as update over 1.2.0 (same key) | `Success`, versionCode 4 / 1.2.1 — PASS |
| Launch sequence | native splash → animated brand screen → native login (`phase7-qa/07-v121-launch-sequence.png`) — PASS |
| Cold start to first frame | 1,242 / 1,079 / 749 ms |
| Hot resume | 48 / 51 / 86 ms |
| Cold start to interactive login (UI poll) | 4.54 / 4.08 / 4.24 s (1.2.0 measured 3.35–3.86 s on a warmer emulator; not treated as a regression without a same-conditions rerun) |
| Memory after launch | TOTAL PSS 90,255 KB (Java 16,464 KB, native 20,676 KB) |
| Login empty-submit validation | "Please enter both email and password." (`08`) — PASS |
| Register / Accept Invite + Android back | PASS |
| Offline cold start | login renders, no crash — PASS |
| Crashes / ANR / startup permission requests | 0 / 0 / 0 — PASS |
| Signed-in screens, Printers panel, Bluetooth scan/pair/print | BLOCKED (no authorised dev sign-in; emulator has no real Bluetooth radio) |

### iOS
**BLOCKED (environment):** Xcode 27.3 is installed but no iOS Simulator runtime is installed on this Mac (`xcrun simctl list runtimes` is empty), so no simulator exists. Setup (Apple runtime download) is offered in the Claude Desktop iOS Simulator panel and needs the owner to start it. Once a runtime exists: build the app for the simulator (`expo run:ios` / EAS simulator build), then run the same launch/login/navigation checks. Expected iOS printer behaviour: the Bluetooth module is Android-only, so the Printers panel shows "Not available here" (`BtPrinterNative` is null on iOS); network/bridge printers still work via the server.

## 26. Phase 7 web release to Production — 2026-12-20 (owner-authorised)

### Release source and gates
- Source: clean detached worktree `RESTRO NEX /phase7-deploy-3137232` at `3137232640e8dd1817ccc623d8d3a933fda471db` (0 modified files; `.vercel/` link only). Vercel recorded no git metadata (detached HEAD, no upstream), so this worktree is the source of record.
- Diff vs live `e95f680d`: 22 web files (Phase 7 fixes listed in §3/§23) + F-1 migration file. No Prisma schema change; no new database migration (F-1 already applied and recorded in Production); `supabase/`, `scripts/`, `reports/`, `apps/mobile/` excluded by `.vercelignore`.
- Secrets scan of the full diff: no keys, tokens, connection strings or secret-like files.
- Gates passed before deploy: 42/42 PostgreSQL 17 suites, 6/6 mobile scripts, web tsc / lint (0 errors) / `next build`.

### Staging
`dpl_76xa9228CzeMP5eV6P9g52Fbx95w` → https://restronex-staging.vercel.app. Health 200 (database healthy), `/`, `/pricing`, `/download`, `/owner/login`, `/staff/login`, `/api/releases/android` 200; `/api/orders`, `/api/print-jobs` (GET and POST), `/api/inventory`, `/api/outlets` 401 unauthenticated. Download App modal (real browser): "Download Android APK v1.1.0" + "Install steps & SHA-256 checksum" (`phase7-qa/09-download-app-modal-staging.jpg`). Staging APK route 503 (APK URL variable only configured in Production) — expected.

### Production
- **Deployment `dpl_5VnuP7wmC4hmewEWyNcuwn1BuTpk`** → https://www.restronexpos.com (`restronex-7ottav8et-wafflehousevellore-4547.vercel.app`), state READY, target production.
- Vercel Linux build: compiled + TypeScript OK, 141 pages, build traces collected, no sharp/font errors.
- Post-deploy: health 200 (database healthy); key pages 200; protected APIs 401 unauthenticated.
- Website → APK: `/downloads/restronex-mobile-latest.apk` → 200 `application/vnd.android.package-archive`, 126,727,132 B, SHA-256 `9472f748…71a1`, cert `a0e62adf…0f80` — unchanged v1.1.0, as intended (1.2.1 is not published to the website until physical printer acceptance).
- **Rollback:** promote `dpl_ELtaicSBAvhhUJixGBhBuXjPtE71` (previous Production, `e95f680d`) in Vercel. No database rollback needed (no schema change).
- Not exercised in Production: Tamil raster receipt rendering (needs a signed-in print of a Tamil receipt); it falls back to the text receipt if rendering fails at runtime.

### Mobile artifacts
| Build | Platform | Version | Artifact | SHA-256 |
|---|---|---|---|---|
| `02fb41d6-07db-427e-b779-7101e56d21cb` | Android APK (EAS-signed, cert `a0e62adf…`) | 1.2.1 / 4 | https://expo.dev/artifacts/eas/c9NOfVHzPEb5lBm2sm-WAK32C4qc5vdmHYA5npUw59g.apk | `c059f396…6ce1` |
| `054750bd-6e3a-42e6-af37-f7d97a288ecc` | iOS Simulator .app (unsigned, arm64 + x86_64, iOS ≥ 16.4) | 1.2.1 / 1 | https://expo.dev/artifacts/eas/E7l4cZQ419q35NPA-bUL--SWDNInHAesb5StgeNRsMs.tar.gz | `03bec77b…454c` |

### Final status matrix
| Area | Status |
|---|---|
| Web release in Production (`dpl_5VnuP7wm…`) | PASS (deployed, smoke-tested) |
| Website APK download + manifest + Download App button | PASS |
| Database / RLS / tenant isolation / payments / inventory ledger / KDS (automated) | PASS (42/42) |
| Android 1.2.1 install, launch, animation, login, nav, offline, logs | PASS (emulator) |
| Signed-in POS / orders / inventory / KDS / invoices / reports / settings on device | BLOCKED (owner sign-in) |
| EC58B discovery / connection / test print / POS print, Classic vs BLE | BLOCKED (owner phone + printer) |
| Tamil receipt on paper | BLOCKED (printer); byte stream PASS; Production runtime NOT TESTED |
| iOS simulator QA | BLOCKED (iOS runtime still installing via Xcode); app built and verified |
| WhatsApp live delivery | BLOCKED (Meta setup, §10) |
| Live Razorpay payment | NOT TESTED (policy) |
