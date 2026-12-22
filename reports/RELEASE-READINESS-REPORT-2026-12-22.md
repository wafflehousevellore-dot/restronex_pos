# Release readiness report: 22 Dec 2026

**Software: CONDITIONAL GO. Deploying today: BLOCKED.** The candidate passes every functional check run here. The hotfix does too, except browser tests for older faults it does not fix (section 5). The speed target is met only when the database is nearby. Deployment waits on an upload path, a signed-in Staging check and owner approval.

Nothing was deployed, pushed, merged, migrated or published. Verified by reading Vercel on 22 Dec: Production still serves `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo` from `iad1`. **Of the 19 security fixes, 3 are fully live, 3 partly and 13 not at all** (section 1).

| | Branch and commit | Contents |
|---|---|---|
| Security hotfix (deploy first) | `hotfix/security-followup`, `4467cf8d2b6d31930d2d6c074d901599d9bdce71` | Live code + three security commits and one test commit; 15 source files |
| Release candidate | `release/next-candidate`, `437bfd8dc35a8cd7a02e5f495a9895a726c2f9de` | Everything, including the hotfix's fixes, the Dublin region and the subscription rule. Later commits change reports only. |
| Live now | `ab7f8b7` | |

> **Release 2 is now `b88a262`: `61dfd15`, which the owner chose, plus staff, GST and dashboard fixes. It is on Staging; Production still needs its own approval.** The results in this report are for the older candidate, `437bfd8`. For the version to release, see [the final report](FINAL-HANDOVER-REPORT-2026-12-22.md). Section 8 below already uses the new commit.

## Release gates

| # | Gate | Hotfix | Candidate |
|---|---|---|---|
| 1 | Type check | PASS | PASS (web and mobile) |
| 2 | ESLint, 0 errors | PASS (450 warnings) | PASS (448 warnings) |
| 3 | Production build | PASS | PASS |
| 4 | Database, RLS, security and unit suites | 45 of 46 PASS, 1 BLOCKED (repeated 22 Dec, 21:55) | 54 of 55 PASS, 1 BLOCKED. An earlier version counted the blocked WhatsApp suite as passed |
| 5 | Row-level security enabled and forced on every table (test database) | PASS, 77 of 77 | PASS, 77 of 77 |
| 6 | Browser regression, desktop and mobile Chrome, no retries | FAIL: 44 of 51 passed, 7 failed, 0 timeouts. None traced to the hotfix (section 5) | PASS after a test correction: 51 of 51 in the full run; 23 of 24 in the latest partial run, and the failing test passes 5 of 5 since (section 5) |
| 7 | All 19 security fixes present, and each one proven by a test | PASS | PASS |
| 8 | Mobile script suites, Android JavaScript bundle | n/a | PASS, 7 of 7; bundle builds |
| 9 | Printing, simulated printer | n/a | PASS, 18 of 18; Tamil 8 of 8 |
| 10 | Home to POS under 1 s at today's database distance (local simulation) | FAIL, 3.37 s | FAIL, 2.36 s |
| 11 | Speed confirmed in Production | BLOCKED | BLOCKED |
| 12 | Physical EC58B and Android phone | BLOCKED | BLOCKED |
| 13 | Upload path to Vercel or GitHub | BLOCKED | BLOCKED |
| 14 | Signed-in check on Staging | BLOCKED by 13 | BLOCKED by 13 |
| 15 | Fresh Production database backup | BLOCKED (owner) | BLOCKED (owner) |
| 16 | Owner approval to deploy | BLOCKED (owner) | BLOCKED (owner) |

Gates 6 and 10 do not stop the hotfix. All seven of the hotfix's failing browser tests also fail on today's live code, and the hotfix makes no speed claim.

## 1. Security

### Correction: "21" was a file count
There was never a list of 21 security fixes. An earlier version of this report said 21 **files** had been compared. Counted from the code, there are **19 separate fixes**, listed below. The hotfix had 18 of them. Number 19 was missing and has been added.

### The 19 fixes
All 19 are in both branches. "Live" means already in Production (`ab7f8b7`).

| # | Severity | Fix | Live? |
|---|---|---|---|
| 1 | Critical | Password sign-up, which never checked the email address, is closed | Yes |
| 2 | Critical | A password cannot sign in to an account linked to Clerk | Yes |
| 3 | High | Linking an account to Clerk deletes any stored password | Partly: not when accepting an invitation |
| 4 | High | A password session ends when the account is linked to Clerk | **No** (live rule is flawed) |
| 5 | High | A password session is never renewed | **No** |
| 6 | High | An account linked to one Clerk user cannot be taken by another with the same email | Partly: not when accepting an invitation |
| 7 | High | Only the verified primary email can link an account | Partly: live code can check one address and use another |
| 8 | Low | An unverified email address is not reserved by a new account | **No** |
| 9 | High | Clerk updates cannot replace a stored email with an unverified one | **No** |
| 10 | High | A password session never has platform-admin rights | Yes |
| 11 | High | An invitation token is sent only to the verified owner of the address | **No** |
| 12 | High | Claiming an invitation without its token needs a verified email | **No** |
| 13 | High | Nobody can grant permissions they do not have | **No** |
| 14 | High | Nobody can assign staff to outlets they cannot use, or create a manager for every outlet without that access | **No** |
| 15 | High | A manager cannot change their own outlets | **No** |
| 16 | Medium | Clerk events cannot overwrite a role given in the app (except granting or removing Owner) | **No** |
| 17 | Low | Another website cannot sign a visitor in to an account it chooses | **No** |
| 18 | Low | A refused Clerk ID is not used together with someone else's session | **No** |
| 19 | High | Names typed by staff cannot run as script in the owner's print window | **No** |

**Number 19** was in the candidate (`fd5c2f3`) but not in the hotfix. Table cards, kitchen tickets, bills and purchase orders were printed from raw text, so a manager could save a script as a table area, waiter, item or supplier name. It would run with the owner's access when the owner printed. Only the escaping was ported (`fbbef1c`); the Rotate QR button from the same commit was left out.

### How each fix was verified
Each fix was undone, one at a time, in a throwaway copy, and the security suites were run against it. If nothing fails, the fix is not really tested.

- First pass on the hotfix: 31 variants, **10 not noticed by any test**. The fixes were in place, but unproven.
- Tests were added for those ten (`4467cf8` on the hotfix, `a4ad807` on the candidate). No existing check was relaxed.
- Now **31 of 31 are caught on both branches**, and an unmodified control copy passes on both.
- Fixes 1, 2, 18, 19 and parts of 3 and 10 are confirmed by checking the source text, which is weaker than testing behaviour. The browser takeover test also covers 1 and 2.

### `auth.ts` review
| Version | What it does | Safe? |
|---|---|---|
| Original, `c01971d` | Links by verified email but keeps any stored password. Accepts any password session for any account. | No. Someone could register an owner's email first, then sign in as the owner later. |
| Live, `ab7f8b7` | Deletes the password on linking. Accepts a password session if it was issued after the release was built. | No. Someone can sign in just before the owner links, and that newer session keeps working. |
| Hotfix | A session made by a Clerk sign-in records that Clerk user. It works only while the account is linked to the same user. A password session is refused for any linked account. | **Yes** |
| Candidate | Same rule and same shared code as the hotfix, plus speed changes. | **Yes** |

The rule itself is in `legacy-credentials.ts`, which is identical on both branches. **The hotfix's `auth.ts` was not missing anything.** The candidate's extra lines do three things:

- **Skip a call to Clerk for users already linked.** The user is found by the Clerk ID from the verified session, which was already the first lookup. New users, accounts being linked and platform admins still make the full call.
- **Reuse the restaurant row** already read in the same transaction. The active-restaurant and active-membership checks are unchanged.
- **Use the stored email** when creating a restaurant if Clerk's profile was not loaded.

One trade-off, from reading the code: if a user is deleted or banned in Clerk, the candidate may accept their current session token until it expires (Clerk's default is about 60 seconds). The hotfix asks Clerk each time.

### Hotfix diff review
The complete diff against the live code was read: 15 source files and 6 test scripts. It has no schema, dependency, configuration or region change. One line is not strictly a security fix: accepting an invitation now works when Clerk had already created the membership (needed by fixes 6 and 16).

### In the candidate but not in the hotfix
| Change | Why it is not in the hotfix |
|---|---|
| Public QR menu no longer includes internal restaurant, outlet and table IDs | Low severity. The IDs alone give no access, because the server checks every request. |
| Android app separates data between users on a shared phone | Needs a new APK, not a server release |
| Sales need an active subscription on every client | Business rule; stops sales for expired restaurants |
| Staff added in onboarding, and roles set by Super Admin, always have permissions | Working fault, not a hole |
| Dublin region | Deployed separately so it can be judged and reverted alone |
| Speed changes to POS, dashboard and sign-in | Not security |
| Rotate QR button, printing changes, retry without duplicate sales, pricing and small-phone fixes | Not security |
| Database queries queued per connection; honest "not available" reply for Cloudflare settings | Not security |

### Known and not fixed
- A copied password session stays valid for up to 7 days after sign-out. There is no server-side revocation list, and adding one needs a schema change.
- `user.deleted` from Clerk is not handled. A role change made in Clerk can still promote or demote an owner in the app.
- `StaffInvitation.rawToken` is stored in plain text, for the Copy link button.
- No Content-Security-Policy header.
- In Production, two coupon tables (`PlatformCoupon`, `PlatformCouponRedemption`) still carry Supabase's default permissions for its public roles. Row rules give those roles no access to any row, so this is low risk. Removing the permissions needs a Production database change, which is not approved.
- The review did not cover live configuration, native code, or most order, payment, inventory and platform admin routes.

### What people will notice
- Staff whose account is linked to Clerk but who still use an old password cookie must sign in again.
- Candidate only: a restaurant whose subscription and 7-day grace period have ended can no longer create orders or bulk sales from any client. See section 9 for 26 Dec 2026.

## 2. Architecture
- Next.js 16 on Vercel; Clerk sign-in, with an older password session kept for accounts not linked to Clerk; Supabase Postgres 17; Expo Android app that calls the same APIs.
- Tenant isolation is enforced in the database. Every request opens a transaction, sets the user and tenant for that transaction only, and row-level security applies to a role that cannot bypass it.
- Production's database is in Ireland (`eu-west-1`) and its functions run in the US (`iad1`). Each query crosses the Atlantic, and queries in a transaction run one after another. That is the main cause of slow screens.
- The candidate sets the function region to Dublin (`dub1`). That change is alone in commit `0218b43`, so it can be left out or reverted by itself.

## 3. Performance

### Measured, on this Mac
Production builds, same local database and an identical test restaurant for each build, phone-sized browser, 20 warm rounds each way, both builds measured side by side. Times run from tap to content ready. The hotfix build stands in for today's live code: its security changes do not touch how these pages load.

| Simulated database distance | Screen change | Live code: median / p95 / max | Candidate: median / p95 / max | Median change |
|---|---|---|---|---|
| 80 ms round trip | Home to POS | 3.37 / 3.38 / 3.38 s | **2.36 / 2.37 / 2.37 s** | -30% |
| 80 ms round trip | POS to Home | 3.37 / 3.38 / 3.38 s | **1.86 / 1.87 / 1.87 s** | -45% |
| 4 ms (same region) | Home to POS | 0.85 / 2.36 / 6.89 s | **0.85 / 0.86 / 0.86 s** | none |
| 4 ms (same region) | POS to Home | 0.85 / 2.87 / 5.38 s | **0.85 / 0.86 / 0.86 s** | none |

Database round trips per tap: Home to POS 32 to 25; POS to Home 31 to 21. No failed rounds in these runs.

The live code's slow outliers at 4 ms are probably its extra call to Clerk's servers on every page, which the candidate skips for most users. That call crossed this Mac's hotspot, so Production's outliers may be smaller. I did not trace them individually.

Three attempts were discarded before they completed: one when the laptop lid was closed, and two when a page or a lookup involving Clerk timed out during setup.

### Measured, on Staging (earlier, `0218b43`, 20 cycles, 0 failures)
Home to POS median 5.10 s with functions far from the database, 0.32 s beside it. Staging's database is in Mumbai.

### Estimated, not measured
- With functions in Dublin beside the Irish database, both screen changes might take under 1 second. This is **not a promise**: it rests on a simulation and on Staging, whose database is in Mumbai. The target counts as met only after a measurement in Dublin with a comparable database.
- Moving the region is the larger gain. Without it, the candidate alone does **not** reach 1 second.
- No claim is made about 5,000 concurrent users. No load test of that size was run.

## 4. Mobile app and printing

| Area | Change | Evidence |
|---|---|---|
| Orders, bulk sales, stock | Trying again after a timeout could create a second order, sale or stock movement. A retry now repeats its key, so the server records it once. The web bulk-sale form had the same fault. | Key helper tested; the server's duplicate check is covered by existing suites. No end-to-end timeout test. |
| Bluetooth | Connecting starts while the server prepares the receipt, and after checkout, instead of afterwards. | Simulated printer, 18/18 |
| Print queue | Two receipts at once could close each other's connection. They now take turns. | Simulated printer |
| After printing | A confirmed print shows at once instead of waiting for the server. | Simulated printer |
| Tamil receipts | Unchanged from Phase 9: only Tamil lines are drawn as images. | 8/8 |
| POS | Touch targets at least 44 pt; Print shows progress. | Type check and bundle only, not viewed on a device |
| Login | Reviewed, no change needed: redesigned earlier with validation, offline, loading and reset states. | Read only |

Limits: if the app is closed between a timeout and the retry, the retry key is lost. **Nothing was tested on a real phone or a real EC58B printer.** These changes need a new APK; none was built or published.

## 5. Notes on the checks

- Two existing tests asserted the faulty session rule (any session newer than the build is trusted). They now assert the stricter rule.
- `test-mobile-workflows` failed before this work because it never signed a user in. The test is corrected and a signed-out check added.
- The browser run on the hotfix used the candidate's newer test files: the hotfix's own copies wait for the network to go quiet, which Clerk's polling prevents.
- Not run: 29 older scripts in `scripts/` that were never part of a release gate, some of which call live services; Firefox, Safari and tablet profiles; the opt-in load and web-vitals profiles.

### Browser test results
No retries were allowed. A run counts only if every expected test ran and reported a result. This matters: one attempt today exited with code 0 without running a single test, because of a mistake in my command. It was thrown away and run again.

| Run | Expected | Ran | Passed | Failed | Timed out | Skipped |
|---|---|---|---|---|---|---|
| Hotfix, full set | 51 | 51 | 44 | **7** | 0 | 0 |
| Candidate, sign-in, staff, onboarding, pricing, tables, small phone | 24 | 24 | 23 | **1** | 0 | 0 |
| Candidate, full set (earlier, same application code) | 51 | 51 | 51 | 0 | 0 | 0 |

**The hotfix's seven failures.** The same seven tests fail on a build of the live commit `ab7f8b7`, and the candidate fixes the faults behind them.

| Failed test | Count | Older fault, still in the live code |
|---|---|---|
| Onboarding wizard | 1 | Staff added in the wizard get a role with no permissions. In this run it stopped earlier, at checkout; see below |
| Pricing plans | 2 | Plans are fetched twice |
| Small phone, desktop and mobile Chrome | 2 | The current tab is not marked for screen readers |
| Table QR ordering | 2 | The public QR menu includes internal IDs |

Each test stops at its first failed check, so its later steps were not tested on the hotfix.

**The candidate's one failure** was a fault in the pricing test. It also counted the plan request made by the next page, `/get-started`. The test now counts only requests from `/pricing`. It passes 5 of 5 on the candidate, and still fails 2 of 2 on the hotfix, where the double fetch is real.

**Unexplained: a signed-in owner got stuck before checkout, once.** In the hotfix's full run, submitting the restaurant details opened `/sign-up`. Clerk should have forwarded the owner to checkout, but the page stayed with no form for the 12 seconds the test waits. The code for this step is the same in the live version, the hotfix and the candidate. It did not happen again in 24 repeats (8 on each build). The cause is not known, and it could affect a real sale, so check this step on Staging.

**Timeouts in earlier runs.** Tests on the hotfix reached their 60-second limit three times before today's run: Copy link twice, and the QR add-on test once. There were none in this run, or in 16 traced repeats. The hotspot is a likely cause, but that is **not proven**. Check both by hand on Staging.

### Staging TLS error
**Cause: request data is being damaged on the network path between this Mac and the server. It is not a Staging fault, and nothing was changed.**

| Test (no credentials) | Result |
|---|---|
| Certificate and host name, 5 hosts including Production and Clerk | valid, 80 of 80 handshakes in that run |
| Very small request, fits in one packet | 12 of 12 succeed |
| Request with 4 KB of filler cookies, Node and OpenSSL, TLS 1.2 and 1.3 | 16 of 60 succeed |
| Same Node code against a local server on this Mac | 24 of 24 succeed |
| The live site's host, same test | also affected |

The servers answer "bad record mac" or "illegal parameter", which means the bytes changed on the way. Failures come and go, and get more likely as requests grow. A signed-in browser sends several KB of cookies, so it is hit more often than a signed-out one. The same fault explains the failed uploads. The Mac's configured VPN was disconnected, no proxy was set and no network filter was active. The tests cannot say whether the phone or the carrier is responsible. Turning off certificate checks would not help, and would be unsafe.

## 6. Modules
Automated evidence on the candidate, against a local database and Clerk's development instance.

| Module | Status | Notes |
|---|---|---|
| Sign-in, sessions, protected routes | PASS | |
| Password reset email, Google sign-in | NOT TESTED | Needs an owner-operated account |
| Restaurants and outlets, onboarding | PASS | |
| Subscription and expiry rule | PASS | |
| Dashboard | PASS | |
| POS and billing, split payment | PASS | |
| Splitting one table's bill | NOT IMPLEMENTED | |
| Menu, variants, add-ons | PASS | Image upload: NOT TESTED |
| Tables, QR ordering, Rotate QR | PASS | Downloading a QR image: NOT IMPLEMENTED |
| Kitchen display | PASS | Live updates during a network drop: NOT TESTED |
| Inventory in and out, bulk sales | PASS | |
| Staff and permissions | PASS | |
| Payment checks, refunds, webhooks | PASS | Test and mock mode only |
| Razorpay checkout with a test card | NOT TESTED | |
| Invoices, receipts, Tamil | PASS | Software only |
| EC58B printing | BLOCKED | Needs the printer |
| Android app on a phone | BLOCKED | Needs the phone |
| iPhone app | NOT IMPLEMENTED | The website was tested in emulation only |
| Reports, audit log | PASS | |
| Super Admin | PASS | Roles and finance suites; Cloudflare policy editing: NOT IMPLEMENTED |
| WhatsApp invoices | BLOCKED | No Meta credentials |
| RLS and tenant isolation | PASS | |

## 7. Database
No schema change is needed. Both proposals in `reports/db-proposals/` stay unapplied and need owner approval. Production is on the Supabase Free plan, which has no automated backups.

## 8. Deployment and rollback

**Nothing here has been run.** Each step marked "Approval" needs its own yes from the owner.

### Targets
| | Staging | Production |
|---|---|---|
| Vercel project | `restronex-staging` | `restronex` |
| Project ID | `prj_EvMOjikA0v9NFDWInsJE24kFAxac` | `prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk` |
| Team ID | `team_hcCHY6xFMdLfQ912jxd5Pd6z` | same |
| Address | `restronex-staging.vercel.app` | `www.restronexpos.com` |
| Database (Supabase) | `qzfqkhceqzebbzigsxbw`, Mumbai | `lyazkknncizzhqzamqmd`, Ireland |
| Serving now | `dpl_5L2F51nLBfk4CMStH8iVbUHMLJv9` is the newest | `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo` |

| Release | Branch | Commit | Function region |
|---|---|---|---|
| 1. Hotfix | `hotfix/security-followup` | `4467cf8d2b6d31930d2d6c074d901599d9bdce71` | `iad1` (unchanged) |
| 2. Candidate with fixes | `fix/handover-billing-and-access` | `b88a2629eda690224fd3ff6e1fb09c65a973189f` | `dub1`, from `vercel.json` |

Both use the existing build command (`prisma generate && next build --webpack`) and the existing environment variables. Neither has a migration.

### Before any deployment
1. **A working upload path.** Uploads failed earlier on 22 Dec. By 22:01 the connection had recovered in a small check: 80 of 80 requests succeeded, 40 of them carrying 4 KB, against 16 of 60 before. A full upload (21.8 MB) has not been tried since. Try once, with approval. If it fails, stop.
2. **Backup (owner).** Follow `BACKUP-AND-RESTORE-RUNBOOK.md` section 3. The data file must end with `PostgreSQL database dump complete`. Keep the checksums with it. The files contain customer data: keep them encrypted and out of this repository.
3. **Prove the backup restores.** Follow section 4 of the runbook on a local copy, never on Production. It counts as verified only when:
   - every restore command finishes without an error;
   - the counts of restaurants, users, memberships, orders and payments match Production, taken at the same time;
   - row-level security is enabled and forced on every table that has it in Production;
   - the date, checksums and counts are written down.

   A backup that has not been restored does not pass this gate. Take a fresh one before each of the two releases.

### Prepare a folder for each release
Use a new folder, never an existing one: almost all of them are linked to Production. For the hotfix:
```bash
git -C "/Users/ajayg/Documents/RESTRO NEX /release-candidate-next" worktree add --detach "/Users/ajayg/Documents/RESTRO NEX /deploy-hotfix-4467cf8" 4467cf8d2b6d31930d2d6c074d901599d9bdce71
```
For the candidate:
```bash
git -C "/Users/ajayg/Documents/RESTRO NEX /release-candidate-next" worktree add --detach "/Users/ajayg/Documents/RESTRO NEX /deploy-candidate-b88a262" b88a2629eda690224fd3ff6e1fb09c65a973189f
```
The hotfix folder already exists: it was prepared on 22 Dec and linked to Staging. Skip the first command for it, and the link command in step 1.

Run the remaining commands from inside that folder. Before every deployment, check all three:
```bash
git rev-parse HEAD
```
```bash
git status --short
```
```bash
cat .vercel/project.json
```
The first must print the commit above, the second nothing, and the third the project you intend.

### Release 1: hotfix
**Step 1, Staging (Approval).** Link the folder, check the project ID, then deploy:
```bash
mkdir -p .vercel && cp "/Users/ajayg/Documents/RESTRO NEX /staging-infra-setup/.vercel/project.json" .vercel/project.json
```
```bash
vercel deploy --environment production
```
Here "production" means the Staging project's own live slot. An ordinary Preview cannot be used, because it blocks signed-in pages. This does not touch the live site.

Check on Staging: owner sign-in; a new owner going from restaurant details to checkout (do not pay); a linked staff member; POS and one order; a QR order with add-ons; a staff invitation, including Copy link; a manager cannot widen their own access; a table area named `<b>x</b>` prints as plain text.

**Step 2, Production build without going live (Approval).** Link to the Production project, check the ID again, then:
```bash
cp "/Users/ajayg/Documents/RESTRO NEX /deploy-p0-ab7f8b7/.vercel/project.json" .vercel/project.json
```
```bash
vercel deploy --environment production --skip-domain
```
This builds the release but leaves `www.restronexpos.com` on the current version. Record the new `dpl_` ID, and check that it is Ready and in `iad1`.

**Step 3, go live (Approval).**
```bash
vercel promote <new dpl_ ID>
```

**Step 4, verify.** Only after all of these pass may the fixes be called deployed:
- `www.restronexpos.com` serves the new ID.
- `/api/health` returns 200, `/api/orders` signed out returns 401, a POST to `/api/auth/sign-up` returns 410, and an unsigned POST to `/api/webhooks/clerk` returns 401.
- The owner can sign in on the web and in the Android app.
- No new kind of runtime error appears for 15 minutes.

### Release 2: candidate
Start only after the hotfix has run without problems, and with a fresh, verified backup. Repeat steps 1 to 4 from the candidate folder, with these differences:
- The region must be `dub1`.
- Measure Home to POS and record it. Do not claim the one-second target before that.
- Settle the 26 December restaurant first (section 9).
- On Staging, `dub1` is far from its Mumbai database, so Staging will be **slow**. That says nothing about Production speed.

### Rollback
Going back needs no database change, because neither release changes the schema.

| If this fails | Go back to | Effect |
|---|---|---|
| Hotfix on Staging | `dpl_ELQxWY31pCJGYtPbRd4oDoNmDVpW` | None on Production |
| Hotfix, step 2 | Nothing to do: it was never live | None |
| Hotfix, live | `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo` | Site works; the holes marked "No" or "Partly" reopen |
| Candidate, live | The hotfix's `dpl_` ID | All 19 fixes stay |
| Dublin region only | Revert `0218b43` on the candidate and redeploy | Other changes stay |

```bash
vercel rollback <dpl_ ID to go back to>
```
If Vercel refuses, use `vercel promote` with the same ID. Then repeat step 4 for the older version. After a rollback, new deployments may not go live by themselves until one is promoted, so use `vercel promote` for the next release.

**Never go back to** `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb` or anything older: that reopens the original account takeover.

Roll back if owners cannot sign in, orders cannot be created, one restaurant can see another's data, or new server errors repeat. Restoring the database is only for lost or damaged data, and is always the owner's decision.

## 9. Owner actions

**By 26 December:** one Production restaurant's subscription grace period ends that day. The web POS and dashboard show the subscribe page after that **on today's live version already**. Today the Android app and direct API calls keep working after expiry; the candidate closes that gap, so sales stop everywhere. Contact the restaurant, or renew it, before the 26th. The date comes from the earlier read-only check and was not re-read today.

### Approvals needed
| # | Approval | When |
|---|---|---|
| A | Order: hotfix first, then candidate | **Approved by the owner, 22 Dec 2026.** Order only; B to G are still open. **Later that day the owner chose `61dfd15`, the candidate with the billing, POS and report fixes, as release 2** instead of `437bfd8` |
| B | Pushing the branches to GitHub, if that becomes the upload path | Before step 1 |
| C | Hotfix to Staging | Uploads work |
| D | Hotfix Production build, not live | Staging checked, backup restored successfully |
| E | Hotfix goes live | Build is Ready |
| F | Candidate: the same three approvals again | Hotfix is stable |
| G | New Android APK | After the phone and printer test |

### Other actions
1. Decide how to handle the 26 December restaurant.
2. Take the backup and complete the restore test in section 8.
3. Test on a real Android phone and EC58B printer (`PHYSICAL-DEVICE-ACCEPTANCE-CHECKLIST.md`). The printer changes also need a new APK, which needs your approval.
4. Confirm owner sign-in, password reset and sign-out on the live site.
5. Decide on the two database proposals.
6. Decide on the one Production member whose old "outlet manager" role has no permissions.
7. The Staging share links for deployments B and C expire on 23 Dec 2026; remove them sooner if you prefer.

## 10. Files changed against live code

### Hotfix (21)
- `scripts/test-clerk-identity-linking-rls.ts`
- `scripts/test-frd-legacy-session-guard.ts`
- `scripts/test-frd-print-window-escaping.ts`
- `scripts/test-identity-tenant-outlet-rls-integration.ts`
- `scripts/test-phase56-security.ts`
- `scripts/test-staff-customer-rls-integration.ts`
- `src/app/api/staff/invitations/accept/route.ts`
- `src/app/api/staff/invitations/route.ts`
- `src/app/api/staff/route.ts`
- `src/app/api/webhooks/clerk/route.ts`
- `src/app/staff/auth-callback/route.ts`
- `src/components/app/inventory/PurchaseOrderManager.tsx`
- `src/components/app/tables/TableQrModal.tsx`
- `src/components/app/tables/TablesClient.tsx`
- `src/lib/auth.ts`
- `src/lib/html-escape.ts`
- `src/lib/security/clerk-email.ts`
- `src/lib/security/csrf.ts`
- `src/lib/security/jwt.ts`
- `src/lib/security/legacy-credentials.ts`
- `src/lib/staff-grants.ts`

### Candidate (99, excluding reports)
- `apps/mobile/app.config.ts`
- `apps/mobile/app.json`
- `apps/mobile/app/(app)/_layout.tsx`
- `apps/mobile/app/(app)/inventory.tsx`
- `apps/mobile/app/(app)/pos.tsx`
- `apps/mobile/app/(app)/wholesale.tsx`
- `apps/mobile/app/(auth)/login.tsx`
- `apps/mobile/modules/restronex-bt-printer/android/src/main/java/expo/modules/restronexbtprinter/RestronexBtPrinterModule.kt`
- `apps/mobile/modules/restronex-bt-printer/index.ts`
- `apps/mobile/scripts/test-mobile-workflows.ts`
- `apps/mobile/scripts/test-print-orchestrator.ts`
- `apps/mobile/scripts/test-retry-key.ts`
- `apps/mobile/src/components/BluetoothPrinterPanel.tsx`
- `apps/mobile/src/context/AppSessionContext.tsx`
- `apps/mobile/src/lib/bluetooth-printer.ts`
- `apps/mobile/src/lib/clerk-auth-flow.ts`
- `apps/mobile/src/lib/login-validation.ts`
- `apps/mobile/src/lib/menu-query.ts`
- `apps/mobile/src/lib/offline-queue.ts`
- `apps/mobile/src/lib/print-orchestrator.ts`
- `apps/mobile/src/lib/retry-key.ts`
- `apps/mobile/src/lib/session-scope.ts`
- `playwright.config.ts`
- `scripts/bench-phase9-receipt.ts`
- `scripts/test-authorization.ts`
- `scripts/test-clerk-identity-linking-rls.ts`
- `scripts/test-dashboard-counters-rls.ts`
- `scripts/test-frd-assignable-roles.ts`
- `scripts/test-frd-db-proposals.ts`
- `scripts/test-frd-legacy-session-guard.ts`
- `scripts/test-frd-pg-serialized-queries.ts`
- `scripts/test-frd-platform-cloudflare-stub.ts`
- `scripts/test-frd-print-window-escaping.ts`
- `scripts/test-frd-public-payload.ts`
- `scripts/test-identity-tenant-outlet-rls-integration.ts`
- `scripts/test-mobile-ux-perf.ts`
- `scripts/test-onboarding-staff-roles.ts`
- `scripts/test-orders-rls-integration.ts`
- `scripts/test-phase56-security.ts`
- `scripts/test-phase59-inventory-rls.ts`
- `scripts/test-phase7-tamil-raster.ts`
- `scripts/test-phase9-mobile-session-isolation.ts`
- `scripts/test-staff-customer-rls-integration.ts`
- `src/app/api/inventory/bulk-sales/route.ts`
- `src/app/api/onboarding/step/route.ts`
- `src/app/api/orders/route.ts`
- `src/app/api/platform/cloudflare-usage/route.ts`
- `src/app/api/platform/users/route.ts`
- `src/app/api/qr/[token]/route.ts`
- `src/app/api/staff/invitations/accept/route.ts`
- `src/app/api/staff/invitations/route.ts`
- `src/app/api/staff/route.ts`
- `src/app/api/webhooks/clerk/route.ts`
- `src/app/app/dashboard/page.tsx`
- `src/app/app/onboarding/page.tsx`
- `src/app/app/pos/page.tsx`
- `src/app/platform/users/UsersAdminClient.tsx`
- `src/app/staff/auth-callback/route.ts`
- `src/components/app/MobileBottomNav.tsx`
- `src/components/app/RouteLoadingSkeleton.tsx`
- `src/components/app/dashboard/DashboardClient.tsx`
- `src/components/app/inventory/BulkSalesManager.tsx`
- `src/components/app/inventory/PurchaseOrderManager.tsx`
- `src/components/app/tables/TableQrModal.tsx`
- `src/components/app/tables/TablesClient.tsx`
- `src/components/marketing/PricingSelector.tsx`
- `src/lib/auth.ts`
- `src/lib/dashboard-counters.ts`
- `src/lib/db.ts`
- `src/lib/html-escape.ts`
- `src/lib/permissions.ts`
- `src/lib/public-payload.ts`
- `src/lib/receipt-raster.ts`
- `src/lib/security/clerk-email.ts`
- `src/lib/security/csrf.ts`
- `src/lib/security/jwt.ts`
- `src/lib/security/legacy-credentials.ts`
- `src/lib/staff-grants.ts`
- `src/lib/thermal-printer.ts`
- `tests/e2e/auth/auth.spec.ts`
- `tests/e2e/dashboard/dashboard.spec.ts`
- `tests/e2e/inventory/inventory.spec.ts`
- `tests/e2e/kitchen/kitchen.spec.ts`
- `tests/e2e/menu/menu.spec.ts`
- `tests/e2e/onboarding/onboarding.spec.ts`
- `tests/e2e/payments/payments.spec.ts`
- `tests/e2e/perf/load.perf.spec.ts`
- `tests/e2e/perf/pos-nav.perf.spec.ts`
- `tests/e2e/perf/web-vitals.perf.spec.ts`
- `tests/e2e/pos/pos.spec.ts`
- `tests/e2e/pricing/pricing-plans.spec.ts`
- `tests/e2e/printing/printing.spec.ts`
- `tests/e2e/reports/reports.spec.ts`
- `tests/e2e/responsive/responsive.spec.ts`
- `tests/e2e/responsive/small-phone.spec.ts`
- `tests/e2e/staff/staff.spec.ts`
- `tests/e2e/tables/tables-qr.spec.ts`
- `tests/helpers/network-idle.ts`
- `vercel.json`
