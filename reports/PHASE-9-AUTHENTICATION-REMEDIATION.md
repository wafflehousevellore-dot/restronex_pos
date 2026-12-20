# Phase 9 — Android Authentication & Session Isolation

Branch `fix/phase-9-android-auth-print-perf` (from release `f63654a`). Commits `767c047`, `08cdcc9`. **Not deployed; no new APK published.**

## 1. Architecture (inspected, unchanged)
- Native Expo Router app (`apps/mobile/app`). **No WebView.** Login is a native screen using `@clerk/clerk-expo` 2.20.4 (`useSignIn`: email + password, email-code verification, second factor, device verification).
- Clerk session token cache: `expo-secure-store` (Android Keystore), not AsyncStorage.
- Start gate `app/index.tsx`: no Clerk session → `/(auth)/login`; no membership → `/(auth)/no-membership`; otherwise → dashboard. The server (`/api/mobile/context`) resolves organisation, outlets and role from the database; every API call carries a Clerk JWT that the server verifies.
- The app leaves for the website only on purpose: Register (web sign-up and payment), Subscription (web billing), and invoice links in POS and wholesale.
- APK 1.2.1 = package `com.restronex.mobile` (EAS profile `production-mobile`, Production Clerk `pk_live`).

## 2. The reported symptom
**Not reproduced on a clean install.** APK 1.2.1 (SHA-256 `c059f396…`) on a wiped Android 17 emulator opened on the native Login screen (screenshot `fresh-launch-1.png`). No account, restaurant data or shared demo account was present. No hard-coded or pre-authenticated sign-in path exists in the code (test-checked).

Plausible causes of what was seen:
1. **An app update, not a fresh install.** Installing a new APK over one that was signed in keeps that session (normal Android behaviour). APK 1.2.1 was installed as an update during Phase 7/8 QA on devices that had been signed in.
2. **Android Auto Backup** was enabled (`allowBackup=true`). Session tokens were excluded from backup, but cached menu and cart data were not protected by account.

Separately, the inspection found real cross-account defects. These are fixed:

| # | Defect | Impact |
|---|---|---|
| A1 | Sign-out did not clear the React Query cache | The next person on a shared phone could briefly see the previous user's data |
| A2 | POS menu cache and unsent cart stored under one device-wide key | User B could see user A's cart, or A's restaurant menu if offline |
| A3 | Offline queue replayed with whoever was signed in | User A's queued stock or order actions were sent with B's session; the server refused them (403), then the app **deleted** them |
| A4 | `(app)` screens had no session guard of their own | A deep link could open an in-app screen shell without a session (APIs still returned 401, so no data) |
| A5 | Auto Backup on | Reinstalling could restore app data from Google backup |

## 3. Fixes (smallest safe changes, same architecture and Clerk provider)
| Fix | File |
|---|---|
| Per-user scope: when the signed-in Clerk user changes (sign-out, revoked or expired session, other account), clear the query cache and per-user device caches before anything renders | `src/context/AppSessionContext.tsx`, `src/lib/session-scope.ts` |
| Menu cache and POS draft keyed by user + restaurant; draft only written after that user's draft loads | `app/(app)/pos.tsx` |
| Offline queue items record their owner and are replayed only for that user (older items without an owner still sync) | `src/lib/offline-queue.ts` |
| `(app)/_layout` redirects to Login without a Clerk session | `app/(app)/_layout.tsx` |
| `android.allowBackup: false` | `app.json` |

The Login screen, server validation, membership resolution and role permissions are unchanged. Nothing was weakened.

## 4. Tests
**Automated:** `scripts/test-phase9-mobile-session-isolation.ts`, **14/14**. Covers queue ownership, user switch, signed-out device, legacy items, cache clearing, login gate, deep-link guard, SecureStore token storage and Auto Backup off.

**Device tests.** Run on an Android 17 emulator with a locally built release APK of this branch (`com.restronex.pos.qa`). It points at an isolated local server and the **Staging** Clerk development instance, with disposable test accounts. Emulator only, not a physical phone.

| # | Case | Result | Evidence |
|---|---|---|---|
| 1–2 | Fresh install, first launch | **PASS**: Login screen | APK 1.2.1 and QA build; cold start 2.28 s (QA) / 2.45 s (1.2.1) |
| 3 | Successful login (owner A) | **PASS**: native dashboard for A's restaurant only, role OWNER | |
| — | New-device verification (Clerk device trust is on for Staging and Production) | **PASS**: "Device Verification Required", then the email code, then signed in | |
| 4 | Invalid password | **PASS**: "Incorrect email or password.", stays on Login | |
| 5 | No restaurant membership | **PASS**: "No active restaurant membership found", no data | |
| 6 | Logout | **PASS**: Login screen | |
| 7 | Relaunch after logout | **PASS**: Login screen | |
| — | Relaunch while signed in | **PASS**: same user's session and cart restored | |
| 8 | Token expiry (about 60 s JWT) after 80 s idle and 70 s in background | **PASS**: data loads, no re-login | |
| 9 | Session revoked on the Clerk server | **PASS**: relaunch shows Login | |
| 10 | Two accounts on one device | **PASS**: B saw only B's restaurant and an **empty** cart (A had 2 items, ₹300 unsent); no A identifiers on screen. A signing in again saw an empty cart (cleared at sign-out) | |
| 11 | Uninstall and reinstall after sign-in | **PASS**: Login; Android package flags show backup disabled | |
| 12 | Website signed in (Chrome, same phone), app newly installed | **PASS**: app shows Login | |
| 13 | App signed in, browser signed out | **PASS**: website `/app/dashboard` shows Owner Login; app stays signed in as B | |

Server-side isolation (each user reaches only their own restaurant and outlet) is covered by 44/44 database suites and E2E RBAC; see `PHASE-9-REGRESSION-RESULTS.md`.

## 5. Remaining limitations
- No physical-phone run. Repeat cases 1, 3, 6, 10 and 11 on the restaurant's phone.
- Signing out clears that user's unsent POS cart by design (security over convenience). Queued offline actions are kept for their owner.
- Production Clerk requires device verification on a new phone. Owners need access to their email for the code.

## 6. Deployment requirements
- A new Android build is required: EAS `production-mobile`, versionCode 5 / version 1.2.2. APK 1.2.1 does not have these fixes.
- Installing over 1.2.1 keeps the existing session (an update, not a fresh install). For a clean start, uninstall 1.2.1 first or use Sign Out.
- No server, Clerk or database change is needed for these fixes.
