# "Today" follows the restaurant's own day

Commit `25bead2` on `fix/restaurant-today` (folder `fix-today`), made from `release/redesign` `0381f77` (Staging runs `6ef5e4a`). On this Mac only: not pushed, not deployed. No database, package or settings change.

## What was wrong
- **Orders page, all day:** "Today" began at 5:30 am Indian time, so bills made from midnight to 5:30 am were missing from it. "Yesterday" ran from 5:30 am to 5:30 am.
- **Between midnight and 5:30 am:** reservations, shifts, attendance and new-offer forms opened on the day before.
- **Server side:** reservations by date, the staff order count, stock expiry, today's wastage and consumption, wholesale dates and the birthday-month campaign used the server's day or month.
- **Finance page:** the start date in its period label was one day early.

## Checks
| Check | Result |
|---|---|
| Order, reservation, wholesale filters; staff count; wastage; expiry, in UTC+14, UTC-11 and India | PASS on a UTC clock |
| Order filter, reservations, wastage and staff count checks on the old code | FAIL, as they should. The expiry and wholesale checks come after the wastage check, which stopped first, so they were not seen failing |
| Browser: Orders and Reservations at 1:05 am Indian time | PASS; fails 3 of 3 on the old build |
| Script suites | 59 of 59 |
| Types, lint, build | PASS, 0 errors |
| Browser tests, server on UTC | 31 of 33 in the full run |

The two browser failures were in POS: held orders showed 0 instead of 3, and a page logged React error 418 (known, older). Both then passed 3 of 3 on this build and 3 of 3 on the old one. Their cause was not found.

## Changed, without a check of its own
Birthday month, finance label, export file names, subscription invoice month, and the opening dates of the shift, attendance, offer and purchase forms.

## Found, not changed
An offer's last day ends at 5:30 am Indian time instead of midnight, and its first day starts at 5:30 am (`src/lib/crm-service.ts`, read from the code, not tested).
