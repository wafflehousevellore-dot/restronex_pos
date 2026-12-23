# Staging acceptance report, 23 December 2026

**Result: the owner side works, with faults to fix. Staging is not fully accepted, because staff sign-in and staff permissions are not tested. Production: NO-GO.**

## What was tested
| | |
|---|---|
| Address | https://restronex-staging.vercel.app |
| Deployment | `dpl_AV6FRbD4mGyZyZDsik13qYJbrLVA` (`restronex-staging-eoibzgdcm-wafflehousevellore-4547.vercel.app`), Ready, Dublin |
| Version | `6ef5e4a`. All 70 source files that Vercel listed match it; the listing was cut short, so not every file was compared |
| Production | Unchanged: `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo` (`ab7f8b7`) |
| Go back to | `dpl_Ahwb4obU3Gj3YT9rdHMJb3QxwFx8` (`b720ecd`) |
| Signed in as | Owner of "Perf Test Kitchen (Staging)" |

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
| Layout | 17 signed-in screens at 390 wide: no sideways scrolling or error message. At 1440 wide, 8 were measured the same way and the 5 main ones plus Payments looked at |
| Server log | No errors or warnings in the last 50 minutes of testing |

Stock steps, the refund limits and the owner limits were sent directly to the server, not clicked through the screens.

## Failed
| # | Fault | Also in the live version's code? |
|---|---|---|
| 1 | **Payments page totals are wrong after a part refund.** It drops the whole bill and then takes off the refund as well. It shows ₹11,165.60; the right figure is ₹11,812.24. Day-end and the finance figures are right | Yes |
| 2 | **The rest of a part-refunded bill cannot be refunded on screen.** The button disappears and the row says "Settled". The server allows it | Yes |
| 3 | The Reports page always shows ₹0 refunds, so its net sales ignore them | Yes |
| 4 | Orders "Today" leaves out sales made between midnight and 5:30 am: 18 orders shown, 25 made. Fixed in `25bead2`, not deployed | Yes |
| 5 | F9 and F10 are printed on the Cash and UPI buttons but do not take payment | Yes (F9 checked) |
| 6 | "UPI QR" records the bill as paid by UPI but shows no QR to scan | Yes |
| 7 | POS "Recent Orders" empties when the page is reloaded. The Orders page has every bill | Yes |
| 8 | A vegetarian item loaded from a table's order shows the red non-veg mark in the POS cart | Yes |
| 9 | Offers start and end at 5:30 am instead of midnight. Read from the code, not tested; **not fixed by `25bead2`** | Not checked |
| 10 | The refund box is labelled "Paise / INR" but takes rupees | Not checked |
| 11 | Bill details do not show that part of the bill was refunded | Not checked |

## The two questions
- **Held orders showing zero:** no bills were lost. The automated test had failed to switch user, and was still looking at a restaurant whose held bills had just been paid. Zero was correct there. Holding works on Staging.
- **POS page error (React 418):** happens when the page header's code arrives after the sign-in service has loaded. Delaying that code gave the error 6 times out of 6; without the delay, 0 out of 5. The page redraws and stays usable. It is older than the redesign. Not fixed; a small fix is known but not tested. A similar error on the Super Admin permissions page was not investigated.

## Blocked
| Test | What it needs |
|---|---|
| Staff sign-in, staff screens and staff permissions | The test restaurant has no staff. The earlier test manager and cashier were deleted. The 22 December checks passed, but on an older version |
| Razorpay payment and refund | Razorpay test-mode access |
| Printing, scanner, Android and iPhone | Real devices |

## Skipped
- Saving a new GST rate: the test browser cannot answer "are you sure?". Cancelling correctly left it at 18%.
- Signing in as owner on this version: the browser was already signed in.
- Signed-in tablet layout, Safari and Firefox.
- Email sign-up; WhatsApp or SMS bills; selling after midnight on Staging; cancelling an order; a full refund.
- PDF invoices and reprints on this version.

## The date fix, `25bead2`
**Ready for Staging; not deployed.** It is built directly on the deployed version, and only two report files separate them. It has no database, setting or package changes. All 59 script suites, type check, lint and build passed. The full browser run passed 31 of 33; the two failures are the held-orders and page-error cases above, and both passed 3 out of 3 when rerun. It fixes fault 4 only.

## What still blocks Production
1. Staff sign-in and permissions tested on this version.
2. Faults 1 and 2 fixed and tested. Owners would see wrong money totals after any part refund.
3. A decision on faults 3 to 11. The offer dates (9) should be fixed before any restaurant runs offers.
4. `25bead2` approved, deployed to Staging and checked.
5. A Production backup restored and checked.
6. A Razorpay test-mode payment and refund.
7. Printing, scanner, Android and iPhone checked on real devices.
8. The owner's decision about the restaurant whose grace period ends on 26 December.
9. Approval for the exact release.

Until then: do not change any restaurant's GST rate on the live site, which also still prints the wrong time on receipts. Clerk sign-in on Staging uses development keys, so Production sign-in needs its own check.

## Left on Staging
Five new paid test bills (`5H6ZTY`, `HZYFJ5`, `YB6BBN`, `JVLSJ5`, `F9R2`), one ₹100 refund, a closed day for 23 December, test stock entries, one queued kitchen reprint and about 25 open kitchen tickets. Stock is back where it started and the test recipe is removed.

## Screenshots
In [screenshots](screenshots/): sign-in pages, dashboard, POS, orders, inventory and settings (desktop and phone), plus receipt, kitchen, refund, day-end, reports and QR ordering.
