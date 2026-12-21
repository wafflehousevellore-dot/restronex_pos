# Mobile UX & POS performance phase — report

Branch `perf/mobile-ux-pos-speed`, based on `audit/master-frd` (495a741): it carries the audited fixes and the Phase 9 mobile code; Production (dpl_EfncKRPB…, hotfix ab7f8b7 on c01971d) does not. Nothing pushed, merged or deployed.

## Which login / POS screens a phone user sees
- **Native app** (`apps/mobile`, Expo, package com.restronex.mobile): `app/(auth)/login.tsx` — the screen redesigned here. Bottom tabs: Dashboard, POS, Orders, Inventory, More.
- **Web at phone width** (`/app/*` with `MobileBottomNav` Home/POS/Orders/Stock/More): sign-in is Clerk's hosted component at `/sign-in` (unchanged; the public website was not redesigned). The tab labelled "Home/POS" in the brief matches the web nav; both were measured/fixed.

## Root cause of the 3–4 s Home/POS switch (web `/app/*`)
Every tab tap is a `force-dynamic` server render. Measured with a Postgres latency proxy (30 ms each way = 60 ms RTT): **31–32 sequential database round trips per page** (separate RLS transactions for user, tenant, entitlements, tenant row, then data — each `BEGIN + set_config + COMMIT` — and one connection, so nothing overlaps). Cost ≈ round trips × RTT: 330 ms with a local DB, ~2.0 s at 60 ms, 3–4 s at ≥100 ms. Production functions run in **iad1 (US East)** (Vercel deployment metadata); the DB region could not be verified without reading secrets — if it is not US East, every round trip pays that distance. **Owner action: confirm Supabase region and pin Vercel function region next to it; that is the single biggest lever.**
Native app: the shared session context was rebuilt on every sync tick (re-rendering the 650-line POS screen), a 10 s poll invalidated the menu, and the menu was only fetched after the first POS tap (POS tab mounted lazily).

## Changes (files)
Web: `src/app/app/pos/page.tsx` (tenant + entitlements + POS data in ONE RLS transaction), `src/lib/auth.ts` (resolveTenantId no longer re-reads the tenant row it just loaded; same ACTIVE-tenant + ACTIVE-membership checks), `src/components/app/MobileBottomNav.tsx` (tapped tab highlights on touch, `aria-current`), `src/components/app/RouteLoadingSkeleton.tsx` (light skeleton matching the app theme), `src/components/app/dashboard/DashboardClient.tsx` (320 px horizontal overflow fix found by the new test).
Native: `app/(app)/_layout.tsx` (POS tab mounted ahead of first tap, blurred tabs frozen, hide tab bar with keyboard), `app/(app)/pos.tsx` (shared menu query, memoized product cards, skeleton/error/empty states, add-on-aware cart keys), `src/context/AppSessionContext.tsx` (memoized value, sync telemetry split into `useSyncStatus`, menu prefetch after session, 10 s poll excludes menu), `src/lib/menu-query.ts` (new: user+restaurant-scoped stale-while-revalidate prefetch — cached copy is always replaced by the server's answer, never shown across users), `app/(auth)/login.tsx`, `src/lib/login-validation.ts`, `src/lib/clerk-auth-flow.ts`.
Tests: `tests/e2e/perf/pos-nav.perf.spec.ts`, `tests/e2e/responsive/small-phone.spec.ts`, `scripts/test-mobile-ux-perf.ts`.
Not touched: Clerk config/auth architecture, schema, RLS policies, payment logic.

## Tried and rejected (measured)
- `prefetch={true}` on bottom-nav links: a tap during the in-flight prefetch fires a second identical render; both queue on the single DB connection → POS got **slower (~4 s)**.
- Next `staleTimes.dynamic=30`: Home revisits were instant, but it caused an extra prefetch storm (~23 requests/tap with `static` also set), hung once on the skeleton, and conflicts with "never show stale business data". Removed.
- Prisma `relationLoadStrategy: "join"`: needs a schema preview feature; not used.

## Web before / after (390×844, 60 ms DB RTT, production build, staging DB, 5 warm rounds)
| | before | after |
|---|---|---|
| Tap → skeleton (feedback) | ~30 ms | ~30 ms |
| Home→POS content (cold first tap and warm) | ~2.0–2.1 s, 31–32 DB packets | **~1.63 s, 25 packets** (−20%) |
| POS→Home content | ~2.0 s, 31 packets | ~1.95 s, 30 packets (unchanged) |
| Full load Home / POS | ~2.7 s / ~3.0 s | ~2.7 s / ~2.1–2.3 s |
| 0 ms DB RTT (local) | POS ≈ 330 ms | not re-measured |
**The <1 s warm target is NOT met on web under 60 ms RTT**: the remaining time is 25–30 sequential round trips; going lower needs the region fix above or merging the auth chain (user lookup → tenant resolve), which means touching authentication code and was out of scope. "Cold" and "warm" are the same on web because every tap is a server render (no client cache — see rejected).

## Native app timings
**Not measured on a device or emulator.** No production credentials were used, and a local APK build against staging was not attempted. The native changes are verified by type-check, an Android Metro/Hermes bundle export (7.6 MB, OK) and logic tests only. Expected effect (analysis, not measurement): first POS tap no longer waits for the menu fetch or POS mount; syncs no longer re-render POS. **A physical-phone pass is still required.**

## Login before / after (native)
Before: card-based form, no show/hide, no forgot password, "New Restaurant? Register" text link. After: full-screen app layout, logo, "Welcome back" + supporting text, email (next → password, go), password with show/hide, Forgot password (Clerk `reset_password_email_code` → code → new password; needs email-code reset enabled on the Clerk instance), prominent Sign In, outlined **Create Account → existing `/(auth)/register`**, staff-invite link, inline field validation, offline detection, auth/network/rate-limit messages, keyboard-aware scroll view, safe-area padding, ≥48–54 px targets, accessibility labels/roles. A signed-in session still shows "Continue to workspace" (no forced re-login). **Google sign-in omitted**: `clerk-oauth.ts` exists but is not wired to the login screen and no Google configuration is present in the app. Visual check on a device/emulator was not done.

## Tests run (all on the final tree except where noted)
- Root `tsc --noEmit`: 0 errors. `apps/mobile tsc`: 0 errors. ESLint: 0 errors (448 pre-existing warnings). `npm run build`: OK.
- Browser (chromium, staging build): auth 7/7, dashboard 2/2, POS 5/5 (final run for dashboard+POS after last change; auth ran before the dashboard CSS fix). Mobile project: responsive 2/2 + new 320 px test 1/1.
- Scripts: `test-mobile-ux-perf` 8/8, `test-phase9-mobile-session-isolation` 14, `test-mobile-theme-sync` 8, `test-frd-pg-serialized-queries` 2, `test-frd-legacy-session-guard` 14, `test-frd-assignable-roles` 4.
- DB/RLS (self-hosted disposable PG 17, `LC_ALL=en_US.UTF-8` required): identity/tenant/outlet 21/21, payments-checkout-QR 20/20, final-app 9/9, menu-inventory, floor-KDS, postgres-rls, orders — all passed; `test-authorization` passed.
- Not run: the full 50-suite DB batch, login/registration browser tests beyond auth.spec, any on-device test.

## Function region (staged, NOT deployed or measured)
Verified read-only on 21 Dec 2026: Production functions execute in Vercel `iad1` (response header `x-vercel-id` ends `::iad1::`, build output lists `[iad1]`), and the Supabase database `lyazkknncizzhqzamqmd` is in `eu-west-1` (Ireland). Each sequential database round trip therefore crosses the Atlantic (~75-90 ms); a Home/POS render makes ~25-32 of them, which accounts for the 3-4 s.
`vercel.json` now sets `"regions": ["dub1"]` (Dublin, the Vercel region next to eu-west-1) so function-to-database trips become a few milliseconds.
- Takes effect only when deployed to Vercel; it changes where every function runs, so treat it as a Production configuration change needing owner approval.
- Not measured: no deploy was made. Measure on a Preview deployment first (same Home -> POS tap, cold and warm), then Production.
- Rollback: remove the `regions` key and redeploy (or promote the previous deployment).
- Side effects to check after deploy: user-to-function latency from India is expected to improve (Dublin is closer than US East), Clerk/Razorpay webhooks are region-independent, and the daily cron is unaffected.
