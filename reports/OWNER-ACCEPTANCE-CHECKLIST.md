# Owner acceptance checklist (what only you can verify)

Software gates cannot prove anything on a real phone, a real printer or a real payment. Tick each box on the physical
device. Use **test mode / test cards only**; never charge a real customer. Report failures with a photo and the time.

## 0. Before you start
- [ ] Production deploy of the P0 security fix is approved and done (`reports/P0-DEPLOYMENT-AND-ROLLBACK-PLAN.md`).
- [ ] Phone: the release APK you intend to ship (not an emulator), on the restaurant's real Wi-Fi.
- [ ] Printer: EC58B paired and loaded with paper.

## 1. Phone login, logout and account switching
- [ ] Sign in as the owner. Lands on the dashboard.
- [ ] **One-time re-login:** if you were signed in before the security deploy, you may be asked to sign in once. Expected.
- [ ] Sign out. The app returns to the login screen; the Back button does not reopen the dashboard.
- [ ] Sign in as a cashier, sign out, sign in as the owner. No data or menu from the previous user is visible.
- [ ] Switch restaurant (if you have two). Only that restaurant's data is shown.
- [ ] Kill the app and reopen: still signed in (or asked to sign in), never someone else's account.

## 2. EC58B receipt printing (English and Tamil)
- [ ] English receipt: item names, quantities, totals, GST, footer all readable; no cut-off lines.
- [ ] Tamil receipt: Tamil item names print as clear Tamil letters (not boxes or Latin transliteration).
- [ ] Mixed English + Tamil items on one receipt.
- [ ] Long item name wraps; 20+ items print without stopping; paper cut at the end.
- [ ] Reprint from order history prints the same receipt.
- [ ] Printer off / out of paper: the app shows a clear message and the order is not lost.

## 3. POS and invoice workflows
- [ ] Dine-in: open table, add items, send to kitchen, add more items, bill, settle with cash. Totals correct.
- [ ] Takeaway order with a discount, then a refund or cancellation (as your policy allows).
- [ ] Split between cash and UPI (test mode): both recorded, nothing double-counted.
- [ ] Invoice view/PDF/print shows the right GST, restaurant name, and invoice number; opening the public invoice link
      works without signing in and shows only that invoice.
- [ ] Kitchen screen shows the new order; marking it ready updates the POS.
- [ ] Inventory item sold in POS reduces stock once (not twice).

## 4. Outlet creation and role permissions
- [ ] Owner creates a second outlet; it appears in the switcher.
- [ ] Create one user per role (manager, cashier, waiter, kitchen, inventory). Each sees only what their role should:
      cashier cannot open settings/reports; kitchen sees only the kitchen screen; waiter sees tables.
- [ ] A staff user cannot see another outlet's orders unless assigned.
- [ ] Remove a staff member: they are signed out on the next action and cannot sign back in.

## 5. QR guest ordering
- [ ] Scan a table QR with a different phone (not signed in). Menu opens for the right restaurant and table.
- [ ] Place an order with an add-on option. It appears in POS/kitchen with correct price and table.
- [ ] Place the same order twice quickly (double tap): only one order is created.
- [ ] Rotate the table's QR in settings: the old printed QR stops working, the new one works.
- [ ] Guest cannot see any other table's or restaurant's data.
- [ ] **Subscription note:** guest ordering does NOT yet stop when a plan expires (needs the database proposal, FRD-SUB-02).
      The restaurant whose grace period ends **26 Dec 2026** will lose staff-side sales on that date; decide with them now.

## 6. Payments (no real charges)
- [ ] Payment gateway is in **test mode** (Razorpay test keys). Pay one order with a test card and one with test UPI.
- [ ] Successful test payment marks the order paid exactly once; a failed test payment leaves it unpaid.
- [ ] Reload the page after paying: no second payment is requested.
- [ ] Refund in test mode shows correctly in the order.
- [ ] Confirm no live payment was captured in the Razorpay **live** dashboard during these tests.

## 7. Sign-off
Name: ____________  Date: ________  Device/APK build: ____________  Result: PASS / FAIL (list failures)
