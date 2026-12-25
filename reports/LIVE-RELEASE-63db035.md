# `63db035` is live: STOP works on the shared WhatsApp number

- Live since 25 Dec 2026, 15:08 IST as `dpl_EKJ9AyQCSVG69MX1ctm2rBPcvy8A` (dub1), folder `release-live-63db035`. Owner: "put the STOP fix live when all tests pass".
- Contains the version that was live before it (`58d26ff`). No database or settings change.
- Way back: `vercel promote dpl_q9FCSoNjjLhzoCXS38i39hqaQCJL --yes`.

## What changed
- STOP sent to the shared RestroNex number was ignored. It now stops automatic bills from every restaurant that has billed that customer on WhatsApp.
- A bill already waiting to be sent, or tried again, is not sent after STOP. This applied to a restaurant's own number too.
- "Stop." with punctuation counts; a sentence containing stop does not.

## Tests on `63db035`
- Server: 64 suites passed; `test-whatsapp-invoice` tests nothing, so 63 count. `test-webhooks-cron-rls-integration` has two new checks under the live access rules. One of its old checks sent a bill to a customer who had replied STOP; it now uses another customer.
- Browser: 34 passed, 0 failed, 1 skipped (live updates between devices). Onboarding, payments, printing and POS only.
- Not tested: a real STOP reply. No Meta account is connected.

## Open
- STOP replies reach RestroNex only after `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN` are set, the site is rebuilt, and the webhook is added in Meta.
- After STOP, a later tick at the till does not switch the customer back on.
- `src/app/api/qr/[token]/route.ts` and the WhatsApp retry and send routes call the sender without access details, so automatic bills for QR table orders probably will not send. Check before relying on them.
