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

---------------------------------------------------------------------------------------------------

# Failure-by-failure review of the hotfix browser run (added before approval)

Hotfix run: 42 passed, 5 failed, 2 skipped, **process exit code 1** (`hotfix-p0-takeover-browser-run.log`; full error blocks in
`hotfix-review-ab7f8b7-failure-details.txt`). Playwright prints one stack frame, the test file line; there is no application frame in any of the five.

Baseline method: the same five tests, same test files, same machine, same DNS (system resolver `1.1.1.1`, no host-rules override), retries 0,
against a production build of **Production's exact source `c01971d`** (clean detached worktree `baseline-c01971d`, port 3012).
Result: **the same 5 tests fail on Production's source** (`hotfix-review-baseline-c01971d-five-failures.log`, exit 1). None fails only on the hotfix.

| # | Test | Assertion and error | Classification | Why it is unrelated to the P0 fix |
|---|---|---|---|---|
| 1 | `onboarding.spec.ts:15` self-serve registration -> ... -> dashboard | `onboarding.spec.ts:126` expected role `MANAGER`, received `OUTLET_MANAGER` for a wizard-added staff member | **Known baseline application defect** (FRD-ONB-01, P1, fixed only on the full branch) | Fails identically on `c01971d`. The wizard writes the staff role in `onboarding/step`; the hotfix touches no onboarding file. The hotfix diff has no role or membership code |
| 2 | `pricing-plans.spec.ts:33` saved plan restored without a second fetch | `:38` `fetches.n` expected 1, received 2 | **Known baseline application defect** (FRD-WEB-02) | Fails identically on `c01971d`. Marketing pricing component; no auth code involved |
| 3 | `pricing-plans.spec.ts:55` remount fetches once per mount | `:73` `fetches.n` expected 2; hotfix received 4, baseline received 3 | **Known baseline application defect** (FRD-WEB-02). The exact surplus count varies run to run (timing of the duplicate fetch), always above the correct value; the fixed branch gives exactly 2 | Fails on `c01971d` too; same component |
| 4 | `tables-qr.spec.ts:108` guest QR order ... | `:128` public QR JSON must not contain the tenant id; it contains `"tenantId":"ten_..."` | **Known baseline application defect** (FRD-API-01 P3, public QR payload) | Fails identically on `c01971d`. The hotfix does not touch `api/qr/[token]` |
| 5 | `tables-qr.spec.ts:279` guest QR add-ons ... | `:331` `findInternalScopeKeys(menu)` expected `[]`, received 12 paths (`$.table.tenantId`, `$.categories[0].tenantId`, ...) | **Known baseline application defect** (FRD-API-01, nested ids) | Same as 4 |

None is a test-fixture defect or an environment problem: each reproduces on Production's own code with the same environment, and the error text names
the exact unfixed behaviour. No test was edited. Remaining caveat: the hotspot network means a failure could in principle also be environmental, but the baseline reproduces all five, and
the hotfix run's other 42 tests exercised the same network without issue.

## P0 tests run independently on the exact hotfix SHA (`ab7f8b73...`, port 3011, retries 0)
| Run | Result |
|---|---|
| `tests/e2e/auth` (6 tests) + `tests/e2e/staff` (2) + `legacy-auth-takeover` (1) | **9 passed, 0 failed, exit code 0** (`hotfix-review-ab7f8b7-auth-staff.log`) |
| `legacy-auth-takeover.spec.ts` on **Production source `c01971d`** | **FAILS**: line 66, the attacker's user id equals the victim's (`attackerUserId !== victimUserId` is false). This is the account takeover reproduced on today's Production code; it passes on the hotfix |
| DB/identity (21/21), legacy-session guard (14/14), phase56 security (27/27) | pass (earlier section) |

(An earlier attempt of these comparison runs was discarded: a path bug in my runner meant the servers never started, so every test failed on connection. It was fixed and rerun; those logs are not used.)

## Final browser results
- Full suite on the hotfix: 42 passed, 5 failed (all five baseline failures above), 2 skipped (opt-in perf profiles), 0 retries, process exit code **1**.
- The earlier full-branch run (47 passed, 0 failed, 2 skipped, exit 0) shows these five pass when the other fixes are present.
- **All P0 security tests pass on the hotfix**; the takeover test fails on Production's source and passes on the hotfix.

## Known limitations
- Hotfix leaves undeployed: FRD-API-01 (ids in public QR JSON), FRD-ONB-01 (wizard staff role), FRD-WEB-02, the staff-sales subscription gate, print escaping, Rotate QR, roles limit, and all Phase 9 changes.
- A deploy gate based on "exit code 0" cannot be met by this hotfix (5 known baseline failures); the meaningful gate is "no failure that Production's own source does not already have" plus the P0 tests, which holds.
- Browser evidence is from an iPhone hotspot with manually configured public DNS, not router Wi-Fi.
- The count of users holding a pre-deploy legacy cookie cannot be determined (stateless tokens) without a Production query that was not run.

## Session impact (unchanged)
No secret rotates and no cookie is deleted. A legacy `restronex_session` cookie issued before the deploy build is refused only if its account is linked to Clerk; those users sign in with Clerk once. Clerk sessions, the Android app (Clerk Bearer) and non-Clerk legacy password users are unaffected.

---------------------------------------------------------------------------------------------------

# Deployment record (21 Dec 2026, owner-approved SHA `ab7f8b73c11f4f21d133682ba9f8313aa603333a`)

- Deployed from the clean detached worktree `deploy-p0-ab7f8b7` (HEAD = the approved SHA, 0 uncommitted files) with `vercel deploy --environment production` (project link only; no env var, secret, database or payment setting touched).
- First attempt failed with a transient `fetch failed` before any deployment was created (verified: no new deployment listed); one retry succeeded.
- **New deployment: `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo`** (`restronex-dcid8456j-wafflehousevellore-4547.vercel.app`), created 21 Dec 2026 10:14 IST, status Ready, target production. Aliases `www.restronexpos.com`, `restronexpos.com`, `restronex.vercel.app` now resolve to it.
- **Previous Production (rollback target): `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb`** (`restronex-m6znq8ojp-...`), still Ready.
- Pre-deploy baseline (read-only GET): health and `/`, `/owner/signup`, `/staff/login`, `/pricing` all 200.

## Post-deployment smoke results (10:18 IST, `https://www.restronexpos.com`)
| Check | Result |
|---|---|
| `GET /api/health` | 200, `{"status":"ok","database":{"status":"healthy"}}` |
| `/`, `/owner/signup`, `/staff/login`, `/pricing`, `/sign-in` | all 200 |
| `POST /api/auth/sign-up` (throwaway `.invalid` email) | **410** `LEGACY_SIGNUP_DISABLED`, no Set-Cookie, no account created |
| `POST /api/auth/sign-in` (unknown account) | 401 generic `Invalid credentials`, no session cookie |
| `POST /api/webhooks/clerk` without signature | **401** |
| Vercel runtime errors since deploy | one group: that 401 from the unsigned-webhook probe above; nothing else |
| Production data (counts only, read-only): users with a Clerk id and a password hash | **0** (12 users, 1 with a password: the legacy non-Clerk user) |

Not performed by me (need a real person's credentials, which I do not enter): Clerk owner sign-in on web and phone, password reset by an
existing Clerk user, confirmation that an existing signed-in Clerk session survives. The sign-in page itself loads (200). These are on the owner acceptance checklist and should be done now.
No rollback was needed.
