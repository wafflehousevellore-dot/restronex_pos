# Release 3 (phone app) on Staging, 23 December 2026

**Result: installing, signing in and billing on phone screens work on Staging. Staff limits, new-owner sign-up and real devices were not tested on this version. Staging is very slow, and Production speed is not proven.**

| | |
|---|---|
| Deployed, with the owner's approval | `2aa72eb` to `restronex-staging`, `dpl_CLeAsQp3AWivt9sycGCLtqupuAHQ`, Ready, `dub1`, first attempt, 02:54 to 02:56 IST |
| Go back to | `dpl_9PzwvcuBU3Wpak1qJWeag8Wps7Q3` (release 2, `b88a262`) |
| Database, package or config changes from release 2 | None |
| Production | Unchanged: `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo`, health check 200 |

## Database pause

At first the Staging database was paused: the owner had approved that in the separate CraftAndCode website session. On the owner's yes it was restored at about 03:14 IST. All 79 tables still force their access rules, and the last bills made before the pause are there.

## Checks

| Check | Result |
|---|---|
| Signed-out checks | PASS: 10 at first; the health check and unknown QR code passed after the restore |
| Chrome accepts the site as installable (headless Chromium) | PASS |
| iPhone visitors get Add to Home Screen steps, no app-store links (emulated iPhone) | PASS |
| Installed app opens the dark sign-in at 320, 390 and 430 px, no sideways scrolling | PASS |
| Offline page on a public page; app pages not answered offline; only static files stored | PASS |
| Signed-in owner lands on phone Home; sales match the bills (Rs 1,019.59, 2 orders) | PASS |
| Phone Orders shows a guest's QR order as Running, with table and amount | PASS |
| Phone Stock badges: In Stock, Low, Critical, Out of Stock | PASS |
| Phone POS cash sale: Rs 398 + 18% = Rs 469.64, one order, one payment | PASS |
| Guest bill paid (by API), table freed | PASS |
| Owner sign-up, website sign-up and staff sign-in screens open at 390 px | PASS (screens only, nothing submitted) |
| Server errors logged after the restore | None |
| Manager limits and staff invitations | NOT REPEATED: passed on release 2, and no API route changed since |
| Creating a new owner account | NOT TESTED on this version |
| Offline billing pause and held bills while signed in | NOT TESTED on Staging (passes in local tests) |
| Installing on a real Android phone or iPhone | NOT TESTED |

The app's built-in browser pane refused to install the offline service worker ("unknown error when fetching the script"). Headless Chromium installed the same file without error, so this looks like a limit of the pane; it should be confirmed on a real phone.

## Speed on Staging

| Call | Time |
|---|---|
| Create and pay a cash sale | 14.3, 14.6 and 12.8 s |
| Pay a guest's bill | 15.2 s |
| Read orders | 5.5, 4.7 and 4.7 s |
| Health check | 0.2 to 0.7 s |

The likely cause is distance: Staging's servers are in Dublin and its database is in Mumbai, and each sale makes many database trips one after another. No order, payment or sign-in code on the server changed from release 2. Production would have its servers and database close together (Dublin and Ireland), so it should be much faster, **but sale speed has not been measured there.**

## Left on Staging

Five paid test bills made in this check. Four test ingredients were switched off. GST is 18% and every table is free.
