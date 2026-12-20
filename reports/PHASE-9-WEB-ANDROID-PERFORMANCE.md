# Phase 9 — Website and Android Rendering Performance

Branch `fix/phase-9-android-auth-print-perf`, commit `1173fae`. **Not deployed.**
Measured on a local production build (`next build` + `next start`) with an isolated local PostgreSQL and the Staging Clerk development instance, using a disposable test restaurant. Absolute numbers are lower than on Vercel + Supabase (eu-west-1) from India, where network round trips add latency. The before/after differences are what matter.
Tool: `tests/e2e/perf/web-vitals.perf.spec.ts` (opt-in `RUN_WEB_VITALS=1`, optional `CPU_THROTTLE=4`). It uses browser PerformanceObserver entries: LCP, layout shift, long tasks, Event Timing, navigation timing and resource timing.

## 1. Root causes found
| # | Finding | Evidence | Status |
|---|---|---|---|
| W1 | **Every authenticated page render and every API request called the Clerk Backend API** (`currentUser()` for web, `users.getUser()` for Android Bearer tokens) just to read profile data, which is already in the database for returning users | Authenticated TTFB 366–576 ms vs 1–60 ms for public pages | **FIXED** (`src/lib/auth.ts`) |
| W2 | 401 console errors for a signed-in owner on POS, Tables and Orders | Baseline profile; none after W1 | Resolved by W1 (observed; probably intermittent failures of the per-request Clerk call) |
| A1 | Mobile POS rebuilt the menu array every render, so the product grid's data and `renderItem` changed on every cart tap and keystroke and re-rendered all visible cards | Code inspection | **FIXED** (`app/(app)/pos.tsx`, memoised data and renderItem, FlatList windowing) |
| W3 | JavaScript weight: about 1.2 MB raw / **387 KB gzip** initial JS on the public home page; 1.6–2.0 MB raw on app pages. Largest chunks: Next runtime + Sentry 416 KB, recharts 387 KB (lazy, dashboard/reports), Clerk 127 KB (loaded on public pages too) | Build chunk analysis | Not changed. Recommendation in §5 |
| W4 | Pricing page requests `/api/subscription-plans` twice | Profile | Not changed (P3) |
| W5 | First load of the guest QR page on a fresh server instance: about 0.5–0.6 s TTFB (route code loading); repeat loads 5–15 ms | Profile | Not changed; inherent to cold starts |

**W1 security reasoning:** `auth()` and `verifyToken()` still verify Clerk's signed session or JWT on every request, so revoked or expired sessions are still refused. The skipped call only returned profile fields. It still runs for first-time provisioning and linking, and for the platform-owner email-verification check.

## 2. Website — before / after (same build except W1, unthrottled; each page loaded twice, the slower run shown)
| Page | TTFB before → after | LCP before → after | CLS before → after | Console errors before → after |
|---|---|---|---|---|
| Dashboard | 399 → **20 ms** | 464 → 336 ms | 0.043 → 0.044 | 0 → 0 |
| POS | 411 → **16 ms** | 456 → 312 ms | 0.080 → 0.007 | **1× 401 → 0** |
| Tables | 366 → **15 ms** | 396 → 36 ms | 0.147 → 0.045 | **2× 401 → 0** |
| Orders | 383 → **17 ms** | 408 → 44 ms | 0.020 → 0.005 | **2× 401 → 0** |
| Menu | 576 → **16 ms** | 608 → 36 ms | 0.093 → 0.005 | 0 → 0 |
| Inventory | 424 → **15 ms** | 456 → 36 ms | 0.005 → 0.005 | 0 → 0 |
| Reports | 533 → **15 ms** | 572 → 32 ms | 0.015 → 0.015 | 0 → 0 |
| Public home / pricing / login | 1–60 ms (unchanged) | 24–508 ms | 0–0.02 | 0 |

The layout-shift improvement on Tables and Menu is observed but not explained by a specific change; it most likely comes from data arriving earlier now that the server responds faster.

- **POS interaction** (search typing plus 5 add-to-cart taps): slowest event 40 ms before, 48 ms after (noise) unthrottled; **32 ms with the CPU slowed 4×**. INP-like value under 50 ms (the threshold for "good" is 200 ms).
- **Long tasks:** none at 1×. With the CPU slowed 4×: one 24 ms blocking task on the dashboard and one 62 ms on the cold guest QR page; none elsewhere.
- **Hydration warnings:** none observed on any profiled page, before or after.
- **Layout shift:** all pages are under the 0.1 "good" threshold after the change.

Raw output: `vitals-before.txt`, `vitals-after1.txt`, `vitals-after-cpu4.txt` (session scratchpad).

## 3. Android app
| Measurement | Value | Notes |
|---|---|---|
| Cold start to first frame (`am start -W`) | APK 1.2.1: 2.45 s; Phase 9 QA build: 2.28 s first launch, 1.30–1.43 s later launches | Emulator; different backends, so not a strict comparison |
| Every Android API call | No longer makes the server-side Clerk `users.getUser()` call (W1) | Removes one Clerk round trip per screen load and action |
| POS: 20 rapid add-to-cart taps plus 6 list scrolls | All 20 taps registered (cart 20 × ₹150); frame times p50 16 ms, p90 32 ms, p99 46 ms | **Software-rendered emulator GPU, so the jank percentage is not meaningful for a phone** |
| Memory after the POS session | about 119 MB PSS (native heap 29 MB, Dalvik 9 MB) | Emulator |
| Printing on the UI thread | Bluetooth writes run on a background thread (`Dispatchers.IO` + worker); receipts render on the server | The UI is not blocked during printing (code-verified) |

A before/after Android frame-time comparison was **not** possible. APK 1.2.1 only talks to Production, and measuring it would need a real Production account.

## 4. Visual consistency
- No layout shift over 0.1, no blank screens, no endless spinners and no 4xx/5xx errors on the profiled web pages after the change.
- The mobile screens used in the device tests (Login, Device Verification, Dashboard, POS, Orders, Settings, No-membership) all rendered, with working native navigation and no jumps to the website. Theme unchanged.
- Responsive and visual web checks: see the E2E responsive suite in `PHASE-9-REGRESSION-RESULTS.md`.

## 5. Recommendations (not done in Phase 9)
| Priority | Item | Expected effect |
|---|---|---|
| P3 | Load `ClerkProvider` only under `/app`, `/owner` and `/staff`, not on marketing pages | About −127 KB raw JS on public pages |
| P3 | Review the Sentry client bundle (replay/tracing) | Large share of the 416 KB shared chunk |
| P3 | De-duplicate `/api/subscription-plans` on pricing | One fewer request |
| P3 | Virtualise long mobile lists (orders, menu, inventory use `.map` inside ScrollView) | Matters only with hundreds of rows |

## 6. Deployment requirements
- W1 (server) needs a Production web deploy of this branch through the normal gates. No database, Clerk or env changes.
- A1 (mobile) needs a new APK build.
- Re-measure TTFB on Production after deploy, using the Vercel logs or the profile script pointed at Staging.
