# Sale speed, 23 December 2026

Branch `perf/sale-speed`, based on `e40db94` (release 3). Not pushed or merged. On Staging since 09:36 IST, 23 December (`45fdadf`, `dpl_4P9eMgPNhhs735MqsB2GjC9pj7dc`, Dublin). To go back: `dpl_CLeAsQp3AWivt9sycGCLtqupuAHQ` (`2aa72eb`).
The source change also applies cleanly to release 2 (`b88a262`).

## Cause

One cash sale made 95 trips to the database, one after another, so the wait is roughly trips x distance.

## Changes

1. The invoice PDF is stored after the reply is sent. If the customer gave a phone number it is still made first, because the message needs it. Until it is stored, the invoice link builds the PDF on demand.
2. The print job is prepared and handed over in one transaction instead of three.
3. Recipe stock is locked, updated and written to the ledger in one batch per order instead of four trips per ingredient. Same rules and rounding.
4. The outlet check and the subscription check run side by side when the connection pool allows it.

No database migration, settings change or new package.

## Measured on this Mac (local database, distance simulated)

Median time until the cashier gets the reply:

| Case | Trips before | Trips after | 2 ms before | 2 ms after | 80 ms before | 80 ms after | 130 ms before | 130 ms after |
|---|---|---|---|---|---|---|---|---|
| Cash sale | 95 | 69 | 458 / 477 ms | 266 / 277 ms | 8.1 s | 5.8 s | 13.2 s | 9.2 s |
| Sale with 3 ingredients | 108 | 73 | 495 / 493 ms | 285 / 289 ms | 9.4 s | 6.2 s | 15.3 s | 9.9 s |
| Table sale | 98 | 72 | 454 / 468 ms | 287 / 283 ms | 8.5 s | 6.6 s | 14.0 s | 9.6 s |
| Guest bill | 98 | 72 | 526 ms | 287 ms | 8.4 s | 6.0 s | not recorded | 9.5 s |
| Read orders (not changed) | 37 | 37 | 141 ms | 150 ms | 3.1 s | 3.2 s | not recorded | 5.0 s |

- 2 ms stands for a server next to its database, 80 ms for the live site today (US server, Ireland database), 130 ms for Staging (Dublin server, Mumbai database).
- The 2 ms columns are old and new code run at the same time, twice with ports swapped (15 rounds each). The guest bill has one complete pair. "Read orders, before" is from the earlier quiet run, because its paired run was disturbed by load.
- The 80 and 130 ms columns were run at different times (5 rounds each) with other work on the Mac.
- File storage upload is not included, because it is not configured locally.

## Tests

- 59 of 59 script suites pass. 55 passed in the first full run; the other four:
  - `test-payment-security` failed because its stand-in database did not know the new batch call. The call was added to the stand-in; no check was removed.
  - `test-dashboard-counters-rls` and `test-clerk-identity-linking-rls` could not start because leftover Postgres servers held their ports. They pass on other ports.
  - `test-mobile-ux-perf` needs the mobile app's packages, which this worktree lacks. It passes with them linked.
- Stock suite: 27 checks, including new ones for a shared ingredient, 10 orders at once, and another restaurant's ingredient.
- 36 of 36 browser tests pass (billing, printing, stock, pricing, payments, kitchen, tables, staff, reports, dashboard). Six timed out in the first run while the Mac was overloaded (load up to 60) and passed when rerun.
- During that overload one after-reply PDF save timed out. The error was logged and the sale was not affected.

## Staging check, 23 December, about 10:05 IST

| Case | Earlier versions | `45fdadf` |
|---|---|---|
| Cash sale | 14.3 / 14.6 / 12.8 s | 9.4 / 8.4 / 9.4 s |
| Sale with 3 ingredients | not measured | 9.7 / 8.8 s |
| Table sale | not measured | 9.0 s |
| Pay a guest's bill | 15.2 s | 9.2 s |
| Read orders (not changed) | 5.5 / 4.7 / 4.7 s | 5.1 / 4.7 s |

Staging's database is in Mumbai and the app is in Dublin, so these stay slow whatever the code does.

- Pass: 12 of 12 signed-out checks.
- Pass: 10 sales (9 from the test, 1 made by the owner in the app), each with one payment of the right amount and one bill print job. All 10 PDFs were stored after the reply.
- Pass: the invoice link opened a PDF straight after the sale.
- Pass: the same sale sent twice was recorded once and took stock once.
- Pass: stock 25 / 4 / 2 became 23.5 / 3.4 / 1.7 after three sales, with an unbroken ledger.
- Pass: 18% GST shown as 9% + 9%, total Rs 352.82. All tables free afterwards. No server errors or warnings logged.
- Left on Staging: the 10 paid test bills. The test recipe was removed.

**Fault found, not caused by this change:** receipts print the time in UTC. A sale at 10:05 am printed 04:35 am. Between midnight and 5:30 am the date is a day behind too. By reading the code, the invoice PDF, web invoice (date), kitchen ticket and WhatsApp text do the same, and the live version (`ab7f8b7`) has the same receipt code. Fixed afterwards on this Mac in `b720ecd`; then put on Staging (below). The live site still has it.

## Time fix (`b720ecd`)

- Receipts, invoice PDFs, the web invoice, WhatsApp text, kitchen tickets, printer test slips, the attendance export, renewal reminders and server-made lists use the restaurant's own timezone. The platform admin pages use Indian time.
- Order, invoice, guest-order, transfer and wholesale numbers carry the restaurant's own date.
- New checks: with the clock on UTC, a sale at 19:35 UTC shows 23 Dec 1:05 am for an Indian restaurant and 22 Dec 11:35 pm for a Dubai one, on the receipt, PDF and web invoice page. Order, invoice and guest-order numbers were checked in three timezones. The three changed suites fail on the old code and pass on the new.
- Script suites 59/59. Browser tests 30/30 on a server set to UTC. Types clean, lint 0 errors, build passes. The first build failed while the suites ran beside it with temporary files in the folder; it passed when run alone.
- Changed but without a check of the printed time itself: WhatsApp text, kitchen tickets, test slips, attendance export, renewal reminders, admin and staff lists, transfer and wholesale numbers.
- Staging, 23 Dec 11:50 IST: `b720ecd` deployed once with approval, `dpl_Ahwb4obU3Gj3YT9rdHMJb3QxwFx8`, Ready, `dub1`. Go back to `dpl_4P9eMgPNhhs735MqsB2GjC9pj7dc` (`45fdadf`).
- Signed-in Staging check: a sale made at 12:16 pm Indian time shows 12:16 pm on the receipt and web invoice, and its reprinted kitchen ticket shows 12:16:28 pm. The PDF opened, but its printed time was not read there. The bill total was right (Rs.352.82) and there were no server errors.
- The live site is unchanged (`dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo`) and still prints the wrong time.
- Left on Staging: one paid test bill (`ORD-20261223-V9NTXP`) and one queued kitchen ticket reprint.
- After midnight was tested on this Mac only. Not tried on a real printer.

## Not tested

- The live site with this change.
- A real printer.
- A sale with a phone number, because it could send a real WhatsApp message.
