# `eef75d9` is live: Send on WhatsApp, honest WhatsApp and SMS status

- Live since 25 Dec 2026, 10:46 IST as `dpl_C6biUp8FGQaccDyCEyTG4WtHQLCt` (dub1), folder `release-live-eef75d9`. Owner: "put it live when tests pass", "fix the false SMS sent status too".
- Contains the version that was live before it (`bdff9ee`). No database or settings change.
- Way back: `vercel promote dpl_37HVCiDL6ixatDyMMoUqTeuxdBZA --yes`.

## What changed
- "Send on WhatsApp" after a sale and on the Orders page opens WhatsApp with the bill message, bill page and PDF link. Staff press Send. No Meta or SMS keys needed.
- WhatsApp shows "setup required" instead of "connected" when the server has no keys for the shared number.
- With no SMS provider, a text is reported as not set up, not "SENT". 26 older practice entries on live now show "Not sent"; the records themselves are unchanged.

## Tests on `eef75d9`
- Server: 62 suites passed. `test-whatsapp-invoice` exits 0 without testing anything (its test restaurant is gone), so it is not counted.
- Browser: 58 passed, 0 failed. 1 skipped (live updates between devices: not set up on the local test server).
- Live, look only: the button's message, bill page (200) and PDF (200) from one paid order; WhatsApp SETUP_REQUIRED; SMS NOT_CONNECTED.
- Not tested: pressing Send in a real WhatsApp, the Android app, a new sale on live.
- One logged error on live: a stored WhatsApp key that cannot be decrypted; not used by the button.
