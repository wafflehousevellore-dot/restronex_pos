# Phase 54 — Production Google OAuth Verification Report

**Branch:** `auth/phase-40-oauth-signin`  
**Latest Commit:** `52b5597`  
**Device:** Redmi Note 10S (`6XZXNZVKC68PYDEU`)  
**QA Package:** `com.restronex.pos.qa` (`RestroNex POS QA`, `versionName=1.0.0`)  
**Production Targets:** `https://www.restronexpos.com`, `clerk.restronexpos.com`, Supabase `lyazkknncizzhqzamqmd`  
**Test Account:** `ajaydpi2005@gmail.com`  

---

## Executive Summary

Real Google OAuth sign-in on `com.restronex.pos.qa` succeeded end-to-end on the client: Clerk production (`clerk.restronexpos.com`) accepted `restronex://sso-callback`, created an active Clerk session for `user_3LhpTvzQgXEdASZB7vIGsLLqmZt`, persisted it across cold launches, and sent `Authorization: Bearer <jwt>` (`hasAuth: true`) to `https://www.restronexpos.com/api/mobile/context`.

However, **production API context loading (`GET https://www.restronexpos.com/api/mobile/context`) FAILED with `HTTP 401 AUTH_MISSING_HEADER`**. Direct `curl` reproduction with a freshly minted production Clerk session JWT for `user_3LhpTvzQgXEdASZB7vIGsLLqmZt` confirmed the defect is **server-side on production (`main` deployment)**, caused by two compounding issues:
1. **Stale `User.clerkId` in production Supabase (`lyazkknncizzhqzamqmd`)**: `User` record `cmvyojuek000008jun5sc8teg` (`ajaydpi2005@gmail.com`, `OWNER` of tenant `cmwg4d7d4000008jyvbext4pu`) stores `clerkId = "user_3LSNkZ8a8IojC5ZI1Pt6wOY4zWJ"`, whereas production Clerk (`clerk.restronexpos.com`) has `id = "user_3LhpTvzQgXEdASZB7vIGsLLqmZt"`.
2. **Silent `catch {}` in deployed `main:src/lib/auth.ts`**: When `getSession()` on `main` encounters a DB/RLS/provisioning error inside the authenticated `if (clerkUserId)` block, the empty `catch {}` block swallows the error and falls through to cookie fallback (`!token`), returning `authErrorCode: "AUTH_MISSING_HEADER"` instead of `AUTH_CLERK_USER_LOOKUP_FAILED`.

Because Phase 54 prohibits production DB mutations and production deployments, production membership/outlet loading, logout-after-dashboard, and session recovery on production remain **BLOCKED** pending resolution of the production `User.clerkId` mismatch and deployment of the `auth/phase-40-oauth-signin` backend fixes.

---

## Verification Matrix

| # | Check / Requirement | Status | Evidence |
|---|---|---|---|
| 1 | Production Clerk redirect URL (`restronex://sso-callback`) | **PASS** | `GET https://api.clerk.com/v1/redirect_urls` -> `HTTP 200`, `['restronex://sso-callback']` |
| 2 | Production Clerk instance & Google OAuth user (`ajaydpi2005@gmail.com`) | **PASS** | `GET https://api.clerk.com/v1/instance` -> `environment_type: production`; user `user_3LhpTvzQgXEdASZB7vIGsLLqmZt` verified |
| 3 | Rebuild & verify standalone QA APK (`com.restronex.pos.qa`) | **PASS** | `./gradlew assembleRelease --no-daemon` -> `BUILD SUCCESSFUL`; `aapt2` verified `com.restronex.pos.qa`; bundle contains `https://www.restronexpos.com` and `pk_live_Y2xlcmsucmVzdHJvbmV4cG9zLmNvbSQ` |
| 4 | Preserve original `com.restronex.pos` & `com.restronex.pos.staging` on Redmi | **PASS** | `adb shell pm list packages com.restronex.pos` lists all 3 packages side by side |
| 5 | Install & launch `com.restronex.pos.qa` on Redmi Note 10S | **PASS** | `adb install -r ...` -> `Success`; baseline login screen captured (`p54_qa_login.png`) |
| 6 | Real Google OAuth flow & Clerk session creation | **PASS** | User signed in via official Google UI; `restronex://sso-callback` returned to `com.restronex.pos.qa`; Clerk `GET /v1/sessions` confirmed active session (`last_active_at: 1796583907432`) |
| 7 | Client `Authorization: Bearer` transmission on `/api/mobile/context` | **PASS** | Logcat (`12-07 00:46:28.479`) confirmed `[RestroNex] api_error { path: '/api/mobile/context', method: 'GET', status: 401, code: 'AUTH_MISSING_HEADER', hasAuth: true }` |
| 8 | Production API authentication (`GET https://www.restronexpos.com/api/mobile/context`) | **FAIL** | Production returned `HTTP/2 401 {"error":"Unauthorized","code":"AUTH_MISSING_HEADER"}` both from Redmi (`hasAuth: true`) and direct `curl` with real minted Clerk session JWT |
| 9 | Production OWNER membership, organization & outlet loading | **BLOCKED** | Blocked by production `401` on `/api/mobile/context` (DB read-only check confirmed existing `OWNER` membership `cmwg4d7fa000108jyr61gn9fp` in tenant `cmwg4d7d4000008jyvbext4pu`) |
| 10 | Cold launch session persistence | **PASS (Client)** / **BLOCKED (API)** | Cold launch (`am force-stop` + `am start`) retained signed-in Clerk session and attempted `/api/mobile/context`, blocked on same server `401` (`p54_cold_launch_test.png`, `p54_updated_settled.png`) |
| 11 | Logout & post-logout re-login | **NOT TESTED** | Blocked behind authenticated dashboard transition (`Session Expired` screen shown instead of workspace) |
| 12 | PostgreSQL RLS isolation suite (`scripts/test-postgres-rls.ts`) | **PASS** | `77/77` tables RLS enabled & forced, `308` policies verified, `13` scenarios passed, `0` errors |
| 13 | Mobile Bearer Auth & RLS suite (`scripts/test-mobile-auth-bearer-rls.ts`) | **PASS** | `10/10` scenarios passed |
| 14 | TypeScript (`tsc --noEmit`), Mobile ESLint (`eslint apps/mobile --quiet`), `expo-doctor` | **PASS** | `tsc`: 0 errors; `eslint`: 0 errors; `expo-doctor`: `20/20 checks passed` |
| 15 | `scripts/test-mobile-inventory-platform.ts` | **NOT TESTED** | Requires staging `DATABASE_URL` env (falls back to SQLite adapter error without Postgres env) |

---

## Code Changes Committed on `auth/phase-40-oauth-signin`

1. `c9baa5b` — `fix(test): pass placeholder DATABASE_URL to prisma migrate diff in RLS test scripts`
   - Updated `scripts/test-postgres-rls.ts` and `scripts/test-mobile-auth-bearer-rls.ts` to pass `env: { ...process.env, DATABASE_URL: adminUrl }` to `prisma migrate diff` so both suites run cleanly in isolated worktrees.
2. `52b5597` — `fix(mobile): sync auth provider refs and log safe auth diagnostics on api_error`
   - Updated `apps/mobile/src/context/AppSessionContext.tsx` to update `isSignedInRef`, `getTokenRef`, and `sessionRef` inside `useEffect` before calling `api.setAuthProvider`.
   - Updated `apps/mobile/src/lib/api-client.ts` to include `code` and `hasAuth` (boolean only, no tokens) in `logger.warn("api_error", ...)`.

---

## Sanitized Evidence Log Highlights

- **Redmi Logcat (after fix, `p54_updated_settled.png`)**:
  ```
  12-07 00:46:20.390 I/ReactNativeJS(12416): Running "main"
  12-07 00:46:28.479 W/ReactNativeJS(12416): '[RestroNex] api_error', { path: '/api/mobile/context',
    method: 'GET',
    status: 401,
    code: 'AUTH_MISSING_HEADER',
    hasAuth: true,
    msg: 'Unauthorized' }
  ```
- **Direct `curl` against `https://www.restronexpos.com/api/mobile/context` with real minted Clerk session JWT**:
  ```
  Token minted: YES
  HTTP/2 401
  x-matched-path: /api/mobile/context
  {"error":"Unauthorized","code":"AUTH_MISSING_HEADER"}
  ```
- **Production Supabase Read-Only Query (`lyazkknncizzhqzamqmd`)**:
  - `User`: `id = cmvyojuek000008jun5sc8teg`, `email = ajaydpi2005@gmail.com`, `clerkId = user_3LSNkZ8a8IojC5ZI1Pt6wOY4zWJ` (mismatch vs Clerk `user_3LhpTvzQgXEdASZB7vIGsLLqmZt`), `role = OWNER`
  - `Membership`: `id = cmwg4d7fa000108jyr61gn9fp`, `tenantId = cmwg4d7d4000008jyvbext4pu`, `role = OWNER`, `status = ACTIVE`

---

## Next Action Required (Outside Phase 54 Read-Only Scope)

1. Reconcile `User.clerkId` for `cmvyojuek000008jun5sc8teg` (`ajaydpi2005@gmail.com`) in production Supabase (`lyazkknncizzhqzamqmd`) to `user_3LhpTvzQgXEdASZB7vIGsLLqmZt` (or handle verified-email Clerk ID migration safely in `src/lib/auth.ts`).
2. Merge/deploy the `auth/phase-40-oauth-signin` backend diagnostics (`AUTH_CLERK_USER_LOOKUP_FAILED` instead of silent `catch {}`) to `main` / production, then re-run `com.restronex.pos.qa` on Redmi Note 10S.
