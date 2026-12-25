# RestroNex production readiness: final report (24 Dec 2026)

Branch `feat/production-readiness`, based on `5a3e8a2`. **On Staging since 24 Dec, about 19:30 (see 19). Not pushed, not live.**
The live site runs `5a3e8a2`, released by another session at 19:10. The findings before the fixes are in `PRODUCTION-READINESS-AUDIT-2026-12-24.md`.

Status words: PASS, FAIL, PARTIAL, NOT TESTED, BLOCKED.

## 1. Overall health: PARTIAL, not production-ready yet

The code passes its tests on this computer. It cannot be called production-ready, because:

1. No reminder email can be delivered until there is an email provider and a sending domain (BLOCKED).
2. Staging is checked, signed in as an owner, but updates between devices take 3.4 s there (see 19). Production: NOT TESTED.
3. Razorpay test payments and Razorpay's own messages work on Staging (PASS, see 21). Real money: NOT TESTED.
4. 5,000 simultaneous users is not shown. On this computer it failed (FAIL, see 14).
5. The GST number printed on subscription receipts looks like a placeholder.

## 2. Modules audited

Sign-in and roles, tenants and outlets, POS, held orders, tables, QR ordering, kitchen, orders, menu, inventory, recipes,
purchasing, customers, offers, reservations, tokens, expenses, reports, bills and printing, WhatsApp, marketplaces, payments,
subscriptions, notifications, Platform Admin, scheduled jobs, PWA. Method: code review plus the suites below.

## 3 to 5. Tests executed, passed, failed

| Group | Executed | Passed | Failed or not run |
| --- | --- | --- | --- |
| Script suites | 92 | 81 | 11, listed below |
| Browser tests, full run | 119 | 113 | 2 failed, 4 opt-in speed tests skipped |
| The 2 failed browser tests, after correction | 2 | 2 | 0 |
| All POS browser tests again, final build | 18 | 18 | 0 |
| Opt-in speed tests, run on their own | 3 of 4 | 3 | 1 not run (`sale-speed` needs a delay tool) |
| Subscription lifecycle checks (one of the 92) | 28 | 28 | 0 |
| Voice matching checks (one of the 92) | 263 | 263 | 0 |

- 75 suites passed in the full run. Six more passed after their needs were met: a free port (2), made-up restaurants (2),
  a local database setting (1), the Staging realtime address (1).
- The 2 browser failures: the new Voice button pushed the menu down on a tablet (**fixed**), and the platform page test
  expected a made-up user to get in, while the app rightly allows only the real owner (**test corrected**; the page itself is
  covered by the lifecycle suite with a stand-in sign-in).

The 11 suites that do not pass also did not pass on the unchanged code, with the same counts:

| Suite | Why |
| --- | --- |
| aggregator-overview-audit, step16-complete-system-audit, marketplace-e2e, stage2-four-slot-routing | Look for named demo restaurants or catalogue rows that a fresh database lacks |
| integrations-suite | 9 of 10; the Swiggy connection label is "Not connected". Same on old code. **Unresolved** |
| menu-images | Needs real file storage |
| razorpay-standard-integration, production-handover-audit (2 checks), all-pipelines | Need Razorpay test keys or a set test address |
| mobile-ux-perf | Needs the mobile project's packages |
| full-e2e | 30 of 35 on a local server. 1 needs demo data, 2 need Razorpay, 2 use one restaurant's sign-in on another's data and are rightly refused |

### An accident to know about

`test-full-e2e` used **the live site** (`restronex.vercel.app`) when no address was set. I ran it six times today before
noticing. Four runs stopped after opening public pages. Two (18:58) also sent one guest order, one recipe, one customer and one
payment order request each. **All of these were refused** (unknown table, or 401 not signed in), so no order, customer or payment was
created. The test and one load script now default to this computer.

## 6. Issues fixed

All 17 audit findings except the GST number (17), and email delivery (2), which is built but BLOCKED. Main ones:

- New billing periods lock the day after they end, in the restaurant's time zone, on every paid write and on QR orders. Data stays readable.
- Reminders run daily, per billing period, before and after the end date, with retries and honest statuses.
- A payment confirmed first by Razorpay no longer shows the customer an error; closing the browser after paying no longer loses the
  restaurant; the price shown at checkout is honoured; refund, failed and cancel events touch only their own record.
- Eleven Platform Admin pages that showed nothing now show data to the platform owner only.
- Changes reach other devices at once instead of after 15 to 30 seconds.

## 7. Issues unresolved

| Issue | Severity |
| --- | --- |
| Email provider and sending domain missing | High |
| GST number `33AAACR1234F1Z5` on subscription receipts looks like a placeholder | High (legal) |
| A Razorpay **test** key secret is written in two test scripts. Make a new one in Razorpay, then remove it. No live key was found | Medium |
| 4 dependency warnings from `npm audit` (1 high in `es-toolkit`, 2 moderate, 1 low). Updates exist; not installed, because this copy shares its packages with another session | Medium |
| Every sale makes its PDF bill at once; that is the largest single processor cost under load | Medium |
| Swiggy connection label test (above) | Low |

## 8. Subscription: PASS locally

Ended plan: writes answer 402, QR orders 403, reading works, row counts unchanged, the neighbour restaurant unaffected, and a
renewed plan opens the same restaurant. In the browser test the renewal was a date change, not a payment.

## 9. Payment: PARTIAL

PASS with signed test events: server-side verification, repeated events, wrong signatures, refunds, missed-payment recovery.
PASS on Staging: one Razorpay test payment by the owner. FAIL on Staging: Razorpay's own message did not arrive (see 20).
NOT TESTED: a payment with real money, a declined card. Mock success is not counted as proof.

## 10. Retention (90 days): PASS locally

After 90 days a restaurant is only listed for review. Removal needs the owner's approval, a named backup, a 14-day wait and a manual
command that is a dry run by default. Nothing is ever deleted by itself. The legal period for keeping bills needs the owner's decision.

## 11. Email: BLOCKED

Schedule, no duplicates, retries, and failure not harming subscriptions: PASS with a stand-in provider. Real delivery: BLOCKED.

## 12. Realtime: PASS locally. On Staging it works but is too slow (PARTIAL, see 19)

| Measured | Target | Result |
| --- | --- | --- |
| Signal through the real Staging realtime service | P95 under 1 s | 40 of 40 arrived once, P95 105 ms |
| Order appears on the kitchen screen | under 1 s | median 96 ms, slowest of 12: 250 ms |
| Duplicates, other restaurant hears anything | none | none |
| Order made while a device was offline | appears once after reconnect | yes |

Correction: Staging already has `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. An earlier version of this report said it did
not; that came from a settings file on this Mac.

## 13. Voice POS: PARTIAL

PASS: matching (P95 7.9 ms with 200 dishes), spoken confirmation for tapped and spoken dishes, never places an order or payment,
consent notice first, POS works normally with no speech support or a refused microphone. The browser's speech service was faked.
NOT TESTED: a real microphone, kitchen noise, real Tamil and Hindi speech.

## 14. Security: PASS locally, with the open items in 7

Database row security (81 tables, 319 policies), isolation between restaurants, roles, forgery protection (missing or foreign origin
refused), webhook signatures, scheduled job refused without its secret (401), live channel refused without sign-in (401).
Under every load level no answer contained another restaurant's rows.

## 15. Performance and load: PARTIAL. 5,000 users: FAIL on this computer

One Mac ran 4 app servers, the database and the load generator together, with 100 made-up restaurants. One "device" asks for something
about every 10 seconds; 12% of requests are sales. Outside services were stand-ins.

| Open devices | Requests/s | Failed | Slowest P95 of any read | P95 saving a sale |
| --- | --- | --- | --- | --- |
| 200 | 12 | 0% | 110 ms | 122 ms |
| 1,000 | 65 | 0.03% (1 request) | 135 ms | 217 ms |
| 2,000 | 80 | 0.06% | 10.3 s | 13.0 s |
| 3,000 | 76 | 46% | 20 s (time limit) | 20 s |
| 5,000 | 122 | 57% | 20 s (time limit) | 20 s |

- The target of P95 under 500 ms holds at 1,000 devices and is lost by 2,000. The app servers' processor was the limit, not the database.
- After the 200 to 5,000 runs, all 1,592 saved orders had unique numbers, right totals and a kitchen ticket; no line belonged to another
  restaurant.
- This says nothing certain about Vercel, which adds servers but shares one database. A Staging load test is needed.
- POS taps (search and 5 dishes): slowest 48 ms, target P95 under 200 ms: PASS.
- Phone-sized screen: a tapped page responds in about 30 ms and is ready within 0.35 s: PASS.
- One server: 100 guests loading the QR menu at once, 825 requests a second, P95 232 ms, no errors. Staff reads with 24 waiting at once:
  P95 634 ms, over the 500 ms target. 40 sales sent in the same instant from one browser: all saved, but P95 5.9 s.
- 25 copies of one sale sent at once made 1 order. 71 orders expected, 71 stored. The same check for guest orders proved nothing in this
  run, because the rate limit refused all 10 copies.

## 16. Migration: PASS locally and on Staging, NOT APPLIED to Production

`supabase/migrations/20261224120000_subscription_lifecycle.sql` only adds columns, tables and indexes, and replaces one index with a wider one.
Tested on 2,309 orders: backup restored in full, change applied, applied twice safely, rolled back, applied again, no rows lost. The unchanged
older code passed its 5 most related suites with the new tables in place. The rollback leaves the added columns, which are harmless.

## 17. Deployment readiness: NOT READY

In this order, each needing the owner's approval:

1. Staging: backup, migration, deployment and signed-in checks DONE. Razorpay test payment DONE. Still open: Razorpay's messages to Staging.
2. Set `RESEND_API_KEY`, `EMAIL_FROM` and `RESEND_WEBHOOK_SECRET`, and send a real reminder to a test address.
3. Staging load test in rising steps.
4. Production: verified backup, migration **before** the code, then deploy. Way back: the earlier deployment; the database change can stay.

## 18. Remaining risks and actions

- **New billing periods lock right after their final day**, without the old 7 extra days. A plan that already has extra days stored keeps
  them. **Correction, 25 Dec:** two live plans have none stored, so they would lose their 7 days; see `LIVE-RELEASE-STEPS-45f0ed7.md`.
- Monthly plans cost ₹1 on the live site, by the owner's decision of 24 December.
- Voice may send speech to the browser's maker; the notice says so.
- Owner to supply: email provider, GST number, legal retention period, a new Razorpay test key.

## Acceptance criteria

| Criterion | Status |
| --- | --- |
| Existing look unchanged (only the Voice button and panel, sizes on the staff POS, and the platform lifecycle page are new) | PASS |
| POS features work | PASS |
| Lifecycle, lock, data preserved | PASS locally |
| Renewal restores the same restaurant | PASS locally (no real payment) |
| Payments verified on the server; repeated webhooks safe | PASS locally |
| Reminders on schedule; email retry | PARTIAL (delivery BLOCKED) |
| 90-day retention; deletion safeguards | PASS locally |
| Web and mobile sync; offline and reconnect | PASS; under 1 s only locally |
| Voice selection | PARTIAL (real microphone NOT TESTED) |
| Spoken confirmation; manual POS without voice | PASS (faked speech service) |
| Restaurant isolation; row security | PASS |
| Payment and billing tests | PARTIAL (Razorpay suites need keys) |
| Migration safe | PASS locally |
| Performance measured | PASS (measured); 5,000 users FAIL |
| Deployment configuration verified | PARTIAL (Staging runs; email values missing) |
| Regression | PARTIAL (81 of 92 suites; the other 11 fail the same way on the old code) |

## 19. Staging, 24 Dec evening: PARTIAL

| Step | Result |
| --- | --- |
| Backup | Kept on this Mac in `~/restronex-backups/staging-20261224-pre-lifecycle`. The app's tables restored into an empty database: 9,316 of 9,316 rows. Supabase's own sign-in and file tables are in the backup, but restoring them was not tested; the app signs in with Clerk |
| Database change | Tried on the restored copy, then applied. Staging then matched the copy exactly (columns, rules, indexes), 9,316 rows, 81 protected tables, 320 policies. The previous version kept working on it |
| Deployment | `75a81d7` as `dpl_4ydnXVVPE5cKCSBnNC3zzGGBQxit`. Way back: `dpl_4dA9hEJUe5YsEHzesjTiKmwf4ApM` (`5a3e8a2`); the database change can stay |
| Without signing in | PASS: pages open; protected addresses 401; unsigned payment and email messages 401; daily job refused without its secret; microphone allowed for the site itself |
| Ready-made browser tests | **BLOCKED**, 6 of 6. They stop when creating a restaurant, because Staging refuses a payment signed with this Mac's Razorpay test key. No restaurant, payment or order was created. Left behind: 7 made-up users and 7 unfinished sign-ups (`pw.owner…@example.com`) |
| Server errors after the deployment | One, expected: a restaurant owner was refused the platform page |

### Signed-in checks with one temporary restaurant

The owner approved adding one made-up restaurant and deleting it. Its plan was set in the database, so these checks say nothing about payment (see 20).
Everything else was set up through the app's own onboarding.

| Check on Staging | Result |
| --- | --- |
| Voice: chooses dishes, speaks, never orders or pays; POS works without speech or with the microphone refused (faked speech service) | PASS, 2 of 2 |
| Live updates: 12 sales reach the kitchen phone, sold-out reaches the open POS and its bill stays, a sale made while offline appears once | PASS |
| Time until the kitchen shows a sale (target under 1 s) | **FAIL: median 3.4 s, slowest 4.0 s** |
| Reading requests (target P95 under 500 ms) | **FAIL: 2.0 to 4.2 s**; one sale took 8.6 s |
| Ended plan: sales, menu, tables, POS catalogue refused (402), QR order refused (403), old orders readable, renew button shown | PASS |
| Plan dates moved forward: same restaurant opens and sells again | PASS |
| 14 sales: 14 different numbers, 14 kitchen tickets, 14 bills | PASS |
| A second restaurant hears nothing | NOT TESTED on Staging (only one was approved); PASS locally |

The slowness comes from distance: Staging's servers are in Dublin and its database is in Mumbai. Re-reading the kitchen list alone takes
3.4 s; pages that skip the database answer in 0.3 s. The live site's database is in Ireland, beside its servers, so it should be much
faster, but this version was not measured there.

**Removed afterwards:** the restaurant, its 14 sales and bill files, its user and its sign-in. The other restaurants' 5,520 rows were
the same before and after.

The runbook's restore steps fail on Supabase's `auth` tables in a plain database image; load only the `public` tables, as done here.
23 of the 51 Staging subscriptions had already ended, so those restaurants are locked there now.

## 20. Razorpay test payment on Staging, 24 Dec 20:09: PARTIAL

The owner signed up as a new customer ("briyani"), chose Business monthly and paid through Razorpay's test bank page.

| Check | Result |
| --- | --- |
| Restaurants, plans, payments, owners and outlets created | PASS: exactly 1 of each |
| Amount | PASS: Rs 352.82 (Rs 299 + 18% GST) |
| Plan | PASS: active 24 Dec to 23 Jan, open until the end of that day in India |
| Setup opens after payment | PASS (owner's screenshot) |
| Razorpay's own message | **FAIL: none within 3 minutes.** The last one reached Staging on 18 Dec. The payment of 19 Dec got none either, so this began before this version |
| Declined payment | NOT TESTED |

Why it matters: the plan started because the customer's browser confirmed the payment. A new customer who closes the page right after
paying depends on Razorpay's message; the daily recovery only covers restaurants that already exist. The address itself answers and
refuses unsigned or wrongly signed messages.

**Cause, seen in the owner's Razorpay dashboard (24 Dec 21:58, only looked, nothing changed):**

| Webhook | State | Deliveries in the last 7 days |
| --- | --- | --- |
| Test, Staging | **Disabled**, last updated 19 Dec 17:30; 10 events, correct address | The latest 25, up to 20 Dec 10:46, all got error 400 |
| Live, www.restronexpos.com | Enabled, correct address, 9 events (`subscription.completed` is not among them) | 2 payments on 18 Dec; the latest 50 attempts, up to 19 Dec 19:41, all got error 400. None since |

The live version (`5a3e8a2`) answers 400 "Unable to resolve target tenant" when a correctly signed message is about someone who has no
restaurant yet, which is every new customer. That fits these refusals; Razorpay did not keep the reply text, so it is not proven for each one.
This branch starts the plan in that case. Razorpay probably switched the Staging webhook off itself after repeated failures (not confirmed);
the live one could go the same way.
The owner approved switching the Staging webhook back on (Test Mode); done 24 Dec 22:01 and shown as Enabled.
A Razorpay message accepted by this version on Staging: PASS, see 21. The two live payments of 18 Dec were Rs 1.18 each, from the same phone number as the owner's Staging test, so they look like the owner's own
trials (the owner has not confirmed). The live release of 24 Dec 21:58 (`7607e23`) still has the same gap.
Checked 25 Dec 08:20: no second test payment has reached Staging or Razorpay, in Test or Live Mode, since 24 Dec 20:09.

## 21. Razorpay's messages on Staging, 25 Dec 08:26 to 08:35: PASS

Paid by demo netbanking in Razorpay Test Mode, as made-up owners. The RestroNex page was closed before "Success" or "Failure" was
pressed, and no browser call reached RestroNex afterwards, so only Razorpay's own message could act.

| Check | Result |
| --- | --- |
| New customer pays and closes the page | PASS: one restaurant, one active plan, one payment, about 6 seconds later (`75a81d7` and `8e6059e`) |
| Both messages for one payment (`payment.captured`, `order.paid`) | PASS: both answered 200, counted once |
| Renewal with the page closed | PASS: same restaurant, end moved from 24 Jan to 23 Feb (30 days) |
| New customer's declined payment | **FAULT FOUND** in `75a81d7`: answered 400 six times. Fixed in `8e6059e`; Razorpay's next retry of the same message got 200. No plan started |
| Refund of a new customer's first payment | Fault found by reading the code (400, refund not recorded). Fixed in `8e6059e`; PASS in local tests, NOT TESTED with Razorpay |

A refused message is repeated and can end with Razorpay switching the webhook off, so these faults matter beyond one customer.
Money that came in for something of ours but cannot be matched is still refused, so that it stays visible.

Local suites on `8e6059e`: subscription lifecycle 31/31 (the 3 new ones failed before the fix), payments/checkout/QR 21/21 and money rules
33/33, webhooks/cron 22/22, phase 56 security 29/29, payment security and Razorpay subscription webhook passed; type check passed.
The browser suites were not repeated: only the webhook route changed.

Staging now runs `dpl_5fzg9USGbvwBMYrfxFc8GyZTrvwF` (`8e6059e`); go back to `dpl_4ydnXVVPE5cKCSBnNC3zzGGBQxit`. My 3 test restaurants and
5 made-up owners were deleted; "briyani" was kept. The live site (`7607e23`) has none of these fixes.

## 22. Combined with the live version, 25 Dec: `45f0ed7`

`45f0ed7` = live `e98e476` + this branch, merged without conflicts. Staging runs it as `dpl_ATMypV5SSTTSb2HoqSjyMkBMAU6c`
(go back: `dpl_5fzg9USGbvwBMYrfxFc8GyZTrvwF`). Not live, not pushed. Release steps: `LIVE-RELEASE-STEPS-45f0ed7.md`.

| Check | Result |
| --- | --- |
| Type check, build | PASS |
| Script suites | 76 of 92 pass. The other 16 failed in the round before the merge too; no new failure |
| Browser tests (local) | 122 tests: 118 pass, 0 fail, 4 skipped (speed measurements, only run on request) |
| Staging: test payment with the page closed | PASS |
| Staging: POS at 1100 px, cash sale with tax, Cancel on a served unpaid order, no Cancel on a paid bill | PASS, no server errors |

The first browser round had 46 failures, all "user quota exceeded": the Clerk test account allows 100 sign-ins and holds 93, mostly
leftovers of older tests. All 46 passed when run fewer at a time. Not tested: a real printer, real reminder emails, real money.
Local tests' sign-ins are copied by Clerk into Staging's user list; this morning's copies were deleted (51 restaurants, 86 orders,
3,465 users, the same as before).

## 23. `45f0ed7` is LIVE since 25 Dec, 09:33 IST

Details, checks and what was not checked: `LIVE-RELEASE-STEPS-45f0ed7.md`.
