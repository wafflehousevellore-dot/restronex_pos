# P0 hotfix-only deployment plan and GO/NO-GO (NOT DEPLOYED)

**Exact source:** `ab7f8b73c11f4f21d133682ba9f8313aa603333a` on branch `hotfix/p0-takeover`
(worktree `hotfix-p0-takeover`), cut from Production source `c01971d`. Full diff: `hotfix-p0-takeover-ab7f8b7.diff`.
Production today: `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb`. Rollback target of that deploy: `dpl_GxJdmX5bTMijxJ54mjqwPq2gnyYk`.

## Commits (4) and files (13): nothing else is included
| Commit | Purpose |
|---|---|
| `5489169` | Legacy sign-up disabled (410); password sign-in refused for Clerk-linked rows; linking clears the password hash |
| `7358a0f` | A legacy session acts for a Clerk-linked account only if issued at or after the build; never grants platform admin |
| `a07670b` | One shared linking rule for the Clerk webhook and staff callback (verified email only; never touch a row bound to another Clerk user) |
| `ab7f8b7` | Test only: align `test-phase56-security` with the disabled sign-up (stronger assertions) |

| File | +/- | Security-sensitive change |
|---|---|---|
| `src/app/api/auth/sign-up/route.ts` | 17/113 | Whole handler replaced by 410 (HTML form posts redirect to `/owner/signup`). No lookup, hash, user or cookie code remains |
| `src/app/api/auth/sign-in/route.ts` | 12/1 | If the row has a real Clerk id, password sign-in returns the same generic 401 as a wrong password |
| `src/lib/auth.ts` | 12/2 | (a) email-link in `getSession` sets `passwordHash: null` (it already required a verified email and refused rows bound to a different Clerk id); (b) legacy-JWT fallback now calls `isLegacySessionAllowedFor` |
| `src/lib/security/legacy-credentials.ts` | 64/0 | New: `decideClerkLink` and `isLegacySessionAllowedFor` (+ build-epoch reader) |
| `src/lib/security/jwt.ts` | 2/0 | Payload type gains optional `iat` |
| `next.config.ts` | 4/0 | Bakes `RESTRONEX_BUILD_EPOCH` (build time) into the build |
| `src/app/api/webhooks/clerk/route.ts` | 19/12 | user.created/updated uses `decideClerkLink`: refuse = no write; link only for a verified email |
| `src/app/staff/auth-callback/route.ts` | 33/24 | Same rule; look up by Clerk id first; legacy fallback guarded and never platform-admin |
| `src/app/app/layout.tsx` | 5/2 | Iframe legacy fallback guarded; `isPlatformAdmin:false` |
| `tests/e2e/auth/legacy-auth-takeover.spec.ts`, `scripts/test-frd-legacy-session-guard.ts`, `scripts/test-identity-tenant-outlet-rls-integration.ts`, `scripts/test-phase56-security.ts` | tests | Regression tests only |

No `package.json`, lockfile, `prisma`, `supabase`, payments, orders, subscriptions, inventory, UI or pricing file is touched.
New imports resolve only to `legacy-credentials.ts`, which this hotfix adds, so no missing dependency.

## Evidence on this exact SHA
| Check | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| `npm run lint` | 0 errors, 450 warnings |
| `next build` | passes |
| DB/RLS + script regression (43 suites present in this tree) | all exit 0 after the test alignment (identity 21/21, legacy-session guard 14/14, phase56 security 27/27) |
| Live on the hotfix build | sign-up `POST` -> **410** `LEGACY_SIGNUP_DISABLED`; Clerk webhook with no or bad signature -> **401** |
| Full browser suite (master-frd test files, port 3011, retries 0, no DNS workaround, iPhone hotspot with manual public DNS) | **42 passed, 5 failed, 2 skipped, exit 1.** All 5 failures are tests of fixes deliberately NOT in this hotfix (below). Auth, takeover (`A2`), payments, staff and POS tests pass |

The 5 failures, each confirmed from the error text:
1. `onboarding.spec` wizard staff role: expected `MANAGER`, got `OUTLET_MANAGER` (FRD-ONB-01, existing P1 bug in Production, not this hotfix).
2. 3. `pricing-plans.spec` x2 (FRD-WEB-02 double fetch, not in hotfix).
4. 5. `tables-qr.spec` x2: tenant/outlet ids still in the public QR JSON (FRD-API-01, not in hotfix).
So the hotfix preserves current Production behaviour exactly where it does not touch it. Those 5 pass on the full branch (47/0/2).

## Security questions answered
- **Link on unverified email?** No. `decideClerkLink` returns `refuse EMAIL_NOT_VERIFIED`; `getSession` also refuses (`AUTH_IDENTITY_MISMATCH`, check existed before and is kept). Tests: identity scenario 18 and guard checks.
- **Can a webhook clear or bypass a password hash without authorization?** The webhook verifies the Svix signature first (unsigned and bad-signature requests return 401, shown live). A signed event can clear the hash only when the row is unbound AND Clerk reports the email verified, i.e. the genuine owner claiming it. A row bound to a different Clerk user is never touched. Anyone who could forge that event already controls Clerk.
- **Legitimate users:** Clerk users (owners, staff, Android app via Bearer) are unaffected. The one Production legacy password user without Clerk can still sign in with a password. No password-reset route exists under `src/app/api`, so none is changed; reset for Clerk accounts is Clerk's.

## Sessions and cookies
No secret rotates, no cookie is deleted. At the first request after deploy, a legacy `restronex_session` cookie issued **before the Production build** is refused only when its account is linked to Clerk. Those users are sent to sign in with Clerk once. Not affected: Clerk sessions, the Android app, non-Clerk legacy users. The number of affected cookie holders cannot be counted (stateless tokens) without a Production query that was not run.

## Deployment (not yet approved)
1. Owner approves SHA `ab7f8b73c11f4f21d133682ba9f8313aa603333a`.
2. Fresh clean worktree pinned to the SHA (not the test worktree, which has a `node_modules` symlink and `.next`):
```bash
git -C "/Users/ajayg/Documents/RESTRO NEX /master-frd" worktree add --detach "/Users/ajayg/Documents/RESTRO NEX /deploy-p0-ab7f8b7" ab7f8b73c11f4f21d133682ba9f8313aa603333a
git -C "/Users/ajayg/Documents/RESTRO NEX /deploy-p0-ab7f8b7" rev-parse HEAD   # must print ab7f8b73...
git -C "/Users/ajayg/Documents/RESTRO NEX /deploy-p0-ab7f8b7" status --short   # must print nothing
```
3. Deploy that directory through the normal Vercel flow; record the new `dpl_` id.
4. Smoke (set `PROD=https://<production domain>`):
```bash
curl -s -o /dev/null -w "%{http_code}\n" $PROD/api/health                                    # 200
curl -s -w " [%{http_code}]\n" -X POST $PROD/api/auth/sign-up -H 'content-type: application/json' -d '{"email":"smoke@example.invalid","password":"x","name":"x"}'   # 410 LEGACY_SIGNUP_DISABLED
curl -s -o /dev/null -w "%{http_code}\n" -X POST $PROD/api/webhooks/clerk -H 'content-type: application/json' -d '{}'   # 401
for p in / /owner/signup /staff/login /pricing; do curl -s -o /dev/null -w "$p %{http_code}\n" $PROD$p; done   # all 200
```
Then: owner signs in with Clerk (web and phone); Vercel runtime errors for the new deployment stay clean for 15 minutes; counts-only Production query: users with both `clerkId` and `passwordHash` = 0.
5. Stop and report if the sign-up check is not 410, the owner cannot sign in, or a new exception appears in `getSession`, `/staff/auth-callback` or the webhook.

## Rollback
Promote `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb` (instant, no data change). That re-opens the takeover hole, so prefer a forward fix; if rollback is unavoidable, immediately redeploy a change of only `src/app/api/auth/sign-up/route.ts` (410). No data or schema was changed, so nothing else needs undoing. Users who were asked to re-sign-in simply sign in again.

## No database or Production change
No migration, schema, env var, secret or Production setting is part of this hotfix. The two database proposals stay unapplied.

## Verdict: GO for SHA `ab7f8b7`, pending your explicit approval
Residual risks: it leaves FRD-API-01 (ids in public QR JSON), FRD-ONB-01 (wizard staff role), staff-sales subscription gate and the other branch fixes undeployed; router-Wi-Fi compatibility of the browser run is unproven (hotspot); one-time re-login for pre-deploy legacy-cookie users.
