# First Restaurant — Owner Handover

For the restaurant owner and the RestroNex person on site. Read with `PHYSICAL-DEVICE-ACCEPTANCE-CHECKLIST.md` and `STAFF-TRAINING-GUIDE.md`.

## What you are getting
- Web POS at **www.restronexpos.com**: billing, tables, QR ordering, kitchen screen, menu, inventory, reports, staff.
- Android app (APK **1.2.1**, installed from the link we give you, not the website button) for mobile billing and Bluetooth receipt printing.
- No iPhone app. On iPhone, use the website (Safari → Share → Add to Home Screen).

## Before the first service (RestroNex does these)
1. Take and verify a database backup (`BACKUP-AND-RESTORE-RUNBOOK.md` §3–4).
2. Confirm `https://www.restronexpos.com/api/health` shows `"status":"ok"`.
3. Bring APK 1.2.1 and check its fingerprint (SHA-256 starts `c059f396`, ends `6ce1`).

## Owner tasks — only you can do these
| # | Task | Why it is yours |
|---|---|---|
| 1 | Create your account at `/owner/signup` with your own email and a password of at least 15 characters (or Google) | Your credentials; nobody else types them |
| 2 | Choose a plan and pay the subscription with Razorpay | A real payment from your account |
| 3 | Enter your business details: GSTIN, FSSAI, address, tax rates | Legal and tax details are your responsibility; check them against your GST registration |
| 4 | Check menu prices and GST on three items in the POS | You know your prices |
| 5 | Set up your UPI ID for Direct UPI, and confirm each UPI payment in your bank or UPI app before marking a bill paid | Money goes straight to your account; RestroNex cannot see it |
| 6 | Invite staff from **Staff → Invite** and choose each person's role | You decide who can do what |
| 7 | Print and place the table QR stickers | Physical setup |
| 8 | Keep the Android phone and printer charged; keep spare 58 mm paper | Physical setup |
| 9 | Decide how long you keep data; download reports or exports monthly | Your records |

**Adding staff:** use **Staff → Invite**. Until the onboarding fix in `FINAL-PENDING-WORK-REGISTER.md` (item P1-1) is deployed, do **not** add Manager or Kitchen Chef in the onboarding wizard's staff step. Those two roles are saved without permissions, so the person cannot work. Cashier and Waiter are fine there, or skip the step and invite everyone from the Staff page.

## Things that are not available yet
- WhatsApp invoices. Use **Share invoice link / PDF**.
- Splitting one table's order into separate bills. Split *payment* (cash + UPI) does work.
- A "rotate QR code" button. Ask RestroNex if a sticker is compromised; meanwhile switch QR ordering off for that table.
- Downloading QR codes as image files. Print them from the table's QR window.
- Physical printing on the EC58B is not yet proven. We test it with you on the day.

## Your data and backups
- Data is stored in a managed PostgreSQL database with per-restaurant isolation. Other restaurants cannot see your data; this is tested.
- The current database plan has **no automatic backups**. RestroNex takes manual backups (at least weekly, and before every release) until the plan is upgraded. Upgrading costs money and is RestroNex's decision; it is listed as an owner/operator action.

## Getting help
- Something wrong during service: note the time, the screen and what you pressed, then contact RestroNex.
- Printer problems: share the invoice link or PDF and carry on serving; report the printer type the app shows.

## Acceptance
The restaurant is handed over when `OWNER-CHECKLISTS.md` section B and `PHYSICAL-DEVICE-ACCEPTANCE-CHECKLIST.md` are completed and signed.
