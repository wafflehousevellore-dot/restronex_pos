# Staging acceptance report, 23 December 2026

**Result: owner and staff work. `756d493`, now on Staging, fixes every fault below. Production: NO-GO.**

The tables below describe `6ef5e4a`. For the new version see "Fixes, now on Staging".

## What was tested
| | |
|---|---|
| Address | https://restronex-staging.vercel.app |
| Deployment | `dpl_AV6FRbD4mGyZyZDsik13qYJbrLVA` (`restronex-staging-eoibzgdcm-wafflehousevellore-4547.vercel.app`), Ready, Dublin |
| Version | `6ef5e4a`. All 70 source files that Vercel listed match it; the listing was cut short, so not every file was compared |
| Production | Unchanged: `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo` (`ab7f8b7`) |
| Go back to | `dpl_Ahwb4obU3Gj3YT9rdHMJb3QxwFx8` (`b720ecd`) |
| Signed in as | Owner of "Perf Test Kitchen (Staging)", then a temporary manager and cashier there |

Nothing was deployed, merged or pushed. No other tests were running.

## Passed
| Area | Evidence |
|---|---|
| Signed out | 13 private data addresses refuse (401); POS and Settings send you to sign in |
| Dashboard | ₹10,070.19 and 25 orders, matching the bills; the chart draws |
| POS and checkout | Cash ₹646.64, card ₹116.82, UPI ₹116.82, cash and UPI split ₹470.82. Each took 10 to 12 seconds |
| Held orders | Hold, count of 1 in POS and Orders, survives a reload, resumes with table and items |
| Receipts | Items, 9% + 9% GST, total and Indian time are right on screen |
| Orders | List and bill details are right on desktop and phone |
| Kitchen screen | New ticket, accept, cook, ready, clear. A dropped connection was reported and the ticket kept |
| QR ordering | Guest orders on a phone, pays at the counter: ₹116.82, table occupied, ticket in the kitchen, paid in POS, table freed, stock used once. A made-up QR gives 404 |
| Stock | Add, waste and sale use are each recorded; wasting more than is in stock is refused |
| Refund | ₹100 part refund recorded; too large and zero refunds refused |
| Day-end | 25 bills, ₹10,070.19 sales, ₹100 refund, ₹9,687.19 expected. A planned ₹10 shortage shows as -₹10.00 |
| Owner limits | Super Admin data (403), another restaurant's data (403) and the Super Admin page refused |
| Manager | Staff dashboard, POS, orders, kitchen, tables, stock and profile open. Can edit a cashier's job title. 8 forbidden actions refused: making themself owner, giving themself refund rights, editing or adding an owner, removing staff, refunding, changing payment settings, adding an outlet. Financial figures and Super Admin data also refused |
| Cashier | A ₹529.82 cash sale with receipt (`KBJORK`, 9.7 seconds). 14 forbidden actions refused, including refunds, closing the day, stock, GST and menu changes. Kitchen and stock pages say "Access Restricted" |
| Suspended cashier | Locked out at once: every request refused, sent back to sign in, no takings shown |
| Staff layout | Dashboard, POS and orders fit a phone for both roles |
| Layout | 17 signed-in screens at 390 wide: no sideways scrolling or error message. At 1440 wide, 8 were measured the same way and the 5 main ones plus Payments looked at |
| Server log | No errors or warnings in the last 50 minutes of testing |

Stock steps, the refund limits and the owner, manager and cashier limits were sent directly to the server, not clicked through the screens.

## Failed
| # | Fault | Also in the live version's code? |
|---|---|---|
| 1 | **Payments page totals are wrong after a part refund.** It drops the whole bill and then takes off the refund as well. It shows ₹11,165.60; the right figure is ₹11,812.24. Day-end and the finance figures are right | Yes |
| 2 | **The rest of a part-refunded bill cannot be refunded on screen.** The button disappears and the row says "Settled". The server allows it | Yes |
| 3 | The Reports page always shows ₹0 refunds, so its net sales ignore them | Yes |
| 4 | Orders "Today" leaves out sales made between midnight and 5:30 am: 18 orders shown, 25 made. Fixed in `25bead2`, not deployed | Yes |
| 5 | F9 and F10 are printed on the Cash and UPI buttons but do not take payment | Yes |
| 6 | "UPI QR" records the bill as paid by UPI but shows no QR to scan | Yes |
| 7 | POS "Recent Orders" empties when the page is reloaded. The Orders page has every bill | Yes |
| 8 | A vegetarian item loaded from a table's order shows the red non-veg mark in the POS cart | Yes |
| 9 | Offers start and end at 5:30 am instead of midnight. Read from the code, not tested; **not fixed by `25bead2`** | Yes |
| 10 | The refund box is labelled "Paise / INR" but takes rupees | Yes |
| 11 | Bill details do not show that part of the bill was refunded | Yes |
| 12 | **A cashier can see all takings.** Opening `/app/dashboard` or `/app/payments` shows the day's revenue and every payment, although the server refuses cashiers the reports. They also see "Issue Refund" and "Close today"; using those is refused | Yes |
| 13 | The staff menu shows only Dashboard, Notifications and My Profile. POS, Orders, Kitchen, Tables and Inventory are missing for managers and cashiers, on desktop and phone. Dashboard cards lead to some of them; Orders has no card | Yes |
| 14 | The kitchen screen says "All Clear" for up to 2 seconds while tickets are still loading | Yes |
| 15 | The Outlets page leaves out a bill while its order is "in progress" in the kitchen, even if it is paid. Seen on Staging: one ₹175.82 bill moved to that state and outlet sales fell from ₹12,442.06 to ₹12,266.24. Payments stayed right | Yes |
| 16 | **Offers cannot be used on a bill.** The POS has no box to enter an offer code, so offers a restaurant creates have no effect at billing. Read from the code | Yes |
| 17 | Every restaurant starts with three active sample offers it did not create (WELCOME100, ROYAL20, COMEBACK15), showing made-up redemption counts | Yes |
| 18 | **Campaigns say "sent" but nothing is sent.** Pressing Dispatch wrote delivery records and an invented 85% read rate without contacting WhatsApp. Three sample campaigns had made-up figures too | Not checked |
| 19 | Reprinting from POS when no printer takes the job printed a made-up bill: no tax, always "CASH", averaged prices | Not checked |
| 20 | A restaurant with no reviews shows "100% CSAT" and 5.0 stars | Not checked |
| 21 | The page error (React 418) described below | Yes |
| 22 | **Guests could not leave feedback.** The copied link went to a "demo-table" that does not exist. The guest page never sent the bill's code, so the server refused it, and the page still said "Feedback recorded" | Not checked |
| 23 | Google review links were never saved, and guests were sent to the general Google Maps page | Not checked |

## The two questions
- **Held orders showing zero:** no bills were lost. The automated test had failed to switch user, and was still looking at a restaurant whose held bills had just been paid. Zero was correct there. Holding works on Staging.
- **POS page error (React 418):** happens when the page header's code arrives after the sign-in service has loaded. Delaying that code gave the error 6 times out of 6; without the delay, 0 out of 5. The page redraws and stays usable. It is older than the redesign. Fixed on this Mac (fault 21). A similar error on the Super Admin permissions page was not investigated.

## Blocked
| Test | What it needs |
|---|---|
| Razorpay payment and refund | Razorpay test-mode access |
| Printing, scanner, Android and iPhone | Real devices |

## Skipped
- Saving a new GST rate: the test browser cannot answer "are you sure?". Cancelling correctly left it at 18%.
- Typing an email and code into the staff sign-in form. The test staff signed in with one-time links. Opening such a link on the staff sign-in page itself did not sign them in; it worked on the standard page.
- Deleting a stock item as manager: the request was rejected for a missing detail, so the permission itself was not reached. The cashier was refused.
- Kitchen staff, waiter, stock manager and accountant roles, and email invitations.
- Signing in as owner on this version: the browser was already signed in.
- Signed-in tablet layout, Safari and Firefox.
- Email sign-up; WhatsApp or SMS bills; selling after midnight on Staging; cancelling an order; a full refund.
- PDF invoices and reprints on this version.

## The date fix, `25bead2`
**Ready for Staging; not deployed.** It is built directly on the deployed version, and only two report files separate them. It has no database, setting or package changes. All 59 script suites, type check, lint and build passed. The full browser run passed 31 of 33; the two failures are the held-orders and page-error cases above, and both passed 3 out of 3 when rerun. It fixes fault 4 only.

## Fixes, now on Staging
`b228266` (branch `fix/staff-access-refunds`, which includes `25bead2`) was deployed with approval on 23 December, 17:25 IST: `dpl_ACKoStmmPXtyTRzoJRVRPuCckiri`, Dublin. To go back: `dpl_AV6FRbD4mGyZyZDsik13qYJbrLVA` (`6ef5e4a`). No database, package or settings change. The live site is unchanged and still has these faults.

| Checked on Staging as owner | Result |
|---|---|
| Net revenue with the ₹100 part refund | Was ₹11,695.42 over 30 payments; now ₹12,342.06 over 31, exactly as worked out beforehand. The methods add up to it |
| Refunding the rest of that bill | Button is back and offers ₹546.64. Cancelled without refunding |
| "Today" (fault 4) | 26 bills for 23 December and 4 for 22 December, matching the bills. 7 of them, made between midnight and 5:30 am, were missing from Today before |
| Pages | 20 owner and staff pages open |
| Signed out | 10 private data addresses refuse (401); owner pages send you to sign in |
| Server logs | No errors or warnings after the deployment |

| Checked on Staging as temporary staff | Result |
|---|---|
| Cashier and takings | Dashboard and Payments send them to the staff dashboard; payment figures refused (403); outlet sales totals show 0 |
| Cashier menu | Dashboard, POS Billing, Live Orders, Tables & Floor, Notifications, My Profile. All open, on desktop and phone |
| Manager | Still sees the takings (₹12,342.06 net). The menu adds Kitchen and Inventory. All open, on desktop and phone |
| Afterwards | Both accounts removed from the restaurant and their sign-ins deleted; only the owner is left |

| Fault | Now |
|---|---|
| 1 | Net revenue falls by exactly the amount refunded, and the payment methods add up to it |
| 2 | "Issue Refund" stays until the whole payment is refunded, and offers only what is left |
| 12 | Dashboard and Payments send staff who may not see reports to the staff dashboard, and the server refuses them the figures. Outlet sales totals, which any staff member could request, are hidden too |
| 13 | The menu shows every screen the person's role allows, on desktop and phone |

Who sees takings: owners, Head Office, managers, stock managers and accountants, because their roles include "View Analytics". Cashiers, waiters and kitchen staff do not. Someone given only the refund right sees the payment list without totals. A manager tied to one outlet saw only that outlet's takings.

Tested on this Mac: 59 of 59 test suites and all 92 browser tests (desktop, tablet and phone sizes) passed, plus types, lint and the build. The new database checks fail on the old code and pass on the new. Some runs first failed: three suites on test setup, and browser tests while the Mac was overloaded and its internet connection kept dropping. All passed when rerun in normal conditions. One of them (expenses, tokens and reservations) needed a 3-minute limit instead of its usual 1 minute, with the same checks. Not tested: an online (Razorpay) refund.

## Second set of fixes, now on Staging
`6995016` (fixes in `0e6d2d9`) was deployed with approval on 23 December, 19:58 IST: `dpl_BCkD5M4J1VF5W8b9xuc1nLvGWtyK`, Dublin. To go back: `dpl_ACKoStmmPXtyTRzoJRVRPuCckiri` (`b228266`). No database, package or settings change. The live site is unchanged.

| Checked on Staging as owner | Result |
|---|---|
| Offer for today only, saved by the old version | The server said "expired" before the deployment and accepts it now, without saving it again |
| Offer for yesterday, for tomorrow, for today | Expired; not yet active; accepted |
| Offers screen | Shows and reopens with the chosen date. The test offer was deleted |
| Outlet sales | Was ₹12,266.24 over 29 bills; now ₹12,442.06 over 30, matching the bills and Payments |
| Pages, signed-out visitors, logs | 16 pages open; 11 private data addresses refuse; no errors or warnings |

| Fault | Now |
|---|---|
| 9 | It was worse than listed: an offer stopped at 5:30 am **on its last day**, so it lost most of that day. Both chosen days now count in full, by the restaurant's clock. Offers saved earlier are corrected when read |
| 15 | Outlet sales count every bill that is not cancelled, as Reports and the dashboard do |

Tests: types, lint, build and 59 of 59 suites passed. The new database checks fail on the old code and pass on the new. All 93 browser tests passed, but not in one run:
- 29 first failed because the test sign-in service was full (100 users). All 29 passed after removing 12 of our own test accounts.
- One of them (tables-qr, restaurants kept apart) failed twice more in its setup, when the sign-in service answered slowly, and passed once. It is unreliable and may fail again.
- The first build crashed on a damaged build cache; a clean build passed.

## Fault 14, now on Staging
`756d493` was deployed with approval on 24 December, 09:16 IST: `dpl_CcgWG4mPimyzuNKrDnM242DQ8E3J`, Dublin. To go back: `dpl_4Shqpke9NG4Q2dh9XuBx5vcevc2b` (`1aa97db`). The live site is unchanged.

Checked there as owner: "Loading orders…" showed for 5 seconds, then 29 waiting orders. A search that matches nothing says 29 orders are hidden. A failed load, faked in the test browser, says orders could not be loaded, and the orders came back afterwards. Signed out, 12 private addresses refuse (401) and 4 owner pages send you to sign in. No server errors or warnings.

 The kitchen screen says "All Clear" only when the orders loaded and there are none. Before, it also said so while loading, **when orders could not be loaded**, and when a search or filter hid them. It now says which of these it is.

The new test fails on `1aa97db` and passes on `756d493`. Full checks on `756d493`: types and build pass, 59 of 59 suites, and 98 of 98 browser tests (75 desktop, 12 tablet, 11 phone). Four optional speed tests were not run.

## Third set, now on Staging
`1aa97db` was deployed with approval on 23 December, 22:57 IST: `dpl_4Shqpke9NG4Q2dh9XuBx5vcevc2b`, Dublin. To go back: `dpl_BCkD5M4J1VF5W8b9xuc1nLvGWtyK` (`6995016`). No database, package or settings change. The live site is unchanged.

| Checked on Staging as owner, on a phone-size screen | Result |
|---|---|
| Reports | ₹12,442 gross, ₹100 refunded, ₹10,525 net; the two days add up to it |
| Offer | A temporary ₹50 offer made a ₹99 item ₹57.82 with tax, and counted one use. Offer deleted. No sample offers left |
| F10 and Escape | Opens the UPI window and closes it without making a bill. No UPI ID is saved there, so it says no QR can be shown |
| F9 | Took the cash and made bill `A2F1V6` in about 11 seconds |
| Recent Orders after a reload | Lists the new bill and 26 others from today; took about 6 seconds |
| Guest rating | The bill has the "Rate your visit" button. One rating saved and shown to the owner; a second was refused |
| Campaigns | Sending is refused with "No message was sent" |
| Signed out | 12 private data addresses refuse (401); owner pages send you to sign in |
| Server logs | No errors or warnings |

Checked only on this Mac, not on Staging: the QR picture itself, reprints without a printer, the vegetarian mark, refund details on a bill, and the page error. The rating and the campaign request were sent directly to the server, not clicked.

| Fault | Now |
|---|---|
| 16, 17 | The till takes an offer code. The server works out the amount, checks limits, customer group and points, and counts one use per bill. Sample offers are gone |
| 3 | Reports take refunds off net sales, profit, and the daily and outlet rows. GST stays as billed |
| 11 | Bill details show what was refunded and what is left |
| 10 | The refund box says rupees |
| 5 | F9 takes cash and F10 opens the UPI window. Pressing twice makes one bill |
| 6 | UPI shows a QR for the exact amount. The bill is saved only after staff press "Payment received" |
| 7, 19 | Recent Orders loads today's last 30 orders, and a reprint uses the saved bill |
| 8 | A table's vegetarian item keeps its green mark |
| 18 | Campaigns can only be saved as drafts, and the page says so. The server refuses to send and records nothing |
| 20 | Shows "No reviews yet" |
| 22 | Paid digital bills have a "Rate your visit" button. Each bill can be rated once, and "recorded" shows only when it was saved. The owner's button copies the last paid bill's link |
| 23 | The Google promises are removed and the feature is marked as planned |
| 21 | The old build gives the error on both pages tested; the new one on neither |

Limits to know about:
- "Payment received" relies on staff checking their UPI app. The till cannot see the bank.
- The UPI part of a split bill shows no QR.
- A cancelled or refunded bill does not give an offer use back. A held bill drops its offer and tells the cashier to apply it again.
- An offer's stored "uses per customer" limit is not enforced; owners cannot see or set it.
- False delivery records written by old campaigns stay in the database.
- Real campaign sending needs message templates approved by Meta. The public feature pages still mention campaigns.

Tests on the final version: types and build passed, lint has no errors, 59 of 59 suites passed, and all 97 browser tests (desktop, tablet and phone sizes) passed in one run. Two earlier full runs were stopped: the test sign-in service had reached its 100-user limit, and another project's tests were overloading the Mac. Not tested: real UPI payments, real printers and phones, an online (Razorpay) refund.

## What still blocks Production
1. The steps in the [live release plan](../LIVE-RELEASE-PLAN-2026-12-24.md).
2. A Production backup restored and checked.
3. A Razorpay test-mode payment and refund.
4. Printing, scanner, Android and iPhone checked on real devices.
5. The owner's decision about the restaurant whose grace period ends on 26 December.
6. Approval for the exact release.

Until then: do not change any restaurant's GST rate on the live site, which also still prints the wrong time on receipts. Clerk sign-in on Staging uses development keys, so Production sign-in needs its own check.

## Left on Staging
Seven new paid test bills (`5H6ZTY`, `HZYFJ5`, `YB6BBN`, `JVLSJ5`, `F9R2`, `KBJORK`, `A2F1V6`; the last two were made after the day was closed), one 5-star test rating, one ₹100 refund, a closed day for 23 December, test stock entries, one queued kitchen reprint and 29 open kitchen tickets. Both test staff were removed from the restaurant and their sign-ins deleted; their names stay in the history. Stock is back where it started and the test recipe is removed.

## Screenshots
In [screenshots](screenshots/): sign-in pages, dashboard, POS, orders, inventory and settings (desktop and phone), plus receipt, kitchen, refund, day-end, reports, QR ordering and the staff screens.
