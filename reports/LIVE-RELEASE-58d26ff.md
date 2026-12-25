# `58d26ff` is live: the cashier ticks a box before a bill may go out on WhatsApp by itself

- Live since 25 Dec 2026, 14:46 IST as `dpl_q9FCSoNjjLhzoCXS38i39hqaQCJL` (dub1), folder `release-live-58d26ff`. Owner: "put the tick box live when all tests pass".
- Contains the version that was live before it (`de86229`). No database or settings change.
- Way back: `vercel promote dpl_HenpmokBh7NUvLR8BdD2zSMgu2xf --yes`.

## What changed
- POS shows "Customer agreed to get this bill on WhatsApp" once a phone number is typed: unticked, cleared when the number changes, kept with a held bill. It is not shown for a table's running order, which keeps its earlier choice.
- Automatic sending follows that bill's own tick. An earlier yes no longer covers an unticked bill; STOP still blocks everything.
- The Send on WhatsApp button is unchanged.

## Tests on `58d26ff`
- Server: 64 suites passed; `test-whatsapp-invoice` tests nothing, so 63 count.
- Browser: 34 passed, 0 failed, 1 skipped (live updates between devices). Onboarding, payments, printing and POS only.
- Live, no bill saved: pages, and the box at phone size (unticked, ticks, clears for a new number). No errors logged in the first minute.
- Not tested: a real automatic WhatsApp send. No Meta account is connected.

## Open
- The customer's own QR ordering page has a similar box that starts ticked.
- Bills saved before this release may hold a yes that was only assumed. They are not sent again by themselves.
