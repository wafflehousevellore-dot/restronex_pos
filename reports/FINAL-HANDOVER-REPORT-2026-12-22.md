# RestroNex final handover report, 22 December 2026

## 1. Decision

**NO-GO for Production today.** The software passes its local tests, and the hotfix is on Staging checked up to payment ([results](STAGING-CHECK-HOTFIX-2026-12-22.md)). Release 2 is there too, checked up to payment ([results](STAGING-CHECK-RELEASE-2-2026-12-22.md)). Release 3 has not been checked on Staging, nothing has been checked on a real phone or printer, and there is no fresh Production backup.

**GO for the owner's review** of this package and for the rest of the Staging check.

Only the hotfix was deployed, to Staging, with the owner's approval. Nothing was pushed or merged. No Production data, setting or database structure was changed, no real payment was made and no APK was published.

## 2. Releases and commits

| Order | Release | Branch | Commit |
|---|---|---|---|
| 1 | Security hotfix | `hotfix/security-followup` | `4467cf8d2b6d31930d2d6c074d901599d9bdce71` |
| 2 | Full candidate **with tonight's fixes** | `fix/handover-billing-and-access` | `b88a2629eda690224fd3ff6e1fb09c65a973189f` |
| 3 | Phone app (contains release 2) | `feature/pwa-mobile-app` | `2aa72ebc1ec5ef4d3367d89cb3fec29074509188` |
| | Live now | | `ab7f8b7`, `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo` |

**Release 2 is settled.** On 22 December the owner chose this version, with the fixes, instead of the older candidate `437bfd8`. That decides which version to release. **The owner chose `61dfd15` and later approved `083f6c5` for Staging. The Staging check and later tests found three more faults, fixed on top: `b88a262` is the version to release. The owner approved it for Staging, where it has been running since 23 December, 02:46.** Each push and deployment still needs its own approval.

## 3. What was fixed tonight

The first five are in the live code. They were found by reading the code and proven with tests that fail on the old code.

| Fault | Effect on a restaurant |
|---|---|
| Opening checkout for another plan and not paying hid the paid plan | The restaurant could be locked out |
| Staff could not take payment for a guest's QR order | They had to type it in again: food cooked twice, sale counted twice |
| Pages could not read the outlet list | Expenses, tokens and reservations could not be added, and the outlet menus were empty |
| Paid bills counted as open at day-end, and some refunds were subtracted twice | Day-end was refused or wrong |
| GST in exports was labelled with a fixed rate | The tax file could show the wrong rate |
| The GST rate could not be changed after sign-up | A wrong rate stayed wrong. Now in **Settings → GST on bills** |
| Refunds could exceed what was paid, and discounts were not checked against the person's role | Money could be lost |
| Two people clocking in together could erase one record | Wrong attendance |
| Adding staff without an invitation always failed; a withdrawn invitation link showed an error (found on Staging) | Staff could not be added that way |
| After a GST change, the POS showed a different amount from the one recorded for a table's unpaid order; PDFs and prints of old bills showed the new rate | Wrong cash collected; wrong rate on old bills |
| Sales before 10 am were missing from the dashboard's hourly graph | Empty mornings on the graph |

**Testing also caught two mistakes in tonight's own fixes. Both are corrected and tested:**
- Cancelling a restaurant's newest plan in Super Admin did not end its access if an older plan was still running.
- Inventory and Close the day opened on the newest outlet, not the one shown at the top of the screen.

Changed files, compared with the candidate: 63 files, 1698 lines added, 459 removed. No package, database, region or deployment setting changed. List them with `git diff --name-only 9ba684f b88a262`.

## 4. Test results

Counts come from each test's own summary, not its exit code.

| Check | Release 2, `b88a262` | Release 3, `2aa72eb` |
|---|---|---|
| Type check | PASS, 0 errors | PASS, 0 errors |
| Lint | PASS, 0 errors, 447 warnings | PASS, 0 errors, 440 warnings |
| Production build | PASS | PASS |
| Database, security and unit suites | 56 of 57 PASS, 1 BLOCKED | 58 of 59 PASS, 1 BLOCKED |
| Payment and money rules, part of the suites | 46 of 46 PASS | 46 of 46 PASS |
| Browser tests: desktop, phone and tablet Chrome | Every test has passed, **but not in one run**: 9 of 58 needed a rerun | Every test has passed, **but not in one run**: 19 of 91 needed a rerun |
| Load test and web speed profile | NOT TESTED | NOT TESTED |
| Firefox and Safari, first tries at sign-in and public pages | **3 of 6 FAIL** | **5 of 6 FAIL** |
| Real phones, printer and scanner | BLOCKED | BLOCKED |
| Razorpay test card, WhatsApp, Swiggy, Zomato | BLOCKED | BLOCKED |

- **Blocked suite:** `test-whatsapp-invoice` needs one particular Production restaurant. It stops at once but still reports success, so I do not count it.
- **Reruns:** the full Chrome run was made on `50db406` and `2d45fff`, while the Mac was overloaded and its network kept changing. Tests that failed were rerun, some two or three times, with fewer tests at once. The graph fix came after that run, so only its own tests and the reruns cover it.
- **One slow test:** adding expenses, tokens and bookings passed only when run alone with a 3-minute limit instead of 1. In earlier tries both servers stalled at the same moment, which points to the shared test computer.
- **Open question:** a page sometimes reports that it differs from what the server sent (React error 418). It appeared four times, on four different pages, once during a rerun. Each page passed on a later try. The cause is not known.
- **Firefox and Safari:** in Safari, every failure is Clerk's bot-protection check being blocked by the browser. In Firefox they are mostly cancelled requests, and once a page script did not load. Not resolved.
- **Runs I threw away:** three earlier browser runs do not count. One lost its connection, one used a build without the sign-in key, and one filled Clerk's limit of 100 test users. The last also showed the wrong-outlet fault described above.
- The hotfix was not changed tonight. It was built again and its suites repeated: 45 of 46 passed, 1 blocked. Its earlier browser result stands: 44 of 51 browser tests passed. The seven failures are older faults that are also in the live site.

## 5. Production, checked by reading only

| Check | Result |
|---|---|
| Vercel project and live version | `restronex`, still on `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo` |
| Supabase project | `lyazkknncizzhqzamqmd`, Ireland, healthy |
| Row-level security | On and forced for all 79 tables. The app's database user cannot bypass it. The same is true on Staging |
| Supabase security advisor | No warnings |
| Migrations | None waiting. The seven oldest files in the project are not in Supabase's migration list, so **do not run an automatic "push all migrations"**: it would try to run them again |
| Database proposals | Two, still not applied |
| Errors, last 7 days | Saved WhatsApp credentials that can no longer be read (last on 20 Dec): enter them again when WhatsApp is set up. Otherwise only a library warning and two rejected calls to the sign-in webhook |

### Needs your attention
1. **GST:** only one of the six restaurants is set to 5%. Two are set to 18%, and three have no saved rate, so bills use 18%. The usual restaurant rate is 5%. Ask each restaurant to check with its accountant. I changed no rates.
2. **Test orders in live data:** one restaurant has 544 unpaid QR orders worth ₹92,124. Of these, 540 arrived within 90 minutes on 17 November with one phone number, so they are almost certainly a test. They distort that restaurant's reports. I deleted nothing.
3. **26 December:** one restaurant's plan ended on 19 December and its grace period ends on the 26th. After that it cannot sell. Contact it before then.

### Speed
Going from Home to POS, measured on this Mac with the live site's database distance (80 ms) simulated:

| Version | Median | Slowest 5% |
|---|---|---|
| Live code (earlier today) | 3.37 s | 3.38 s |
| Candidate without tonight's fixes | 2.35 s | 2.36 s |
| **Release 2, with the fixes** | **2.35 s** | **2.36 s** |

Tonight's fixes do not slow it down: 20 rounds each, side by side, 25 database messages in both. With the database nearby, the candidate took 0.85 seconds earlier today. Release 2 moves the servers next to the database, but **the one-second target is not proven in Production**.

## 6. Deploying, backing up and rolling back

Use section 8 of [the readiness report](RELEASE-READINESS-REPORT-2026-12-22.md). It has the exact commands and checks. It already names the release 2 commit from section 2.

Every release needs these, in order:
1. A backup, restored to a test database with matching counts: [backup runbook](BACKUP-AND-RESTORE-RUNBOOK.md). The database is on the free plan, so there are no automatic backups.
2. Staging, checked while signed in.
3. A Production build that is not live yet.
4. Go live, then the checks in step 4 of the readiness report.

| If this release fails | Go back to |
|---|---|
| 1. Hotfix | `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo` |
| 2. Candidate with fixes | The hotfix's deployment |
| 3. Phone app | Release 2's deployment |

No release needs a database change, so rolling back does not touch data. **Never go back to `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb` or older:** that reopens the account takeover fault.

## 7. What blocks the release

| Blocker | Who |
|---|---|
| Uploads: **cleared.** The hotfix reached Staging on the first attempt at 22:24 | Done |
| Production backup, restored to a test database. The procedure itself was tested on made-up data and corrected | Owner |
| Staging: the hotfix is checked, up to payment. Release 2, `b88a262`, is checked up to payment. Release 3, `2aa72eb`, is checked for phone screens and billing. [Hotfix](STAGING-CHECK-HOTFIX-2026-12-22.md), [release 2](STAGING-CHECK-RELEASE-2-2026-12-22.md) | Done 23 December, with gaps ([results](STAGING-CHECK-RELEASE-3-2026-12-23.md)) |
| Razorpay payment with a test card | Owner's test account |
| EC58B printer, barcode scanner, Android phone and iPhone | Owner: real devices |
| WhatsApp, Swiggy and Zomato | Provider approval. These do not block the rest |
| Approval for each release | Owner |

## 8. Security

All 19 security fixes are in releases 1, 2 and 3, and each is covered by a test. An earlier report said 21, which was a count of files. On the live site, 3 are complete, 3 partial and **13 missing**, so the hotfix should go first. The two versions of `auth.ts` apply the same security rule. In release 2, someone banned in Clerk may keep access for about a minute.

Tonight's review also covered payments, refunds, webhooks, tenant separation and staff permissions. Known gaps are listed in [the handover package](../handover/README.md).
