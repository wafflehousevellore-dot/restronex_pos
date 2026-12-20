# Phase 9 — Regression Results

Branch `fix/phase-9-android-auth-print-perf` (from release `f63654a`). Environment: local production build on port 3007, Staging Clerk development instance, isolated local PostgreSQL, Razorpay test/mock mode. 20 Dec 2026. **Nothing deployed; Production untouched.**

## Summary
| Gate | Result |
|---|---|
| TypeScript (web) | PASS (`tsc --noEmit`, 0 errors) |
| TypeScript (mobile) | PASS (0 errors) |
| ESLint (web: src, tests, scripts) | 0 errors |
| ESLint (mobile) | 0 errors, 6 warnings (existing style warnings) |
| Production build (`next build`) | PASS |
| Android release build (Gradle, QA flavour) | PASS (`app-release.apk`, 126.9 MB) |
| Database regression (disposable PostgreSQL 17) | **44/44 PASS**: the 43 existing suites + the Phase 9 session test. `test-orders-rls-integration` and `test-user-appearance-rls` failed in the batch only because they start their own PostgreSQL on port 55433, which I had borrowed; both pass when run on their own |
| Unit / script tests | Phase 9 session isolation **14/14**; Tamil/English receipt **8/8**; mobile print orchestrator **15/15** |
| Android device auth cases (emulator) | **13/13 PASS**, plus device verification and same-user restore (see `PHASE-9-AUTHENTICATION-REMEDIATION.md`) |
| Browser E2E (41 existing + 4 table/QR, 1 opt-in profile skipped) | **36 passed, 5 failed**. All 5 are the same environmental failure, reproduced on the unchanged release build (below) |

## E2E failures: environmental, not regressions
**What changed:** between the morning run (41/41 at 04:20 UTC, same release code) and this afternoon, Clerk began loading **Clerk Protect** on both the Staging and Production instances. It is a bot-protection script from `cdn.protect.clerk.com`, which polls `*.client.protect.clerk.com` about every 300 ms. This is not a RestroNex code or config change; no Clerk setting was changed by this work.

**Effect on the test harness:**
1. This Mac's DNS (a phone hotspot, 172.20.10.1) does not resolve `cdn.protect.clerk.com`, although public DNS (1.1.1.1) does. Tests that fail on any failed network request therefore fail. Worked around with an opt-in Chromium host-resolver rule (`PLAYWRIGHT_HOST_RESOLVER_RULES`, added to `playwright.config.ts`); assertions are unchanged.
2. Protect's continuous polling means pages with Clerk rarely reach Playwright's `networkidle`, which 51 test steps wait for. The 5 failures are all `page.goto(…, { waitUntil: "networkidle" })` timeouts.

**Proof it is not Phase 9:** the same tests, same environment, against the unchanged release build (port 3008):

| Run | Release build | Phase 9 build |
|---|---|---|
| The 5 failing tests, once | 2 failed / 3 passed | 3 failed / 2 passed (full run: 5 failed) |
| `auth:41` + `responsive:6`, × 3 each | 3 failed / 3 passed | 2 failed / 4 passed |

The failing set moves between runs on both builds, so it is timing-dependent. The two tests that failed in the full run but passed on re-run (printing invoice page, guest QR mobile) passed on Phase 9 when re-run.

**Customer impact check:** with Protect blocked (this network), the Clerk sign-in form still renders on Production `/owner/login` (3.1 s), and a full website sign-in on the emulator completed on the same network.

**Recommended follow-up (test maintenance, P2):** replace `waitUntil: "networkidle"` with `"load"` plus an explicit wait for the element each test needs. Playwright itself advises against `networkidle`. This needs its own change and review because it touches 51 steps.

## Functional coverage after Phase 9 (E2E specs passing on Phase 9)
Onboarding and organisation, dashboard, POS (search, hold/resume, split payment, add-ons, duplicate checkout, GST), menu, inventory (stock in/out, suppliers, wholesale), tables and QR guest ordering (4 journeys), KDS, payments (Direct UPI, refund bounds, webhook HMAC), reports and exports, staff invite / RBAC / outlet isolation, printing (58/80 mm thermal, invoice PDF), authenticated mobile web layout. Environmental failures only on: unauthenticated route sweep, Clerk login page render, public marketing sweep, and, in the full run only, the invoice PDF and guest QR mobile pages.

## Artifacts (session scratchpad, not in the repo)
`p9/e2e-full.log`, `p9/e2e-baseline5.log`, `p9/e2e-p9-5-rerun.log`, `p9/dbresults.txt`, `p9/bench-*.txt`, `p9/vitals-*.txt`, emulator screenshots `p9/qa-*.png`.
