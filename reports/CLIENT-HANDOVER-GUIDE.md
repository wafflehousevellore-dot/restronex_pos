# RestroNex — Restaurant Owner Handover Guide

Website: https://www.restronexpos.com · Support: your RestroNex administrator

---

## 1. Register your restaurant (owner)
1. Open **www.restronexpos.com → Get Started** (or **/owner/signup**).
2. Sign up with your email (a verification code is emailed to you) or Google. Passwords must be at least **15 characters** and are checked against known breached-password lists.
3. Choose a plan and complete checkout (Razorpay).
   > **Check the GST rate with your accountant.** New restaurants start at 18%, but the usual restaurant rate is 5%. You can change it later in **Settings → GST on bills**. Bills already made keep their old rate.
4. The **10-step onboarding** opens automatically: business details, GST/FSSAI, first outlet, tax rates, categories, menu items, tables, printers, staff, finish. You can leave and resume; progress is saved.

## 2. Owner login
- Web: **/owner/login** → email + password (or Google). Sessions stay signed in on that device until you sign out.
- Mobile app: open RestroNex → sign in with the same account.
- Forgot password: use **Forgot password** on the sign-in screen; a reset code is emailed.

## 3. Staff invitations and roles
1. **Staff → Invite**. Enter the staff email, pick a **role** (Outlet Manager, Cashier, Waiter, Kitchen Chef, Inventory Manager, Accountant) and the **outlet(s)** they may access.
2. The invitee receives a link (or copy it from **Invited → Copy Link**). They accept and sign in at **/staff/login**.
3. Staff only see the outlets they are assigned to. Only Owner/Head Office can create outlets.
4. If an invitation email does not arrive, use **Invited → Copy Link** and send the link yourself (WhatsApp/SMS).

## 4. Restaurant and outlet setup
- **Settings → GST on bills** → GST rate, GST number (GSTIN) and FSSAI licence number. A red line there means bills are printing a wrong number.
- **Outlets** → edit an outlet's name, address and phone. The text at the top and bottom of the bill is set during onboarding; ask your RestroNex administrator to change it later.
- **Outlets → Add outlet** for branches (limited by your plan). Use the outlet switcher in the header to change the active outlet; the choice is remembered.
- **Tables** → add tables and print their QR codes for guest ordering.

## 5. Menu setup
- **Menu → Categories** then **Items**: name (Tamil and English supported), price (₹ with paise), tax rate, variants, add-ons, availability toggle.
- Search and filter items in the Menu screen; changes appear in POS immediately.

## 6. POS — daily billing
1. **POS** → pick items (search or category tabs), adjust quantity, add notes/add-ons.
2. Choose Dine-in / Takeaway / Delivery and table if needed; add customer name/phone if you want a digital invoice.
3. Apply discount if required; GST is calculated automatically per item.
4. **Pay**: Cash, UPI (QR), Card, or **Split** between methods. Pressing Pay twice never creates two orders.
5. After payment: **Print** the thermal receipt, open the **Invoice PDF**, or share the invoice link.
- **Hold/Resume** keeps a cart aside while you serve another customer. Held bills stay on that device only, for that restaurant and outlet.

**Taking payment for a guest's QR order.** Do not type the order in again.
- **In POS:** choose Dine-in and the table. The guest's order appears. Take the payment.
- **Or in Orders:** open the order and tap **Paid in cash**, **Paid by UPI** or **Paid by card**.
- The order must be paid as it was ordered. Bill extra items separately.
- An order cannot be marked complete until its payment is recorded.

**Closing the day.** Open **Payments & Day-End**, enter the cash at the start and the cash counted, then tap **Close today**. It shows the cash that should be in the drawer and the difference. If bills are still unpaid it says how many; **Close anyway** closes regardless. Closing again the same day replaces the earlier figures.

## 7. Inventory
- **Inventory → Items**: create ingredients with unit, opening stock, low-stock level.
- **Stock IN**: Restock / Supplier delivery / Customer return. **Stock OUT**: Waste / Damage / Expiry / Supplier return. Stock cannot go below zero for manual OUT.
- **Recipes**: link ingredients to a menu item; each sale deducts them automatically. For a guest QR order this happens when staff first accept it or take its payment.
- **Cancelling an order before cooking starts** puts the stock back. Once the kitchen has started (Preparing or later) stock is not returned automatically — record waste or a return instead. **Refunds return money, not stock.**
- **Suppliers / Purchase orders**, **Bulk (wholesale) sale**, and the **movement history** for every item (with before/after stock).

## 8. Kitchen Display (KDS)
- **Kitchen** shows new tickets in real time. Tap through **Accept → Preparing → Ready → Completed**; tick items as they are done; mark **Rush** for priority.

## 9. Billing and invoices
- Every bill has an invoice number, GST breakdown (CGST/SGST), and a downloadable A4 **PDF**.
- **Reprint** from Orders → open the order → Print / Invoice PDF.
- Thermal receipts support 58 mm and 80 mm paper. Receipts containing Tamil text are printed as an image so Tamil appears correctly.
- WhatsApp invoices: available once your WhatsApp Business account is connected (see Known limitations).

## 10. Printer pairing (EC58B and other 58 mm Bluetooth printers)
**Android phone (RestroNex app 1.2.1 or later):**
1. Turn the printer on. Make sure it is not connected to another phone or computer.
2. App → **More → Printers → Allow Bluetooth access → Scan nearby**.
3. Find **THERMAL PRINTER** → **Pair**. If Android asks for a PIN, use the one printed on the printer's self-test slip (hold the feed button while switching on to print it). Common defaults are 0000 or 1234 — check the slip rather than guessing.
4. Tap **Use**, then **Print test receipt**.
5. Status meanings: **PRINTED** (printer confirmed), **Sent – not confirmed** (check the paper), **FAILED** (e.g. out of paper), **OFFLINE** (not connected / timed out).

**Troubleshooting:** printer not listed → switch it off/on, forget it on other phones, keep within 2 m. "OFFLINE" → paper door closed? battery charged? then tap Print again (it will not print twice for the same order). Garbled characters → update to app 1.2.1+; Tamil is printed as an image.

**Computer:** Chrome on Windows/Mac/Android can print to Bluetooth LE printers and USB printers from the web app. Classic-Bluetooth-only printers (likely including EC58B) need the Android app.

## 11. Installing the Android app
1. On your Android phone open **www.restronexpos.com → Download App → Download Android APK**.
2. Allow "Install unknown apps" for your browser when prompted, then install.
3. To verify the file, compare the SHA-256 shown on **/download** with the file you downloaded.
4. Updates install over the old version and keep your data. iPhone: use the website in Safari and **Add to Home Screen**.

The website can also be installed as an app: see `handover/PHONE-AND-PRINTER-SETUP.md`. This is part of the third release and is not live yet.

## 12. Backups and support
See `reports/BACKUP-AND-RESTORE-RUNBOOK.md` for the exact ₹0 backup and restore procedure.
- Your data is stored in a managed PostgreSQL 17 database (Supabase). **The Supabase project is on the Free plan, which does not include automated daily backups or self-service restore.** Current protection: a full manual backup (`pg_dump`) is taken and restore-tested before every release (latest verified: 19 Dec 2026, before the Phase 6M release), and stored off the database server.
- Recommendation before onboarding many restaurants: move the Supabase project to the Pro plan (automated daily backups with 7-day retention); add Point-in-Time Recovery if you need restore to any minute. Both are paid and are not enabled today.
- Every tenant's data is isolated by database row-level security; staff only see their outlets.
- For help: contact your RestroNex administrator with your restaurant name, outlet, and a screenshot.

## 13. Known limitations (as of 20 Dec 2026)
- **WhatsApp invoice delivery** is not yet live: RestroNex's Meta (WhatsApp Business) app, business verification and an approved invoice template are still pending, and the Production server has no Meta credentials configured. Until then use **Share invoice link** / PDF. Any WhatsApp sender saved before this release will show **Reconnect required** (or **Setup required**) — it is not connected and sends nothing.
- **Sign in with Apple** is not offered (it was switched off on 20 Dec 2026 because Apple credentials are not configured). Use email or Google.
- **Bluetooth printing from the mobile app** works on Android only, with Bluetooth Classic (SPP) printers. Bluetooth-LE-only printers are listed but are not supported in the app.
- The website currently offers Android app **1.1.0**; **1.2.1** (Bluetooth printer support) is published after physical printer acceptance.
- **iPhone app**: not distributed; use the web app.
- **Scheduled reports** can be saved but are never sent. Download reports from **Reports → Export** instead.
- The full list is in `handover/README.md`.

## 14. Final QA and deployment report
See `reports/PHASE-7-COMPLETE-IMPLEMENTATION-REPORT.md` and `reports/PHASE-8-FINAL-RELEASE-REPORT.md`.
