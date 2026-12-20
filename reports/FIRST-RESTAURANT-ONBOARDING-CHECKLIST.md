# First restaurant — onboarding checklist (tomorrow morning)

**Night before / before arriving**
- [ ] Take and verify a manual backup (BACKUP-AND-RESTORE-RUNBOOK §3–4); note the hashes.
- [ ] `https://www.restronexpos.com/api/health` shows `"status":"ok"`.
- [ ] Have the APK 1.2.1 link ready: https://expo.dev/artifacts/eas/c9NOfVHzPEb5lBm2sm-WAK32C4qc5vdmHYA5npUw59g.apk (SHA-256 `c059f396…6ce1`).
- [ ] Printer charged, paper loaded, self-test slip printed (feed button at power-on) — note its PIN.

**At the restaurant (owner present)**
- [ ] Owner signs up at /owner/signup (own email + ≥ 15-char password, or Google). Never type their password for them.
- [ ] Plan + payment by the owner (real Razorpay payment — their decision).
- [ ] 10-step onboarding: business, GST/FSSAI, outlet, taxes, categories, items, tables, printer, staff, finish.
- [ ] Spot-check 3 menu prices and GST in POS.
- [ ] Install APK 1.2.1 on the counter phone; sign in.
- [ ] Printers → Allow → Scan → note THERMAL PRINTER type (CLASSIC/LE/DUAL) → Pair (slip PIN) → Use → Print test receipt.
- [ ] One real cash bill → receipt prints once; double-tap Print → still one receipt.
- [ ] Kitchen screen shows the ticket; move it to Completed.
- [ ] Invite one cashier; they sign in at /staff/login and see only this outlet.
- [ ] Reports show the test bill.

**If something fails**
- Printer: use **Share invoice link / PDF**; record the type and status message shown; do not retry pairing PINs by guessing.
- Payment/sign-in issue: stop, note the time and screen, check Vercel runtime errors.
- Severe issue: rollback = promote `dpl_GxJdmX5bTMijxJ54mjqwPq2gnyYk` in Vercel (web only; no DB change).

**Tell the owner**
- WhatsApp invoices are not live yet; share link / PDF instead.
- No iPhone app; use the website.
- Backups are manual weekly until the database plan is upgraded.

**Sign-off:** owner acceptance checklist (OWNER-CHECKLISTS.md, section B) completed and signed.
