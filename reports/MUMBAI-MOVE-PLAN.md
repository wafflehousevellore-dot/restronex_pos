# Moving RestroNex to Mumbai

Prepared 26 December 2026. Nothing on the live site has been changed by this preparation.

## Why
The live site and its database are in Ireland. Every click travels from India to Ireland and back. The test site, already in Mumbai, opened the POS page in about 0.24 s; live takes about 0.5 s today. That is the figure to expect, not a promise: it will be measured after the move.

## Cost
Rs 0. The free database plan allows two active projects, so the test site's database must be paused first. It keeps its data and can be resumed within one year, once the old Ireland database has been paused.

## What moves
| Item | How |
|---|---|
| Database (24 MB) | Copied by script, then every table and access rule compared |
| File storage settings | Recreated by script |
| 15 old bill PDFs | Not copied: their orders were deleted. Copies stay in the backup |
| Website servers | One line in `vercel.json`: `dub1` (Dublin) to `bom1` (Mumbai) |
| Sign-in, Razorpay, web address, phone app | No change |

## Steps
| # | Step | Who |
|---|---|---|
| 1 | Pause the test site's database | Claude, after your yes |
| 2 | Create the new Mumbai project, "RESTRO NEX Mumbai" | Claude, after your yes |
| 3 | Copy and compare: `move.sh copy <new project>` | Claude |
| 4 | Set the app's database password and paste four values in Vercel | You |
| 5 | Build the new version without switching the live site, then test it | Claude |
| 6 | Stop using the POS for about 10 minutes; compare once more | You and Claude |
| 7 | Switch the live site, check it, measure the speed | Claude, after your yes |
| 8 | About a week later: pause the Ireland database, resume the test site | Claude, after your yes |

### Step 4 in detail
Never send the password or the secret key in chat.

**A. Set the password.** Open https://supabase.com/dashboard/project/mkzxuvfgwdkvzvgefnyt/sql/new and run this line with your own long password (at least 24 letters and numbers, no symbols):

```sql
alter role restronex_app_login with password 'YOUR-PASSWORD';
```

**B. Replace four values in Vercel.** Open https://vercel.com/wafflehousevellore-4547/restronex/settings/environment-variables and edit these for **Production only**. Do not press Redeploy afterwards.

| Name | New value |
|---|---|
| `DATABASE_URL` | `postgresql://restronex_app_login.mkzxuvfgwdkvzvgefnyt:YOUR-PASSWORD@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true` |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://mkzxuvfgwdkvzvgefnyt.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `sb_publishable_3pbQHqUEi1-37TdxgT35Kw_ZAYEeEwR` (public key, safe to show) |
| `SUPABASE_SERVICE_ROLE_KEY` | The secret key from https://supabase.com/dashboard/project/mkzxuvfgwdkvzvgefnyt/settings/api-keys |

The live site keeps using Ireland until a new version is built and switched on. After pasting, nobody should release any other version until the move is finished.

## Checks before the switch
- Same rows in every table, same 323 access rules, functions, indexes and constraints.
- The app's database login cannot bypass the access rules.
- On the unswitched build: health check, sign-in pages, server region is Mumbai, no server errors.
- On live after the switch: dashboard, POS, one test bill with its PDF, live updates, speed.

## Undo
Switch back to the version live today, `dpl_4bQjPpV62WgEbH81muS6RdgaN4W5`. It keeps its Ireland settings and database. Orders made in Mumbai after the switch would not be in Ireland, so decide on undo soon after the switch.

## Already tested
- A fresh copy of live was restored on this Mac and matched live exactly.
- The script refuses to write to the live database, the test database, or any project that is not empty.
- Loaded into the real Mumbai project (`mkzxuvfgwdkvzvgefnyt`) on 26 December: all rows and access rules match live. New Supabase projects give public visitors table rights that live does not; these were removed. Two coupon tables are now stricter than on live, which the app does not depend on.
- Live updates work on the new project.
