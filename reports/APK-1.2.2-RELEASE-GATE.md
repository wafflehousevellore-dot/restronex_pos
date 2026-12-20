# RestroNex Mobile 1.2.2 — Release Gate Report

Source: branch `fix/phase-9-android-auth-print-perf`, commit `0a9c375` (Phase 9 fixes + version bump), built from release `f63654a`.
EAS build: `ff1ac6a2-4f57-4df3-a76e-b66c38588a86`, profile `production-mobile` (Production API + Production Clerk `pk_live`), remote keystore "Build Credentials sGOIgm-rgm (default)".
**Not deployed. Not published on the website. APK 1.2.1 remains the customer APK.**

Legend: **PASS** (evidence captured) · **FAIL** · **BLOCKED** (named prerequisite) · **NOT TESTED**.

## Decision: **NOT READY TO PUBLISH. Do not replace APK 1.2.1 yet.**
The software checks on the artifact pass. Publishing is blocked on owner-operated Production sign-in tests, a physical EC58B print, a physical phone, and a browser E2E gate that is currently red (environmental, reproduced on the release baseline).

## 1. Gate summary
| # | Gate | Result |
|---|---|---|
| 1 | EAS build `ff1ac6a2` from commit `0a9c375`, profile `production-mobile` | **PASS** (FINISHED) |
| 2 | Artifact downloaded and fingerprinted | **PASS**: 126,837,508 B, SHA-256 `b0edc43cd372181e9839396208c05161e534eb90dda33f81b7f9f103157defa7` |
| 3 | Package ID `com.restronex.mobile` | **PASS** |
| 4 | versionName 1.2.2, versionCode 5 (1.2.1 = 4) | **PASS** |
| 5 | Signing certificate equals 1.2.1 | **PASS**: SHA-256 `a0e62adf3496139b559eb73972641a4a0eca3c43455b012eab0d44658aba0f80` on both (v2 scheme); installs as an update over 1.2.1 |
| 6 | Android backup | **PASS**: `allowBackup=false` (1.2.1: true); installed package flags lack `ALLOW_BACKUP` |
| 7 | No cleartext traffic, not debuggable | **PASS** (neither attribute present) |
| 8 | Permissions unchanged from 1.2.1 | **PASS** (identical list) |
| 9 | Embedded config | **PASS**: API `https://www.restronexpos.com`; Clerk `pk_live` → `clerk.restronexpos.com`; no `10.0.2.2`/local URL. The single `pk_test_` string is an SDK prefix literal, also present in 1.2.1, not a key. Phase 9 code present (scoped caches, session cleanup, compatibility switch) |
| 10 | Mobile code = the build that passed the 13 device auth cases | **PASS**: only difference from `1173fae` is the version bump |
| 11 | Fresh install → Login screen (emulator, Android 17) | **PASS**: first launch 1.36 s; screenshot `apk122-fresh-launch.png` |
| 12 | Wrong credentials rejected (Production) | **PASS** for an unknown account ("No account found with that email address."). Wrong password on an **existing** Production account: **BLOCKED** (needs an owner-operated account); same code passed on Staging ("Incorrect email or password.") |
| 13 | No dashboard, restaurant data or previous session before login | **PASS**: clean install; deep links `restronexmobile://dashboard` and `://pos` while signed out → Login; no Clerk token minted, so no authenticated API call; 0 crashes, 0 JS errors in logcat |
| 14 | Production sign-in, sign-out, relaunch, account switching, revoked session, reinstall after sign-in | **BLOCKED**: needs owner-operated testing with real accounts (`PHASE-9-CLIENT-ACCEPTANCE-CHECKLIST.md` §A). The same code passed all cases on Staging (emulator) |
| 15 | Physical Android phone | **BLOCKED**: no device connected |
| 16 | EC58B printing (speed, Tamil, reliability, compatibility mode) | **BLOCKED**: no printer. Speed gains are software-measured only |
| 17 | Database regression | **PASS** 44/44 |
| 18 | Unit / script tests | **PASS**: session 14/14, Tamil receipt 8/8, print orchestrator 15/15 |
| 19 | Browser E2E | **FAIL**: 36 passed / 5 failed. All 5 are `networkidle` timeouts caused by Clerk Protect polling; the unchanged release build fails the same way. Must be green (test fix) or formally waived before release |
| 20 | Phase 9 web changes on Production (auth fast path, mixed Tamil receipts) | **NOT DONE**: needs a separate approved web deploy. APK 1.2.2 uses only existing APIs, so it also works against the current Production server; that pairing is **NOT TESTED** beyond the login screen |

## 2. Artifact
`https://expo.dev/artifacts/eas/XW2CMJQOBrzspFP8SkKX-Xi3vtWsWhNrXIoa0fdHlEw.apk`. Local copy in the session scratchpad `apk-1.2.2-ff1ac6a2/app.apk` (not in the repo).

## 3. Before publishing (in order)
1. Owner runs `PHASE-9-CLIENT-ACCEPTANCE-CHECKLIST.md` §A on a real phone with real accounts (uninstall 1.2.1 first for a true fresh install).
2. EC58B §B: English and Tamil receipts, 5 in a row, offline and recovery; compatibility mode only if garbled.
3. Fix or formally waive the E2E `networkidle` failures.
4. Only then publish 1.2.2 on the website (`ANDROID_MOBILE_APK_URL`, release manifest), which is a Production change that needs separate approval.

## 4. Rollback
APK 1.2.1 (`c059f396…6ce1`, same signing key) stays available. Android won't downgrade over 1.2.2 (versionCode 5 > 4); rolling a phone back needs an uninstall, then installing 1.2.1.

## 5. Background task failures in this session (all investigated)
Exit code 143 = 128 + 15 = terminated by SIGTERM. In every 143 case below, my own `lsof -ti tcp:<port> | xargs kill` sent that signal to stop a test server before a rebuild, or at the end of a run. Each server log shows "Ready", and none shows a crash, unhandled error or port error before the kill. The only error lines in two logs are `InsufficientStockError` from the inventory E2E test, which deliberately oversells stock and expects a rejection.

| # | Task | Exit | What it was | Root cause | Classification |
|---|---|---|---|---|---|
| 1 | `bnf31j5xx` | 143 | `next start -p 3001`, Phase 8.1 build #1 | Stopped by me to rebuild after the tables cache fix | Intentional stop, not a defect |
| 2 | `bnhxq36ik` | 143 | `next start -p 3001`, Phase 8.1 build #2 | Stopped by me after the Phase 8.1 E2E (16/16) | Intentional stop |
| 3 | `b8zwx8xkm` | 143 | `next start -p 3001`, `c01971d` full-gate server | Stopped by me before the Phase 8.1 Production deploy, after E2E 41/41 | Intentional stop |
| 4 | `bela3rpup` | **1** | `next start -p 3002`, Phase 9 build | **Real start failure:** `EADDRINUSE :::3002`. Port 3002 was held by an unrelated project (`craftandcode agency`, pid 59879). I didn't check the port before starting. Not a RestroNex defect; the server was started on 3007 instead and the other process was left untouched | Real failure: environment / my port choice |
| 5 | `b7t1pkcle` | 143 | `next start -p 3007`, Phase 9 build #1 | Stopped by me to rebuild with the auth fast path | Intentional stop |
| 6 | `b0gbzvs5f` | 143 | `next start -p 3008`, unchanged release build for the A/B comparison | Stopped by me after the comparison | Intentional stop |
| 7 | `bphc43bq3` | 143 | `next start -p 3007`, Phase 9 build #2 | Stopped by me at the end of the regression | Intentional stop |
| 8 | `bkjqr2uu1` | killed | Production read-only smoke loop (curl) | **Real hang:** the loop stopped on `GET /terms`. My curl had **no timeout** (`-m`), so one hung response blocked it. The command was moved to the background, then stopped. Re-test with `-m 20`: `/terms` 200 in 0.59 s and 0.31 s; all other routes as expected; Vercel runtime errors showed none from that request | Test-harness defect (no timeout) plus one **unexplained transient slow response** on Production `/terms`. Not reproduced; cause not proven |
| 9 | `b7za3lex4` | killed | Phase 9 full E2E run #1 | Stopped by me after 3 early failures, all `net::ERR_NAME_NOT_RESOLVED` for `cdn.protect.clerk.com`. That is Clerk's bot-protection script, newly loaded by both Clerk instances; this Mac's hotspot DNS (172.20.10.1) doesn't resolve it, while public DNS (1.1.1.1) does | Environmental: external Clerk change plus local DNS |
| 10 | `b1itz91h6` | **0** (masked) | Phase 9 full E2E run #2 (with host-resolver workaround) | **Playwright itself exited 1** (`exit=1` in the output): 36 passed, **5 failed**, 1 skipped. The task reported 0 because my wrapper ended with `grep … | tail`, whose status replaced Playwright's. All 5 failures are `page.goto(…, waitUntil: "networkidle")` timeouts: Clerk Protect polls about every 300 ms, so `networkidle` is rarely reached. The unchanged release build failed the same tests the same way (once: 2/5; ×3 repeats: 3/6 vs Phase 9 2/6) | Wrapper masked the exit code (my mistake; failures were printed and reported). Test failures: **environmental, reproduced on baseline**. The E2E gate is still **not green** |

Not counted: `bb12q2dde` (the emulator process; runs while the emulator is up, booted since 04:15 UTC) and `b0t0x73av` / `b8cvzxr7t` (read-only EAS status pollers).

**Fixes for the harness problems above:**
- Always pass `-m <seconds>` to curl in smoke checks.
- Check a port is free before `next start`.
- Never end a test wrapper with a pipe that hides the runner's exit code (use `set -o pipefail` or capture `$?` first).
- Replace the 51 `networkidle` waits with explicit element waits (separate change, P2).
