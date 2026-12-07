# Phase 55 — Production Authentication Repair & Secure Account Linking Report

**Branch:** `auth/phase-40-oauth-signin`  
**Latest Code Commit:** `a7c0dba`  
**Production Targets:** `https://www.restronexpos.com`, `clerk.restronexpos.com`, Supabase `lyazkknncizzhqzamqmd`  
**Mobile QA Package:** `com.restronex.pos.qa`  

---

## 1. Exact Root Cause (End-to-End Request Trace)

Tracing `Clerk session -> mobile JWT -> Authorization header -> src/proxy.ts -> src/lib/auth.ts -> src/lib/server-auth.ts -> src/app/api/mobile/context/route.ts`:

1. **Client (`apps/mobile/src/context/AppSessionContext.tsx` & `apps/mobile/src/lib/api-client.ts`)**:
   - After Google OAuth (`restronex://sso-callback`), Clerk (`clerk.restronexpos.com`) issues a valid session JWT for `user_3LhpTvzQgXEdASZB7vIGsLLqmZt`.
   - `RestroNexApiClient.request` attaches `Authorization: Bearer <jwt>` (`hasAuth: true` confirmed in Redmi logcat).
2. **Next.js Proxy (`src/proxy.ts`)**:
   - Runs `clerkMiddleware` on `/(api|trpc)(.*)` and passes the `Authorization` header through to `/api/mobile/context` (`x-clerk-auth-*` error headers absent on valid tokens).
3. **Production Server Authentication (`main:src/lib/auth.ts` & `main:src/app/api/mobile/context/route.ts`)**:
   - `getSession()` validates the Bearer token (`clerkUserId = "user_3LhpTvzQgXEdASZB7vIGsLLqmZt"`), then queries `User` in `withRlsTransaction({ accessMode: "signup_flow" })`.
   - In production Supabase (`lyazkknncizzhqzamqmd`), `User` `cmvyojuek000008jun5sc8teg` (`ajaydpi2005@gmail.com`) has `clerkId = "user_3LSNkZ8a8IojC5ZI1Pt6wOY4zWJ"` (mismatch).
   - Deployed `main:src/lib/auth.ts` had a silent `catch {}` block (around line 460) and `main:src/app/api/mobile/context/route.ts` fell back to `session.authErrorCode || "AUTH_MISSING_HEADER"`. Any failure inside the Clerk auth/lookup path was swallowed and misreported as `401 AUTH_MISSING_HEADER`.
4. **Additional Security Defect Found & Fixed in `auth/phase-40-oauth-signin` (`src/lib/auth.ts`)**:
   - Previously, when `tx.user.findUnique({ where: { clerkId: clerkUserId } })` returned `null`, `getSession()` fell back to `tx.user.findUnique({ where: { email } })` **without verifying email status** and **returned `u` even when `u.clerkId` was already bound to a different Clerk user ID (`u.clerkId !== clerkUserId`)** — which would grant existing `OWNER`/staff memberships solely on email equality.

---

## 2. Clerk Identity Mismatch Investigation (Read-Only)

| Artifact / Source | Identifier | Status / Findings |
|---|---|---|
| Production DB `User` | `id: cmvyojuek000008jun5sc8teg`, `email: ajaydpi2005@gmail.com`, `clerkId: user_3LSNkZ8a8IojC5ZI1Pt6wOY4zWJ` | Active `OWNER` membership `cmwg4d7fa000108jyr61gn9fp` in `"AJAY's Organization"` (`cmwg4d7d4000008jyvbext4pu`) |
| Production Clerk (`clerk.restronexpos.com`) | `user_3LSNkZ8a8IojC5ZI1Pt6wOY4zWJ` | **`HTTP 404 resource_not_found`** — does not exist in production Clerk |
| Production Clerk (`clerk.restronexpos.com`) | `user_3LhpTvzQgXEdASZB7vIGsLLqmZt` | **Active, sole Clerk user** for `ajaydpi2005@gmail.com`; verified email & verified `oauth_google` external account |
| Production Clerk Org (`org_3LhpVuoVyYtgcNP1aL6uEnmCJmw`) | `Tenant.clerkOrgId` for `"AJAY's Organization"` | `user_3LhpTvzQgXEdASZB7vIGsLLqmZt` is **already the sole `org:admin`** in production Clerk |

**Conclusion:** This is an **orphaned/stale `clerkId` from a prior Clerk environment/account migration**, not two competing live users. Because `user_3LSNkZ8a8IojC5ZI1Pt6wOY4zWJ` returns `404 resource_not_found` in `clerk.restronexpos.com`, signing in with the old Clerk ID is impossible; linking `user_3LhpTvzQgXEdASZB7vIGsLLqmZt` to `cmvyojuek000008jun5sc8teg` requires explicit human operator approval.

---

## 3. Secure Account-Linking Procedure (Recommendation — Not Executed)

Never auto-link by email equality in runtime login. Once explicitly approved by the owner/operator, perform a single audited transaction in production Supabase (`lyazkknncizzhqzamqmd`):
1. Verify precondition inside a transaction:
   - `User` `cmvyojuek000008jun5sc8teg` currently has `clerkId = 'user_3LSNkZ8a8IojC5ZI1Pt6wOY4zWJ'` and `email = 'ajaydpi2005@gmail.com'`.
   - No `User` row already holds `clerkId = 'user_3LhpTvzQgXEdASZB7vIGsLLqmZt'` (`User_clerkId_key` uniqueness).
   - Confirm in Clerk API that `user_3LhpTvzQgXEdASZB7vIGsLLqmZt` has verified email `ajaydpi2005@gmail.com` and `org:admin` on `org_3LhpVuoVyYtgcNP1aL6uEnmCJmw` (verified in Step 1).
2. Update `User.clerkId` for `cmvyojuek000008jun5sc8teg` -> `'user_3LhpTvzQgXEdASZB7vIGsLLqmZt'` without altering `Membership` (`cmwg4d7fa000108jyr61gn9fp`), `Tenant`, or `Outlet` records.
3. Insert an `AuditLog` entry (`action: 'USER_CLERK_IDENTITY_LINKED'`, `entity: 'User'`, `entityId: 'cmvyojuek000008jun5sc8teg'`, recording old/new `clerkId` and operator approval reference).

---

## 4. Code Changes & Commits (`auth/phase-40-oauth-signin`)

- `a7c0dba` — `fix(auth): fail closed on Clerk ID mismatch and require verified email for legacy linkage`
  - [src/lib/auth.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase40-oauth-wt/src/lib/auth.ts): Added `AUTH_IDENTITY_MISMATCH` to `AuthDiagnosticCode`; refused email-only linkage when `emailMatch.clerkId !== clerkUserId` or when Clerk email is unverified; prevented `AUTH_MISSING_HEADER` masking.
  - [apps/mobile/src/context/AppSessionContext.tsx](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase40-oauth-wt/apps/mobile/src/context/AppSessionContext.tsx): Excluded `AUTH_IDENTITY_MISMATCH` from `"Session Expired"` screen so it renders the actionable error state + diagnostic code.
  - [scripts/test-mobile-auth-bearer-rls.ts](file:///Users/ajayg/.gemini/antigravity/brain/3a612275-7d2c-41b5-bc06-8ad9d7df59b2/scratch/phase40-oauth-wt/scripts/test-mobile-auth-bearer-rls.ts): Added PASS 11 verifying email-only mismatch fails closed with `401 AUTH_IDENTITY_MISMATCH`.
- Earlier Phase 54/55 commits on branch: `52b5597`, `c9baa5b`, `6758f28`.

---

## 5. Test Evidence (Run After Final Code Edit `a7c0dba`)

| Suite / Check | Result | Scope / Notes |
|---|---|---|
| `npx tsx scripts/test-postgres-rls.ts` | **PASS** | PostgreSQL 17 (`restronex_app` `NOBYPASSRLS`), `77/77` tables RLS enabled & forced, `308` policies, `13` scenarios, `0` errors |
| `npx tsx scripts/test-mobile-auth-bearer-rls.ts` | **PASS (11/11)** | Unauthenticated `401`, Owner/Staff Bearer JWT `200`, Invalid/Expired/Wrong-Instance JWT `401`, Cross-tenant `x-tenant-id` spoofing blocked, Web cookie auth `200`, Logout fail-closed, First-time OAuth `200` (0 memberships), Identity mismatch `401 AUTH_IDENTITY_MISMATCH` |
| `./node_modules/.bin/tsc --noEmit` | **PASS** | 0 TypeScript errors |
| `./node_modules/.bin/eslint apps/mobile --quiet` | **PASS** | 0 ESLint errors |

---

## 6. Production Deployment Requirements & Remaining Human Approvals

1. **Human Approval 1 (Production DB Identity Linking)**: Approve executing the audited `User.clerkId` update (`cmvyojuek000008jun5sc8teg`: `user_3LSNkZ8a8IojC5ZI1Pt6wOY4zWJ` -> `user_3LhpTvzQgXEdASZB7vIGsLLqmZt`) in production Supabase `lyazkknncizzhqzamqmd`.
2. **Human Approval 2 (Production Deployment)**: Approve merging `auth/phase-40-oauth-signin` into `main` and deploying to `https://www.restronexpos.com` so production runs the `AUTH_IDENTITY_MISMATCH` / `AUTH_CLERK_USER_LOOKUP_FAILED` fixes instead of silent `AUTH_MISSING_HEADER`.
3. **Post-Approval Verification**: Re-run `com.restronex.pos.qa` on Redmi Note 10S (`6XZXNZVKC68PYDEU`) to verify `200` on `GET /api/mobile/context`, `"AJAY's Organization"` + `"EB OFFICE "` outlet loading, logout, and re-login.
