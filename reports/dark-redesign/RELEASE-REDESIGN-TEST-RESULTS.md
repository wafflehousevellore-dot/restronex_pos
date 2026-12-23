# `release/redesign`: local test results

## Update, 23 December 2026: faster sales and time fix added

**Current version: `6ef5e4a`**, local branch, not pushed. It is `44adda8` merged with `perf/sale-speed` (`d2f8354`: faster sales `45fdadf`, time fix `b720ecd`).

Three Super Admin pages conflicted (overview, audit logs, demo requests). They keep the dark styling and use Indian time. The redesign had added no time formatting of its own.

All checks below ran with the clock set to UTC, like the hosting servers.

| Check | Result |
|---|---|
| Type check | PASS, 0 errors |
| Lint | PASS, 0 errors, 440 warnings (same as before) |
| Production build, run alone | PASS |
| All 88 test scripts | 75 pass. The other 13 are the ones listed further down; 12 give the same result as before and full-e2e passes 14 checks instead of 12 |
| Payment and money rules | PASS, 47 of 47 (one new time check) |
| New time checks: receipt, PDF, web invoice, order, invoice and guest-order numbers | PASS |
| Browser tests: desktop, phone, tablet | 90 of 91 passed in the full run. The other then passed 3 of 3 alone (below) |
| Three merged Super Admin pages and staff notices, with a record made at 19:35 UTC | Correct: 24 December, 1:05 am. Dark styling intact |

**The one browser failure:** "expenses, tokens and reservations can be added" ran over its 60-second limit twice while other tests ran beside it. Alone it takes 53 to 58 seconds, so it has almost no room. The limit was not changed.

### On Staging since 23 December, 12:58 IST

`6ef5e4a` is `dpl_AV6FRbD4mGyZyZDsik13qYJbrLVA`, Ready, `dub1`, deployed by the parent session with the owner's approval. To go back: `dpl_Ahwb4obU3Gj3YT9rdHMJb3QxwFx8` (`b720ecd`). Signed-out checks pass: health 200 with a healthy database, orders 401, sign-up API 410, unsigned webhook 401, seven public pages 200. Signed-in checks belong to the parent session and are not recorded here.

### Found, not changed
- **React error 418, partly explained.** A UTC server draws some dates in UTC, the browser redraws them in Indian time, and React logs the mismatch. Of seven Super Admin pages, four logged it with the server on UTC and one (payments) with the server on Indian time. The page corrects itself. These date lines are older than the redesign.
- **"Today" on the server still means the UTC day**, read from the code, not tested: staff dashboard order count, reservations by date, the end date of the orders filter, stock expiry and wholesale report dates. Between midnight and 5:30 am Indian time these can use the wrong day. The Staging version has the same code.

### Not tested
Staging while signed in, real phones, a real printer, Safari or Firefox, a new owner signing up by email, and sale speed on this combined version. The 128-page look check was not repeated.

---

## Earlier results for `852f087`, before the faster sales and time fix

**Result: ready to propose for Staging. No fault was found in the app.** Tested commit: `852f087`, on this Mac only. Nothing was pushed or deployed.

`852f087` is `feature/pwa-mobile-app` (`e40db94`) merged with `design/dark-redesign` (`2004da0`). There were no conflicts, and its code is identical to the approved design. Only reports and handover files differ. Commits after `852f087` change reports only.

| Check | Result |
|---|---|
| Type check | PASS, 0 errors |
| Lint | PASS, 0 errors, 440 warnings |
| Clean production build | PASS |
| The six hotfix security tests | PASS, all six |
| Payment and money rules | PASS, 46 of 46 |
| All 88 test scripts | 75 pass, 13 cannot pass here (below) |
| Browser tests: desktop, phone, tablet | Every one of 91 has passed, **but not in one run**: 6 needed a separate rerun and 2 passed on their automatic retry. The opt-in speed test was not run |
| Held-orders test, repeated with no retries | PASS, 10 of 10 |
| 128 pages at 320, 375, 390, 430, 1024 and 1440 px | 768 checks: no light areas, green buttons, low contrast or sideways scrolling. 75 needed a rerun |

Super Admin was checked on the separate copy of the same code (port 3121), because the app admits only the owner's email there.

## Failures that were traced

| What failed | Cause |
|---|---|
| 8 browser tests (6 reruns, 2 automatic retries) | Clerk's test service had reached its limit of 100 users and refused new sign-ins. All passed once 10 of our own leftover test users were deleted |
| 75 page checks | Too many pages opened at once on this Mac (load above 60): time-outs, pages sent back to login, or pages caught while loading. All passed with fewer at a time |
| Three subscription renewal rules, reported earlier as failing | Our mistake: the test had been run with Staging test settings loaded. With a clean environment it passes |
| Held-orders test, once, before this branch existed | The screen still showed the first restaurant, whose bills had all been sold, so "0 orders" was correct. The test's switch of user had not taken effect. This is read from a blurred picture, so it is likely rather than proven |

## The 13 scripts that do not pass

All 13 also did not pass on the original code.
- **Need restaurants or catalogue data this database lacks:** aggregator-overview-audit, stage2-four-slot-routing, step16-complete-system-audit, rebuild-suite, whatsapp-invoice, marketplace-e2e.
- **Need valid Razorpay test keys, storage or a different sign-in:** razorpay-standard, razorpay-standard-integration, production-handover-audit, menu-images, all-pipelines, full-e2e. full-e2e first passed 12 checks instead of 15: it had picked a table with QR ordering switched off (it passes on one with it on), and it met a kitchen ticket where the earlier run had none and skipped that check.
- **integrations-suite:** same result as the original code. Cause not investigated.

rebuild-suite, whatsapp-invoice and razorpay-standard exit without an error although they do not pass, so they are counted here as not passing.

## Not tested
- Staging, real phones, the EC58B printer and Safari or Firefox.
- A new owner signing up by email: Clerk's human check needs a person.
- Speed.

## Known and unchanged
React error 418 still appears now and then on many pages. It was there before the redesign, and its cause is unknown.
