# Live release steps for `45f0ed7` (LIVE since 25 Dec 2026, 09:33 IST)

`45f0ed7` = the live version `e98e476` (all its fixes) + `feat/production-readiness`. Merged without conflicts.
The plan is below; what actually happened is at the end.

## Before
1. Confirm live is still `dpl_AqU5MajppuArc7y6utmBHviJVuCL` (`e98e476`). If not, merge again and test again.
2. Live plans, read 25 Dec 09:22 IST in a read-only transaction (nothing changed). Read them again just before the release.

   | Restaurant | Paid until | Sales stop, live version | Sales stop, new version |
   | --- | --- | --- | --- |
   | AJAY's Organization (Business) | 19 Dec 13:02 | 26 Dec 13:02 | **at the release** |
   | Maruthi's Organization (Growth) | 4 Jan 15:23 | 11 Jan 15:23 | **4 Jan, midnight** |
   | Trattoria Italia (test name) | 31 Dec 00:27 | 7 Jan 00:27 | 7 Jan 00:27 |
   | WAFFLE PLUM HOUSE (Business and Growth) | 17 Jan 20:49 / 20:56 | 24 Jan 20:49 / 20:56 | the same |

   Two more (Insights Test Cafe, Restro KDS org_alpha) are test names with no plan at all.
   The first two have no extra days stored; live then assumes 7, the new version assumes none. The owner decided on 25 Dec to keep
   the 7 days for these two: step 5b. With it, both stop at the same minute as in the live column.
3. Choose a quiet hour (no open tills).
4. Full backup of the live database to `~/restronex-backups/`, restored into an empty local database, row counts compared.

## Release
5. Run `supabase/migrations/20261224120000_subscription_lifecycle.sql` on the live database. It only adds, waits 5 seconds at most for
   a lock, and undoes itself if it fails. The version now live keeps working after it.
   **5b.** Then run `reports/keep-seven-extra-days.sql`, before the new app version. Expected: "plans changed: 2" (fewer if one was renewed
   first). It touches only those two restaurants, can run twice, and refuses if more than 2 plans match.
   Tested 25 Dec on a local copy of the live plan dates with both versions' own code: same cut-off as live to the minute, other plans
   unchanged, and the live version behaves the same after it. NOT run on the live database.
6. Build from a clean folder of `45f0ed7` without switching traffic, check health and the public pages, then promote.
7. Check: health, sign-in, POS opens, plan page, no server errors, a Razorpay message answered 200.

## Way back
- App: `vercel promote dpl_AqU5MajppuArc7y6utmBHviJVuCL --yes`. The database change can stay.
- Only if ever needed: `reports/subscription-lifecycle-rollback.sql`, after the app is back.

## What owners and staff will notice
- Sales lock right after the plan's last day; data is kept, and paying opens the same restaurant.
- Voice button on the POS; reminders inside the app. No reminder emails until `RESEND_API_KEY` and `EMAIL_FROM` are set.
- A new daily job at 08:00 IST marks ended plans and saves reminders. It never deletes a restaurant.

## What happened, 25 Dec 2026 (owner: "Yes, go live")

- Before: live was `e98e476`; the last order was 13 hours old.
- Backup `~/restronex-backups/20261225-pre-45f0ed7`, checksums OK. Restored locally: 79 of 79 tables with the same row counts as live (3,484
  rows). Not restored: Supabase's own file list (139 entries; the local image has an older layout). The uploaded files themselves were
  not copied. Dumps must run one at a time: they share one temporary login.
- Both database changes were rehearsed on that copy, then run on live from the same files (about 09:32). Afterwards live and the copy had the
  same columns, indexes, policies (320), protected tables (81) and plans. Exactly 2 plans got their 7 days. App permissions checked.
  The change is not listed in `supabase_migrations`; running it again is harmless.
- `dpl_SKsQuCEV114pP4FWguEzb7LmtkXQ` (dub1), folder `release-live-45f0ed7`. 11 of 11 addresses as expected before and after the switch;
  both domains point to it; health OK; live sign-in key; a forged Razorpay message is refused (401).
- Signed in as WAFFLE PLUM HOUSE, looking only: POS with the voice button, plan page, orders, dashboard. No server errors or warnings in the
  first minutes. 642 orders and their total unchanged.
- NOT checked on live: a sale, a payment, a real Razorpay message, the first run of the daily job (26 Dec, 08:00 IST), a printer, emails.
- Way back: `vercel promote dpl_AqU5MajppuArc7y6utmBHviJVuCL --yes`.
