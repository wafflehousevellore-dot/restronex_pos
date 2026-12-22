# RestroNex client handover package

22 December 2026. **The new version is not live.** The live site still runs the older version, so some steps in these guides work only after the update. The release decision and test results are in [the final report](../reports/FINAL-HANDOVER-REPORT-2026-12-22.md).

## Documents
| For | Document |
|---|---|
| Owner: set-up, billing, stock, daily use | [Owner guide](../reports/CLIENT-HANDOVER-GUIDE.md) |
| Staff: counter, tables, kitchen | [Staff guide](../reports/STAFF-TRAINING-GUIDE.md) |
| Phone app and printer | [Phone and printer setup](PHONE-AND-PRINTER-SETUP.md) |
| Sign-off by the client | [Client acceptance](CLIENT-ACCEPTANCE.md) |
| Backup and restore | [Backup runbook](../reports/BACKUP-AND-RESTORE-RUNBOOK.md) |
| Deployment and rollback | [Final report, section 6](../reports/FINAL-HANDOVER-REPORT-2026-12-22.md) |
| Security audit | [Readiness report, section 1](../reports/RELEASE-READINESS-REPORT-2026-12-22.md) |
| Old held orders, before the phone app goes live | [Held orders](../reports/PWA-LEGACY-HELD-ORDERS.md) |

## Integrations
| Integration | Status |
|---|---|
| Razorpay | Checks, refunds and webhooks tested with simulated payments. **No test-card payment has been made.** |
| PhonePe | Code reviewed and tested with simulated payments only |
| WhatsApp bills | **Not live.** Needs Meta business verification, an approved template and credentials |
| Swiggy and Zomato | **Not live.** Needs each provider's approval, then a full test |
| EC58B printer | **Not tested on a real printer** |
| Barcode scanner | **Not tested with a real scanner** |
| Android and iPhone | Tested in simulated phones only |

## Known limitations

**Money and tax**
- GST starts at 18% for a new restaurant until someone changes it.
- One GST rate applies to the whole restaurant, not to each item.
- A guest's table order must be paid as ordered. Bill extras or discounts separately.
- One table's order cannot be split into separate bills. One bill can be split between payment methods.
- POS discount codes such as FLAT50 are fixed in the software.
- If a Razorpay refund times out it is shown as failed. Check the Razorpay dashboard before trying again.
- A "refund" in Super Admin only records it. It does not send money.
- The enterprise report does not subtract refunds. The Payments and Finance pages do.
- In reports, the cash reconciliation repeats the expected cash. Use **Close today** for the counted cash.

**Subscriptions**
- Guests can still order by QR after a restaurant's plan expires. The fix needs a database change that is not approved.

**Phones and connection**
- Opening the installed app without internet shows the browser's error page.
- A bill that is not held is lost when the app updates.
- Held bills, including customer names and phone numbers, stay on the device after signing out.
- The Android app closes the day even if orders are still open.

**Other**
- Scheduled reports can be saved but are never sent.
- QR codes can be printed but not downloaded as an image.
- If two people receive the same stock transfer at the same moment, it could be counted twice.
- Attendance keeps only the most recent records (500 to 1,000).

**Security**
- An old password session stays valid for up to 7 days after signing out, if someone copied it.
- Invitation links are stored in readable form in the database.
- Deleting a user in Clerk does not remove them from the app. Remove staff in **Staff** as well.
- The site does not send a Content-Security-Policy header.
