# `de86229` is live: GST only with a real GST number

- Live since 25 Dec 2026, 13:34 IST as `dpl_HenpmokBh7NUvLR8BdD2zSMgu2xf` (dub1), folder `release-live-de86229`. Owner: "RestroNex not having GST", "Yes, go live".
- Contains the version that was live before it (`0d8078a`). No database or settings change.
- Way back: `vercel promote dpl_2G42BXTpjCangkPDRUd7mM6xkXNc --yes`.

## What changed
- RestroNex plans add no GST and receipts show no GST number. It switches on only when a valid `NEXT_PUBLIC_PLATFORM_GSTIN` is set and the site is rebuilt. Past payments would then also be shown with a GST split, so handle that first.
- A restaurant without a GST number gives a "BILL", and is warned if its rate is above 0. Setup refuses an invalid GST or FSSAI number.
- Bulk sale invoices show the restaurant's own name and GST number.

## Tests on `de86229`
- Server: 64 suites exit 0; `test-whatsapp-invoice` tests nothing, so 63 count.
- Browser: 33 passed, 0 failed, 1 skipped (live updates between devices). Onboarding, payments, printing and POS only; kitchen, tables, dashboard and responsive were not repeated. Two earlier runs had failures: outdated expectations, one import path, and dropped connections.
- Live, look only: pages, prices, plan receipt and POS; no errors logged in the first minute.
- Not tested: a real plan payment at the new total, a new restaurant bill on live, a bulk sale invoice by hand.
