# RestroNex — Final Client Handover Report (audit 20 Dec 2026, read-only)

No deployment, setting change, schema change, charge, refund, message or deletion was made during this audit.
Legend: **PASS** (evidence captured) · **FAIL** · **BLOCKED** (named prerequisite) · **NOT TESTED**.

## Decision
**READY FOR CONTROLLED CLIENT ONBOARDING** — with the conditions in §9. All software gates for onboarding, billing, inventory, KDS, reports, staff access, tenant isolation and payment security pass with evidence. Physical receipt printing on the EC58B has **not** been accepted on a real device, and backups are manual (Free plan); both must be handled during the controlled onboarding, not assumed.

## 1. Production identity — PASS
| Item | Value |
|---|---|
| Deployment | `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb` (Phase 8.1, source `c01971d`, 20 Dec 2026), www.restronexpos.com — previous: `dpl_GxJdmX5bTMijxJ54mjqwPq2gnyYk` (`bf4e30f`) |
| Source commit | `bf4e30f5f5e3f42e666868ad608e1c33e036a569` (clean worktree `phase8-deploy-bf4e30f`, 0 changes) |
| Release | Phase 8 (branch `release/phase-7-mobile-pos`); web `package.json` version 0.1.0 is not used as a release number |
| Rollback | promote `dpl_GxJdmX5bTMijxJ54mjqwPq2gnyYk` (no DB change to undo) |
| Android on website | v1.1.0 / versionCode 2, SHA-256 `9472f748…71a1`, cert `a0e62adf…0f80` |

## 2. Production smoke test (read-only) — PASS
- 200: `/api/health` (DB healthy), `/`, `/pricing`, `/features`, `/get-started`, `/owner/signup`, `/owner/login`, `/staff/login`, `/download`, `/api/releases/android`, `/downloads/android-release.json`, `/privacy`, `/terms`, `/refund-policy`.
- 401 unauthenticated: `/api/orders`, `/api/print-jobs`, `/api/whatsapp/config`, `/api/outlets`, `/api/inventory`, `/api/reports`, `/api/platform/tenants`; `/api/payments/refund` GET 405.
- Razorpay webhook with forged signature → 401.
- APK route → 302 to the published v1.1.0 asset (verified file earlier: 200, `application/vnd.android.package-archive`, 126,727,132 B, matching SHA-256 and certificate).
- Vercel runtime errors since the deploy: none.

## 3. Clerk (Production) — PASS
- Email (code-verified) + password (≥ 15 chars, breached-password check) + Google enabled; phone sign-in off.
- Apple disabled (was non-functional; 0 users linked). Live `/owner/login` and `/owner/signup` show only email and "Continue with Google".
- Staff access does not depend on Clerk organizations (app membership is authoritative; Clerk org sync best-effort).

## 4. Razorpay (live, read-only) — PASS with one known item
- Production env has `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`; public key is live mode (observed in the client bundle in Phase 7).
- Live account: 7 payments total (6 captured, 1 failed), all small owner test amounts; 0 refunds. No charge or refund made.
- Latest live payments (18 Dec) recorded `COMPLETED` with payment IDs; webhook events `PROCESSED` through 18 Dec → live webhook + verify path works on current code.
- **Known item (not blocking):** 5–6 Dec, before the Phase 6L webhook fix: 1 captured payment still `PENDING` in the DB, 19 `PENDING` + 1 `FAILED` webhook events. The affected tenant ("Maruthi's Organization") has an ACTIVE subscription to 4 Jan 2027, so no customer is left unactivated. Historical webhooks are not replayed (policy); clean-up is an owner decision.
- Test mode: Staging test order creation PASS; test-mode Checkout UI capture NOT TESTED.

## 5. Supabase — PASS (backups: RISK)
- Production: ACTIVE_HEALTHY, PostgreSQL 17.11; RLS + FORCE RLS 79/79; 0 invalid indexes; app role NOBYPASSRLS / NOSUPERUSER; security advisors 0; 6 tenants, 10 outlets, 635 orders, 24 MB, 16 connections.
- Tenant/outlet isolation: 43/43 database suites (incl. RLS, tenant/outlet, orders, payments, KDS, inventory) and E2E staff RBAC (403 outside assigned outlet).
- **Backups: Free plan → no automated backups, no self-service restore.** Last verified manual backup + restore drill: 19 Dec 2026. Procedure: `reports/BACKUP-AND-RESTORE-RUNBOOK.md`.

## 6. Handover guide vs deployed app — PASS (corrected)
`CLIENT-HANDOVER-GUIDE.md` claims were checked against E2E tests, code and live configuration; corrected items: staff role names, backup promise (Free plan), Apple sign-in, WhatsApp status, password length. Restaurant-facing checklists: `OWNER-CHECKLISTS.md`; first-restaurant checklist: `FIRST-RESTAURANT-ONBOARDING-CHECKLIST.md`.

## 7. Test evidence (emulator / automated vs physical)
| Area | Result | Type of evidence |
|---|---|---|
| Browser E2E (onboarding, auth, POS, KDS, inventory, payments, reports, staff, printing, mobile web) | **37/37 PASS** | automated, production build bound to Staging Clerk + isolated DB |
| Database regression | **43/43 PASS** | disposable PostgreSQL 17 |
| Android APK 1.2.1 (signed, verified) | PASS | **emulator** (Android 17): install-as-update, launch, animation, login, nav, offline, 0 crashes |
| Android on a real phone | **NOT TESTED** | owner device required |
| iOS | **BLOCKED** | iOS Simulator runtime not installed; no device; native iOS app not distributed (web only) |
| Printer logic (status, timeouts, duplicate protection, Tamil raster bytes) | PASS | unit/mock + server E2E |

## 8. EC58B physical printer acceptance — BLOCKED
Not visible to the Mac; no Android phone + printer connected to this session. Classic vs BLE undetermined. **No physical print has been observed. Not passed.** APK 1.2.1 remains unpublished on the website by rule.

## 9. Conditions for controlled onboarding (do these tomorrow)
1. **Before** the restaurant starts: take and verify a manual backup (runbook §3–4).
2. Install APK **1.2.1** on the restaurant's Android phone from the EAS link (not the website, which has 1.1.0), sign in, and run acceptance checklist items 7–9 with the EC58B. If the printer fails, continue with **digital invoice link / PDF** and browser printing, and report the printer type shown in the app.
3. Onboard with someone from RestroNex present for the first service; use the owner acceptance checklist.
4. Tell the owner WhatsApp invoices are not live (share link / PDF instead) and there is no iPhone app (use the website).
5. Plan the Supabase Pro upgrade before onboarding several paying restaurants.

## 10. Known limitations disclosed to the client
- WhatsApp invoice delivery not live (Meta app, verification, template and env vars pending); senders saved earlier show "Reconnect required"/"Setup required".
- No native iOS app; iPhone users use the website (Add to Home Screen).
- Mobile Bluetooth printing: Android only, Bluetooth Classic (SPP) printers; BLE-only printers not supported in the app. EC58B not yet physically verified.
- Backups manual (Free plan).
- Sign in with Apple not offered.

## 11. Matrix
| Category | Status |
|---|---|
| Production deployment identity | PASS |
| Public pages / health / registration / download routes | PASS |
| Protected API rejection / webhook signature security | PASS |
| Clerk Production sign-in options | PASS |
| Razorpay live configuration (read-only) | PASS (known historical reconciliation item) |
| Razorpay test-mode Checkout UI capture | NOT TESTED |
| Supabase health, RLS, isolation | PASS |
| Backups | RISK (manual only) |
| Onboarding / POS / KDS / inventory / billing / reports / staff (E2E) | PASS |
| Android 1.2.1 on emulator | PASS |
| Android on physical device | NOT TESTED |
| EC58B physical printing | BLOCKED |
| iOS | BLOCKED |
| WhatsApp live delivery | BLOCKED |
| Client documentation and disclosures | PASS |
