# Handover check of the live site, 25 Dec 2026

Looked at: 125 public addresses at three screen widths (first pass invalid: this Mac's connection dropped; repeated), all 58 links, 20 signed-in
pages as WAFFLE PLUM HOUSE, the live data (read only), server errors and Supabase's security check (no findings). No sale or payment was made on live.
Not opened on live: staff portal pages behind a staff login, Platform Admin pages, Reservations, Feedback, Organization, Appearance.

## Faults fixed in `bdff9ee`
1. Marketplace treated Business, the top plan, as the lowest one and locked its add-ons. It also picked a different plan row than billing.
2. Payments page: Swiggy and Zomato money was in net revenue but not shown (Waffle: Rs 2,662). Now named under the total.
3. "Start Free Trial" (2 pages) and "Get Started Free" (phone menu) promised a trial that does not exist.
4. Tokens page named a TV display address that does not exist. Integrations page always said "All Gateways Production Ready".
5. The client guide described settings that are not on the Settings page.

## Evidence
- New Marketplace test fails on `45f0ed7`, passes now (60 checks). Payments suite 21 of 21, lifecycle suite 31 of 31, kitchen suite 16 of 16.
- 92 script suites: no new failure; the older failures remain (missing fixtures or settings). tsc and build pass.
- Browser tests: see the release note below. Failures seen were the test sign-in service's 100-user limit and one page-load timeout; each was rerun and passed.

## Not code: needs the owner
- Bills at Waffle print a placeholder GST number (33AAAAA0000A1Z5) and probably a placeholder FSSAI number. Settings > GST on bills.
- Waffle's only owner login is also the platform's master admin login. A client must get their own.
- Waffle's records hold 544 unpaid November orders (Rs 92,123.78) that count as sales in reports, a menu item "TEST 1" at Rs 1 and a test stock item.
- Waffle's saved WhatsApp key cannot be read and must be entered again; WhatsApp also still needs Meta approval. This logs one harmless error on sales.
- A restaurant without its own Razorpay keys takes guests' online payments into RestroNex's Razorpay account.
- Maruthi's Organization has not finished onboarding (no outlet, no menu).
- Vercel is on the Hobby plan (not for commercial use); Supabase is on the Free plan (no automatic backups).

## Release
Live since 25 Dec 2026, 10:21 IST: `bdff9ee` as `dpl_37HVCiDL6ixatDyMMoUqTeuxdBZA` (owner: "fix it by yourself and push it to production"). No database change.
Browser tests: 74 different tests passed, 9 of them on a rerun (8 blocked by the 100-user limit, 1 page-load timeout). The kitchen, menu, inventory,
staff, reports, printing and onboarding browser tests were not repeated for this small change; they passed on `45f0ed7` this morning.
After the switch: 11 addresses as expected, Marketplace shows Growth with 2 of 5 add-ons, Payments names the Rs 2,662.
Way back: `vercel promote dpl_SKsQuCEV114pP4FWguEzb7LmtkXQ --yes` (`45f0ed7`).

## 544 unpaid November orders cancelled (owner: "Yes, cancel them")
All were table-QR test orders at Waffle ("Guest 8" and so on), Rs 92,123.78, 14 to 19 Nov, no payment, stock or customer totals attached. Status only:
nothing was deleted; each has an audit entry. Copy and undo: `~/restronex-backups/20261225-unpaid-nov-orders` (undo.sql).

## Test items at Waffle (owner: "delete TEST 1 and the test paneer item")
Stock item "Cottage Cheese Paneer 1794849303804": deleted, audit entry written, copy in `~/restronex-backups/20261225-test-items`. Nothing used it.
Menu item "TEST 1": NOT deleted. It is on 13 paid bills and 1 cancelled one, and the database refuses to delete a sold dish. It was already archived: the till hides it,
the Menu page still lists it as Archived.
The empty "TEST" category was hidden on the guest menu (owner: "Yes, hide it"); undo in the same backup folder.
The empty "Audit Category 1794849299658" was hidden too (owner: "Yes, hide it"); undo in the same folder.
