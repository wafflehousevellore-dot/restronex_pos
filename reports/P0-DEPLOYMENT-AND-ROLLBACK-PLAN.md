# P0 account-takeover fix: exact deployment and rollback plan

**Status: PREPARED. NOT DEPLOYED. Requires explicit owner approval.**
Branch `audit/master-frd`, code to ship = HEAD of that branch at approval time (currently `f034727`, plus the commit that adds this
document, which changes no application code). Current Production: `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb` (source `c01971d`),
project `restronex` (`prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk`).

## 1. What is being fixed

| Hole in current Production | Fix | Commit | Proof |
|---|---|---|---|
| Legacy `POST /api/auth/sign-up` let anyone register a password row for an email they do not own (then the real owner's Clerk login linked to that row, and the squatter's password kept working) | Returns 410 / redirect to `/owner/signup` | `0581083` | identity harness scenario (sign-up refused) |
| Legacy `POST /api/auth/sign-in` accepted the squatter password for a Clerk-linked account | Refuses password sign-in for Clerk-linked accounts | `0581083` | identity harness |
| Clerk linking kept the old `passwordHash` | Linking clears `passwordHash` | `0581083` | identity harness |
| A squatter's already-issued legacy session (7 days) kept acting for the owner after linking | Legacy session for a Clerk-linked row is honoured only if issued at or after the build time (`RESTRONEX_BUILD_EPOCH`); never grants platform-admin | `7767c4d` | scenario 19 (real `getSession`): old token refused, fresh token accepted, squatter timeline, admin row, missing `iat` |
| Clerk webhook and staff callback linked on an **unverified** email and overwrote a row bound to a **different** Clerk user | One rule `decideClerkLink`: lookup by Clerk id first; never touch a row bound to another Clerk user; bind an unbound row only for a verified email | `f034727` | scenario 18 (real webhook events) and `scripts/test-frd-legacy-session-guard.ts` (14 checks) |

Confirmed answers to the owner's questions: (a) the vulnerable sign-up path is disabled (410); (b) an old password cannot
authenticate a verified/Clerk-linked account; (c) account linking cannot replace a legitimate owner's credentials.
Production read-only facts: 1 legacy password user without Clerk, 0 Clerk-linked users holding a password hash, so there is no
evidence the takeover was ever used.

## 2. Preconditions (all must be true before asking for the go-ahead)

1. Owner approval in chat for this exact SHA.
2. Fresh gates on the exact SHA: `tsc`, ESLint, `next build`, full DB/RLS suite incl. identity (21 scenarios) and
   `test-frd-legacy-session-guard`, unit scripts. (Pending, see the report.)
3. Browser suite on the exact SHA on router Wi-Fi (47/0/2 was on `f8095d9`; source has since changed in auth files only).
4. Deploy from a **clean worktree** of that SHA (no uncommitted files from other sessions).
5. **No database migration is part of this deploy.** Both DB proposals stay unapplied.
6. No Production secret changes (see 6).

## 3. Deploy steps (owner-approved, in order)

1. Record the current Production deployment id (`dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb`) and that rollback target
   `dpl_GxJdmX5bTMijxJ54mjqwPq2gnyYk` still exists (`list_deployments`).
2. Pre-deploy baseline (read-only): `GET /api/health`, `POST /api/auth/sign-up` currently reproduces the hole (expected 2xx/4xx other than 410), landing and `/owner/signup` load.
3. Build and deploy the SHA to Production through the normal Vercel flow (the build sets `RESTRONEX_BUILD_EPOCH`).
4. Wait for the deployment to be READY and aliased; capture the new `dpl_` id.

## 4. Smoke checks right after deploy (read-only except where noted)

| # | Check | Expected |
|---|---|---|
| 1 | `POST /api/auth/sign-up` with a throwaway body | **410** (or redirect to `/owner/signup`); no row created |
| 2 | `POST /api/auth/sign-in` for a Clerk-linked email with any password | refused (401/403), never a session cookie |
| 3 | `/api/health`, `/`, `/owner/signup`, `/staff/login`, `/pricing` | 200 |
| 4 | Owner signs in with Clerk (owner, phone or web) | works, lands on dashboard |
| 5 | `GET /api/qr/<known token>` | 200, no `tenantId`/`outletId` in JSON (FRD-API-01) |
| 6 | Vercel runtime errors for the new deployment, first 15 minutes | no new error class (`get_runtime_errors`) |
| 7 | Production data check (counts only): users with `clerkId` and `passwordHash` both set | 0 |

## 5. Expected side effects (tell the owner before deploying)

- A Clerk-linked user whose only session is a **legacy cookie issued before the deploy** is signed out once and must sign in again
  with Clerk. Clerk sessions are unaffected. Check this on the physical Android phone (acceptance checklist).
- FRD-SUB-01 (already in the branch): staff `POST /api/orders` and `/api/inventory/bulk-sales` now require an entitled
  subscription. The tenant whose grace ends **26 Dec 2026** will lose staff API sales on that date unless it renews.
  (Guest QR ordering is not affected by this deploy; that needs the separate DB proposal.)
- Other branch changes ship together: public QR JSON no longer carries internal scope ids, Cloudflare `POST` returns 501,
  pricing page single fetch, Rotate QR button, print-window escaping, Super Admin role limit, serialized client queries.

## 6. Optional hardening NOT done and NOT needed for this fix

Rotating `JWT_SECRET` would also invalidate every legacy session at once. It is a Production secret change, so it needs
separate explicit owner approval and would sign out all legacy-cookie users. The build-time epoch already gives the same
protection for Clerk-linked accounts, so rotation is optional.

## 7. Rollback

| Situation | Action |
|---|---|
| New deploy fails to build or is unhealthy | Do nothing to the alias: the previous deployment keeps serving. |
| New deploy is READY but a smoke check fails | Promote `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb` (Vercel rollback, instant, no data change). |
| Rollback needed | Be aware this **re-opens the takeover hole**. Prefer a forward fix; if a rollback is unavoidable, immediately make a hotfix of only `src/app/api/auth/sign-up/route.ts` (410) and redeploy. |
| Users locked out | They only need to sign in again with Clerk; no data was changed. |

No database change is made by this deploy, so no data rollback is needed. Database rollbacks for the separate proposals are in
`reports/db-proposals/PROPOSALS.md`.

## 8. Stop conditions

Stop and report (do not continue) if: smoke 1 does not return 410; smoke 4 fails for the owner; runtime errors show a new
exception in `getSession`, `/staff/auth-callback` or the Clerk webhook; or any Production row count looks wrong.
