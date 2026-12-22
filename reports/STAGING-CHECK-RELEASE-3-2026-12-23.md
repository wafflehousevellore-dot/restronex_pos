# Release 3 (phone app) on Staging, 23 December 2026

**Result: deployed, but only partly checked. The Staging database is paused, so nothing that needs sign-in could be tested.**

| | |
|---|---|
| Deployed, with the owner's approval | `2aa72eb` to `restronex-staging`, `dpl_CLeAsQp3AWivt9sycGCLtqupuAHQ`, Ready, `dub1`, first attempt, 02:54 to 02:56 IST |
| Go back to | `dpl_9PzwvcuBU3Wpak1qJWeag8Wps7Q3` (release 2, `b88a262`) |
| Database, package or config changes from release 2 | None |
| Production | Unchanged: `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo`, health check 200 |

## Why the database is down

The Supabase project `restronex-staging` is `INACTIVE` (paused). The owner approved the pause in the separate CraftAndCode website session, to free a place on the free plan. It is not caused by this release: the database last answered at about 02:50 IST, before the deployment. It has not been restored; that needs the owner's yes.

## Checks

| Check | Result |
|---|---|
| Signed-out checks | 10 of 12 PASS |
| Health check | FAIL: 503, database paused |
| Unknown table QR code | FAIL: 500 instead of 404, database paused |
| Chrome accepts the site as installable (headless Chromium) | PASS |
| iPhone visitors get Add to Home Screen steps, no app-store links (emulated iPhone) | PASS |
| Installed app opens the dark sign-in at 320, 390 and 430 px, no sideways scrolling | PASS |
| Offline page on a public page; app pages not answered offline | PASS |
| Only static files are stored on the device | PASS |
| Phone Home, POS, Orders and Stock when signed in | BLOCKED: database paused |
| POS billing, staff and manager limits, new-owner sign-up | BLOCKED: database paused |
| Installing on a real Android phone or iPhone | NOT TESTED |
