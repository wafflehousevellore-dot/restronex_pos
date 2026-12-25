# Live release plan, 24 December 2026

## Released: 24 December, 09:59 IST

With the owner's approval, `5d25356` is live on www.restronexpos.com as `dpl_G3TbR8Sv9685cPfBHESKfxpN9CiJ`, in Dublin. It includes the security hotfix, so the two releases below became one. No database or settings change.

**To go back:** `vercel promote dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo` (`ab7f8b7`, Washington). That brings back the slowness and the security holes.

Checked signed out: health and database fine; 13 private addresses refuse (401); owner, staff and platform pages send you to sign in; old sign-up closed (410); unsigned Clerk and Razorpay messages refused (401). The only logged error was the unsigned test message.

**Not checked yet:** owner sign-in on live, a live sale, signed-in speed, Razorpay, printers, scanner, real phones.

**Written before the release. Every step marked "Approval" needs its own yes from the owner.** This replaces the three-release order in `dark-redesign/INTEGRATION-PLAN.md`. The commands are in section 8 of `RELEASE-READINESS-REPORT-2026-12-22.md`; use the commits below.

> **Update, 24 December, about 10:00 IST.** The version to release is now `5d25356`: `756d493` plus the speed fixes below.

## Second live update: `03f852e`, released 24 December, 10:57 IST

With the owner's approval, `03f852e` is live as `dpl_FFsYaMDhNGY7mTSfkWyzpLN5tHQj` (Dublin) and the database rule is applied to live. The live rules match Staging exactly (315 rules, 79 protected tables). For all 6 active owners the new check returns exactly their own orders and no other restaurant's outlets. Signed-out checks pass: health, 12 private addresses refuse (401), 8 private pages ask for sign-in.

**Live signed-in check, 11:15 IST.** The owner signed in and approved one test bill. ORD-20261224-XX26NG, AJAY's Organization, 1 AMBUR, cash ₹153.40: saved once with one payment, one item, one kitchen ticket and a PDF; no message sent. Orders went from 637 to 638. The sale request took 1.7 s (first sale after the update). Lists answered in about 0.3 to 0.6 s. All 8 main screens opened without an error; no server errors logged.

**Second live bill, 11:19 IST, owner approved.** ORD-20261224-U3DEAF, WAFFLE PLUM HOUSE, Main Counter, 1 TEST 1, cash ₹1.05 (5% tax): saved once with one payment, one item, one kitchen ticket and a PDF; no message sent. Orders went from 638 to 639. The sale request took 1.5 s, lists mostly 0.45 to 0.9 s (one 1.06 s), all 8 main screens opened without an error. One harmless font-cache notice in the server log.

**Not checked:** paper printing (the test browser blocks the print window), a real iPhone, Razorpay with real money, a sale with a customer phone number.

Two independent parts:

1. **App `03f852e`.** Tables and Inventory load the right outlet first time; sales with a phone number no longer wait for the PDF; lighter order list; `/dashboard/*` and the payment test page need sign-in; staff "Sign up" link hidden; offline text fixed. Folder `release-live-03f852e/` (Dublin).
2. **Database rule `20261224000001_rls_fast_path.sql`.** The access check ran for every row; now once per query. The original rules are kept in full behind it. No data or tables change.

| Check | Result |
|---|---|
| Who sees what, before and after, on a copy of the live backup | 595 combinations, twice (the second with suspended staff, closed outlets and a suspended restaurant): identical |
| Print list with 6,000 orders | 653 ms before, 3 ms after |
| Suites | 59 of 59; the 29 access suites also pass with the new rules loaded |
| Browser tests | 102 of 106 passed first time; the other 4 (2 timeouts, 2 test sign-ins that never happened) passed in the rerun and twice more after the test setup was fixed. 4 optional speed tests skipped |
| Staging (`dpl_4h1hxcaofCi38icn4VpCcc7Kk67B` + the rule) | pages open in 0.03 to 0.22 s; cash sale request 0.72 s, saved once with payment and PDF; no errors logged |

**To go back:** app `vercel promote dpl_G3TbR8Sv9685cPfBHESKfxpN9CiJ`; database `reports/rls-fast-path-rollback.sql`.
**Not tested:** a sale with a phone number on Staging (it would send a real message); real iPhone, printers, Razorpay; a signed-in live check.
**Owner's decision, 24 December:** monthly plans stay at ₹1 for now.

## Handover state, 24 December, 11:30 IST

**Done on live, in the app, at WAFFLE PLUM HOUSE:** Shift Cashier changed from Owner to Cashier; TEST 1 archived (15 active items left); 14 paid kitchen tickets cleared (1 test, 13 old from 22 Nov to 20 Dec). Bills and payments unchanged, 639 orders.

**Blocks handover:**
- WAFFLE PLUM HOUSE prints a placeholder GST number and possibly a placeholder FSSAI number on bills. The real ones must come from the client. No screen edits them after onboarding (only `PATCH /api/tax`).
- Maruthi's Organization has no outlet and no menu; onboarding is unfinished.

**Not blocking:** 470 unpaid QR orders from 14 to 17 November at WAFFLE PLUM HOUSE (looks like test data, Rs 79,815.20, not touched); a saved messaging credential there cannot be decrypted and WhatsApp shows DISCONNECTED; invitation email not tested on live.

## Speed: cause, fix and result

The live app runs in Washington and its database is in Ireland, so every small database trip crosses the Atlantic. Each click made 25 to 40 trips, one after another.

- `vercel.json` moves the app to Dublin, next to the live database.
- API requests make about 9 fewer trips each. All sign-in and permission checks still run.
- Kitchen, Inventory, Reports, Customers and Settings are fetched before the click. The clicked page is highlighted at once.
- Fixed on the way: Tables reloaded non-stop while a table was open. Inventory and Tables could show another outlet's late reply.

Staging `dpl` at `restronex-staging-6cst0hbon`, same city as its database (Mumbai, changed for Staging only):

| Action | Before | After |
|---|---|---|
| POS | 3.4 to 5 s | 0.24 s |
| Orders | over 6 s | 0.5 s |
| Home | 4.6 s | 0.29 s |
| Inventory data | about 5 s | 0.45 s |
| Cash sale | about 11 s | 0.3 to 1.3 s |

One set of clicks and three sales, not a load test. Live is not measured yet and will be somewhat slower for users in India, because Dublin is farther than Mumbai.

Tests on `5d25356`: 59 of 59 suites; every desktop, tablet and phone browser test (99) has passed. Some first failed when this Mac's internet connection dropped, and passed when rerun.

**Not passing:** the 6 Firefox and Safari-engine checks. Each reports a script from Clerk (the sign-in service) that the browser cancelled or blocked while changing page, not an error in our code. They were not part of earlier runs, so it is not known when this began. Sign in once on a real iPhone.

## Live database backup: taken and restored, 24 December, 09:45 IST

Folder: `~/restronex-backups/20261224-0942`, with checksums. Contains customer data.

| | Live | Restored copy |
|---|---|---|
| Restaurants, users, memberships | 6, 12, 8 | 6, 12, 8 |
| Orders, payments | 637, 82 | 637, 82 |
| Protected tables, rules | 79, 315 | 79, 315 |

The order totals also match. Supabase's own sign-in tables are empty on live and were left out of the test restore. The 136 uploaded files are listed in the backup but the files themselves were not copied. The release does not touch them.

## Two releases instead of three

| # | Release | Commit | What restaurants notice |
|---|---|---|---|
| 1 | Security hotfix | `4467cf8d2b6d31930d2d6c074d901599d9bdce71` | Nothing visible |
| 2 | Everything else | `756d4935ee6c23c68949b9504bbd1cdb89b6f0a2` | New look, phone app, correct bills and reports, offers, UPI window, faster servers in Dublin |

**Why two.** The final version was compared with the older releases, line by line:
- All 283 lines the hotfix added are in it.
- Of 1,642 lines release 2 added, 41 differ. They are colours, layout, or checks that were later widened. No fix is missing.

The hotfix still goes first and alone: it closes security holes that are open on the live site today, changes very little, and gives a safe version to go back to.

**No database change, no new package and no new setting** in either release. The only settings-file change is the Dublin region in `vercel.json`.

## Before release 1

| # | What | Who |
|---|---|---|
| 1 | Live database backup, restored to a test copy with matching counts (`BACKUP-AND-RESTORE-RUNBOOK.md`, sections 3 and 4) | Owner starts it: it needs the owner's Supabase sign-in |
| 2 | Approval for the live build, then a separate approval to go live | Owner |

Release 1 was already checked on Staging, except for payment.

## Before release 2

| # | What | Who |
|---|---|---|
| 1 | Release 1 has run without problems, and a fresh backup is restored and checked | Owner and Claude |
| 2 | Commit `756d493` on Staging and checked | Done 24 December |
| 3 | Razorpay payment and refund with test keys | Owner's test account |
| 4 | Real EC58B printer, scanner, Android phone and iPhone | Owner |
| 5 | AJAY's Organization extended past 26 December, so sign-in can be checked on the live site | Owner |
| 6 | Real plan prices. All three plans were ₹1 a month on 19 December | Owner decides |
| 7 | Restaurants asked to finish or clear held orders, and shown the new look | Owner |

Do not change any restaurant's GST rate until release 2 is live, or its old bills would show the new rate.

## Going live, for each release
1. New folder at the exact commit, linked to the live project. Check the commit, a clean status and the project ID.
2. Build without going live (Approval). Check that it is Ready, in `iad1` for release 1 and `dub1` for release 2.
3. Go live in a quiet hour (Approval). Not during a meal service or on 31 December.
4. Check health, that private addresses refuse signed-out visitors, owner sign-in, one cash sale in AJAY's Organization, the kitchen screen, one PDF bill, and 15 minutes of server errors.
5. After release 2, time a sale. Staging is slow because its app is in Dublin and its database is in Mumbai. On the live site both will be in Ireland, so sales should be much quicker, but this has not been measured.

## Going back

| If this fails | Go back to | Effect |
|---|---|---|
| Release 1 | `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo` | Works, but the security holes reopen |
| Release 2 | Release 1's deployment | Security fixes stay. Finish held orders first: the older version cannot see them |

No database restore is needed. **Never go back to** `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb` or older.

Go back at once if sign-in or sales fail, a total or tax is wrong, or one restaurant sees another's data.

## 24 Dec, 16:40 IST: version `7dfeb00` (on Staging, NOT live)

Fixes from the four-part logic audit: POS bills after a lost reply, till total check, tables per outlet, kitchen status, cancelled orders, register closing, report periods, GST/FSSAI editing.
Tests: 60/60 suites; browser 109 passed, 0 failed, 4 optional speed tests skipped. Staging: sale 0.68 s (first after upload 2.8 s), kitchen steps keep a paid bill closed, wrong total refused, no log errors.
No database change. Go back: promote `dpl_FFsYaMDhNGY7mTSfkWyzpLN5tHQj` (`03f852e`).
Known and not fixed: Half/Full variants are billed at the base price at the POS; unpaid orders count in sales; customer spend is not reversed on refund; Orders cards cover the newest 150 orders; kitchen slips for QR orders do not print by themselves; online payment on top of a part payment can overpay; mobile app reports show 0.

## Update 18:00: `5a3e8a2` on Staging, Android 1.2.3 built (nothing live)

Replaces `7dfeb00` as the version proposed for live. No database, environment or package change.

- POS menu: larger cards, names, prices, + buttons and category rows; quantity shown on the card; each size (Half/Full) has its own card and price; upright-tablet layout fixed.
- Online payment is refused once part of a bill is paid; online money arriving after a cash settlement is recorded once so it can be refunded.
- Cancel/refund takes the bill off the customer's spend, visits and points. QR kitchen slips are queued for the print bridge. Orders page totals cover all orders. Dashboard 7/30 days are whole days.
- Tests on `5a3e8a2`: 60/60 suites; 66/66 browser tests (pos, tables, payments, dashboard, responsive), plus kitchen, printing and reports 8/8 on the same code. The other groups passed on `6f7ff1c`; 4 optional perf tests skipped.
- Staging sale ORD-20261224-HPHXLE ₹116.82 CASH paid; no error logs.
- Android `android-build-1.2.3/out/RestroNex-Mobile-1.2.3.apk` (versionCode 6, same signing key as 1.2.2, SHA-256 `1e9260eec469d857c7fd81d395b1d3b101636075d70a4dbbddc684a3a7e2b583`): updates 1.2.2 on the emulator and opens. NOT tested: signed-in screens, a real phone, printing. Not published.
- Still open: unpaid orders count in sales; report breakdowns stop at 5,000 orders; the global `* { border-color }` rule in globals.css cancels coloured borders site-wide (forced on the POS card only).

## LIVE 24 Dec 19:10 IST: `5a3e8a2`

Owner approved ("Yes, go live"). `dpl_3GYr5ZdyrCLuLmP55eu3kCxMUnaR` (dub1), folder `release-live-5a3e8a2`. No database, package or settings change.

- Before the switch: 8 paths gave the same status as live, health OK, live sign-in key.
- After: www and the bare domain both point at it; 9 paths correct; health OK; no warning/error logs in the first minutes (little traffic).
- NOT checked: signed-in pages and a sale on live (Chrome extension was not connected).
- Rollback: `vercel promote dpl_FFsYaMDhNGY7mTSfkWyzpLN5tHQj --yes` (`03f852e`).
- Android section above: 1.2.3 reached the sign-in page on the emulator.

## After live, 24 Dec: Cancel button (5a47b5e, NOT live)

- Ready/served/billed unpaid orders had no Cancel button on the Orders page (the API allowed it). Added; hidden once money was taken. 15/15 browser tests (bill-safety, tables, kitchen).
- Clerk webhooks have never been accepted on live: CLERK_WEBHOOK_SIGNING_SECRET looks malformed (value not seen). Owner must paste it again, then redeploy.
- Live test orders QR-20261224-68Q8 and QR-20261224-GE5V are the owner's, unpaid, waiting for this fix.

## LIVE 24 Dec 20:08 IST: `5a47b5e`

Owner approved ("Yes, go live"). `dpl_649vgLxpJfWfm8iHeB57M7uLA4WJ` (dub1), folder `release-live-5a47b5e`. Only app change since `5a3e8a2`: the Cancel button. Not run on Staging (another session's version is there). 8 paths correct before and after the switch, health OK. NOT checked: signed-in pages and a sale on live.
Rollback: `vercel promote dpl_3GYr5ZdyrCLuLmP55eu3kCxMUnaR --yes` (`5a3e8a2`).

## Live sale test 24 Dec 20:13 IST (owner approved)

- WAFFLE PLUM HOUSE: ORD-20261224-JSRTQ3, takeaway, cash \u20b9115.50 (5% tax), paid, invoice made, then refunded in full in the app. No server errors.
- QR-20261224-68Q8 and QR-20261224-GE5V cancelled with the new button (reason: Test order).
- FOUND: cancelling an order leaves its kitchen slip (PrintJob KOT, QUEUED) in the queue, so it prints when a print bridge connects. Not fixed.

## Print queue fix (7607e23, NOT live)

- The print bridge poll now skips slips untouched for 2 hours, slips of cancelled orders (except a bill copy staff asked for), and bills a browser/Bluetooth printer already got (they were requeued after 5 minutes, so could print twice).
- New check fails on the old code and passes on the new. 60/60 suites, 18/18 browser tests (printing, bill-safety, kitchen, tables). Not tested with a real printer.

## LIVE 24 Dec 21:58 IST: `7607e23`

Owner approved ("Yes, go live"). `dpl_FFWrUiRBZ5Mm3qrKLYocosk1HXua` (dub1), folder `release-live-7607e23`. Only app change since `5a47b5e`: the print bridge poll. 8 paths correct before and after the switch, health OK. NOT tested with a real print bridge or printer.
Rollback: `vercel promote dpl_649vgLxpJfWfm8iHeB57M7uLA4WJ --yes` (`5a47b5e`).

## Small laptop POS fix (e98e476, NOT live)

- Window 1024-1279 wide, POS page only: the side menu stays an icon rail and opens over the page. Before, a saved open menu or a resize left one item column. Other pages keep the user's choice.
- 53 different browser tests pass (all POS except offers, responsive, dashboard; menu-size checks 8 widths). held-orders:20 failed once with ECONNRESET in the test runner (cause not proven) and passed on the re-run.

## 25 Dec 2026, 08:36 IST: `e98e476` is live (small-laptop POS fix)

- Owner approval: "Yes, go live".
- Deployment `dpl_AqU5MajppuArc7y6utmBHviJVuCL` (dub1), folder `release-live-e98e476`. No database or settings change.
- Rollback: `dpl_FFWrUiRBZ5Mm3qrKLYocosk1HXua` (`7607e23`).
- Before the switch: 8 of 8 paths as expected on the new build, health OK, live Clerk key.
- After the switch: both addresses point to it, 8 of 8 paths as expected, no log lines returned for the deployment in the first minutes.
- Signed-in POS on live (look only): two menu columns at 1024 with the side menu saved as open; opened side menu overlays (260px) and closes (72px) with the columns unchanged; two columns at 1366.
- The built-in browser pane cannot register `/sw.js`; normal Chromium registers and activates it on live with no console errors. The file is the same as in `7607e23`.
- No test bill was made on live for this release.
