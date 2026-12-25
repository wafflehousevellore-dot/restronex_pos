# Live release steps for `45f0ed7` (prepared 25 Dec 2026, NOT released)

`45f0ed7` = the live version `e98e476` (all its fixes) + `feat/production-readiness`. Merged without conflicts.
Nothing below was run on the live site or its database. Each step needs the owner's "Yes, go live" for this exact version.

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
   The first two have no extra days stored; live then assumes 7, the new version assumes none. Open decision for the owner: store the
   7 days for these two plans together with step 5, or let them end earlier. NOT done, not in the migration.
3. Choose a quiet hour (no open tills).
4. Full backup of the live database to `~/restronex-backups/`, restored into an empty local database, row counts compared.

## Release
5. Run `supabase/migrations/20261224120000_subscription_lifecycle.sql` on the live database. It only adds, waits 5 seconds at most for
   a lock, and undoes itself if it fails. The version now live keeps working after it.
6. Build from a clean folder of `45f0ed7` without switching traffic, check health and the public pages, then promote.
7. Check: health, sign-in, POS opens, plan page, no server errors, a Razorpay message answered 200.

## Way back
- App: `vercel promote dpl_AqU5MajppuArc7y6utmBHviJVuCL --yes`. The database change can stay.
- Only if ever needed: `reports/subscription-lifecycle-rollback.sql`, after the app is back.

## What owners and staff will notice
- Sales lock right after the plan's last day; data is kept, and paying opens the same restaurant.
- Voice button on the POS; reminders inside the app. No reminder emails until `RESEND_API_KEY` and `EMAIL_FROM` are set.
- A new daily job at 08:00 IST marks ended plans and saves reminders. It never deletes a restaurant.
