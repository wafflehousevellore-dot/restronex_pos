# Release readiness report: 22 Dec 2026

**Software: CONDITIONAL GO. Deploying today: BLOCKED.** The candidate passes every functional check run here. The hotfix does too, except browser tests for older faults it does not fix and three unexplained timeouts that did not recur. The speed target is met only when the database is nearby. Deployment waits on an upload path, a signed-in Staging check and owner approval.

Nothing was deployed, pushed, merged, migrated or published. Verified by reading Vercel on 22 Dec: Production still serves `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo` from `iad1`. **None of the fixes in this report are live.**

| | Branch and commit | Contents |
|---|---|---|
| Security hotfix (deploy first) | `hotfix/security-followup`, `54ec306` | Live code + two security commits, 11 source files |
| Release candidate | `release/next-candidate`, code commit `eda1514` | Everything, including the hotfix's fixes, the Dublin region and the subscription rule. Later commits change reports only. |
| Live now | `ab7f8b7` | |

## Release gates

| # | Gate | Hotfix | Candidate |
|---|---|---|---|
| 1 | Type check | PASS | PASS (web and mobile) |
| 2 | ESLint, 0 errors | PASS (450 warnings) | PASS (448 warnings) |
| 3 | Production build | PASS | PASS |
| 4 | Database, RLS, security and unit suites | PASS, 44 of 44 | PASS, 55 of 55 |
| 5 | Row-level security enabled and forced on every table (test database) | PASS, 77 of 77 | PASS, 77 of 77 |
| 6 | Browser regression, desktop and mobile Chrome, no retries | FAIL, 43 of 51; no failure traced to the hotfix (section 5) | PASS, 51 of 51 |
| 7 | All hotfix security changes present | n/a | PASS |
| 8 | Mobile script suites, Android JavaScript bundle | n/a | PASS, 7 of 7; bundle builds |
| 9 | Printing, simulated printer | n/a | PASS, 18 of 18; Tamil 8 of 8 |
| 10 | Home to POS under 1 s at today's database distance (local simulation) | FAIL, 3.37 s | FAIL, 2.36 s |
| 11 | Speed confirmed in Production | BLOCKED | BLOCKED |
| 12 | Physical EC58B and Android phone | BLOCKED | BLOCKED |
| 13 | Upload path to Vercel or GitHub | BLOCKED | BLOCKED |
| 14 | Signed-in check on Staging | BLOCKED by 13 | BLOCKED by 13 |
| 15 | Fresh Production database backup | BLOCKED (owner) | BLOCKED (owner) |
| 16 | Owner approval to deploy | BLOCKED (owner) | BLOCKED (owner) |

Gates 6 and 10 do not stop the hotfix. Seven of the eight browser failures also happen on today's live code, and the hotfix makes no speed claim.

## 1. Security

### Still open in Production
An independent read-only code review of the first fix found further problems. I confirmed the ones below in the code. They are in the live code too, and the candidate and the hotfix branch both fix them.

| Severity | Problem | Fix |
|---|---|---|
| High | Someone who set a password on an owner's email before the owner signed up could sign in again after the last release. That session kept working after the owner linked Clerk, and could be renewed without end. | A session records the Clerk user it was issued for. A password session stops working once the account is linked, and is never renewed. |
| High | A manager could give staff permissions the manager does not have (refunds, finance reports). | Only Owner and Head Office can grant any permission; others only their own. |
| High | A manager limited to one outlet could remove their own limit and reach every outlet of the restaurant. | Blocked, along with assigning staff to outlets the manager cannot use. |
| High | A Clerk account with an unverified copy of someone's email could take over an unlinked account, claim their invitation, or be sent the invitation token. | Only the verified primary email counts as identity. |
| Medium | Accepting an invitation failed if the Clerk webhook had already created the membership. | Fixed. |
| Low | A new account could reserve an email address it had not verified. | A placeholder is stored instead. |
| Low | Another website could sign a visitor in to an account of its choosing. | Cross-site sign-in posts are refused. |

No cross-tenant read or write was found.

**Correction:** commit `7322cdb` says it "completes" the takeover fix. It did not; `5c87c2a` was needed as well.

### Hotfix compared with the candidate
All 21 files in the hotfix (including the earlier takeover fix) were compared. 20 are identical on the candidate. The other, `src/lib/auth.ts`, holds the hotfix version plus the reviewed speed changes. **No security fix is missing from the candidate.**

### Known and not fixed
- An old password session that is copied stays valid for up to 7 days after sign-out. There is no server-side revocation list, and adding one needs a schema change.
- `user.deleted` from Clerk is not handled. A role change made in Clerk can still promote or demote an owner in the app.
- `StaffInvitation.rawToken` is stored in plain text, for the Copy link button.
- No Content-Security-Policy header.
- The review did not cover live configuration, native code, or most order, payment, inventory and platform admin routes.

### What people will notice
- Staff whose account is linked to Clerk but who still use an old password cookie must sign in again.
- A restaurant whose subscription and 7-day grace period have ended can no longer create orders or bulk sales from any client. This is in the candidate only. See section 9 for the restaurant affected on 26 Dec 2026.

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
- With functions in Dublin beside the Irish database, both screen changes **should** take under 1 second. This rests on the 4 ms simulation and the Staging comparison. The region is not deployed.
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
- Not run: 28 older scripts in `scripts/` that were never part of a release gate, some of which call live services; Firefox, Safari and tablet profiles; the opt-in load and web-vitals profiles.

### Browser failures on the hotfix
Seven of the eight failed tests also fail on a build of the live commit `ab7f8b7`, run the same day. The candidate fixes all of them.

| Failed test | Count | Older fault, still in the live code |
|---|---|---|
| Onboarding wizard | 1 | Staff added in the wizard get a role with no permissions |
| Pricing plans | 2 | Plans are fetched twice |
| Small phone, desktop and mobile Chrome | 2 | The current tab is not marked for screen readers |
| Table QR ordering | 2 | The public QR menu includes internal IDs |
| Staff invitation, Copy link | 1 | None. Timed out; see below |

Each of the seven stops at its first failed check, so its later steps were not tested on the hotfix.

**Three timeouts are unexplained.** Tests on the hotfix reached their 60-second limit three times in the untraced runs: Copy link twice, and the QR add-on test once (that run stopped before reaching the ID check). Repeats with tracing on gave no timeouts:

| Test | Hotfix | Live code | Candidate |
|---|---|---|---|
| Copy link | 8 of 8 pass, 32 to 38 s | 4 of 4 pass, 31 to 37 s | 4 of 4 pass, 21 to 25 s |
| QR add-ons | 8 of 8 stop at the ID check, about 35 s | 4 of 4 stop at the same check, about 35 s | not repeated; passed in the full run |

The hotfix is no slower than the live code, and the hotspot is a likely cause, but the original timeouts were not traced, so that is **not proven**. The live code had fewer runs, so these numbers do not show it is free of the same timeouts. Check Copy link and a QR order with add-ons by hand on Staging.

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

## 8. Deployment

**Order: hotfix first, then the candidate.** The hotfix closes the holes in section 1 without any speed, region or subscription change.

### Prerequisites
1. A working upload path. Vercel's Git integration avoids the large upload, but the commit must first be on GitHub, and pushing uses this same network. Neither branch is pushed.
2. The exact commit checked out in a **new, clean** worktree.
3. **The right project.** Almost every existing worktree folder is linked to Production `prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk`. Staging is `prj_EvMOjikA0v9NFDWInsJE24kFAxac`. Read `.vercel/project.json` before every deploy.
4. **A signed-in Staging check needs a Staging-project deployment with the production target.** An ordinary Preview is read-only by design and answers 503 on signed-in pages. The production target inside the Staging project does not touch the live site, but still needs your explicit approval.
5. A manual Production database backup.
6. No migration and no environment change.

### Steps, each after approval
1. Deploy to Staging. Check owner sign-in, a linked staff member, POS, one order, a QR order with add-ons, a staff invitation including Copy link, and that a manager cannot widen their own access.
2. Deploy the same commit to Production.
3. Confirm the new deployment ID on `www.restronexpos.com`; `/api/health` 200; `/api/orders` 401 signed out; `/api/auth/sign-up` 410. For the candidate, also confirm the region is `dub1`.
4. Watch runtime errors for 15 minutes. Only then describe the fixes as deployed.

### Rollback
- **Hotfix:** promote `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo`. No data needs undoing. The section 1 problems reopen.
- **Candidate:** promote the hotfix's deployment, or the one above if the hotfix was not deployed.
- **Dublin region only:** revert `0218b43` and redeploy.
- **Staging:** the earlier alias target is `dpl_ELQxWY31pCJGYtPbRd4oDoNmDVpW`.
- **Never** promote `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb`: it reopens the original takeover.

## 9. Owner actions

**By 26 December:** one Production restaurant's subscription grace period ends that day. The web POS and dashboard show the subscribe page after that **on today's live version already**. Today the Android app and direct API calls keep working after expiry; the candidate closes that gap, so sales stop everywhere. Contact the restaurant, or renew it, before the 26th. The date comes from the earlier read-only check and was not re-read today.

1. Approve the order in section 8, and later one Staging deployment and one Production deployment, each separately.
2. Take a database backup before any Production deploy.
3. Test on a real Android phone and EC58B printer (`PHYSICAL-DEVICE-ACCEPTANCE-CHECKLIST.md`). The printer changes also need a new APK, which needs your approval.
4. Confirm owner sign-in, password reset and sign-out on the live site.
5. Decide on the two database proposals.
6. Decide on the one Production member whose old "outlet manager" role has no permissions.
7. The Staging share links for deployments B and C expire on 23 Dec 2026; remove them sooner if you prefer.

## 10. Files changed against live code
### Hotfix (16)
- `scripts/test-clerk-identity-linking-rls.ts`
- `scripts/test-frd-legacy-session-guard.ts`
- `scripts/test-identity-tenant-outlet-rls-integration.ts`
- `scripts/test-phase56-security.ts`
- `scripts/test-staff-customer-rls-integration.ts`
- `src/app/api/staff/invitations/accept/route.ts`
- `src/app/api/staff/invitations/route.ts`
- `src/app/api/staff/route.ts`
- `src/app/api/webhooks/clerk/route.ts`
- `src/app/staff/auth-callback/route.ts`
- `src/lib/auth.ts`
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
