# RestroNex production readiness: audit before fixing (24 Dec 2026)

Code audited: `5a3e8a2` (newest work, on Staging). Live runs the older `03f852e`; everything below that says
"live" was read from release records, not tested on the live site.

**How a finding was reached:** *Test* = a run on a private local copy with the live schema and the live kind of
database login (no bypass of the security rules). *Code* = read in the source and not yet proven by a run.

## Findings

| # | Area | What happens today | Should happen | Evidence | Severity | Correction |
|---|---|---|---|---|---|---|
| 1 | Renewal reminders | Nothing calls the reminder job. `vercel.json` schedules one unrelated clean-up | Daily scheduled run | Code | Critical | One daily lifecycle job |
| 2 | Reminder email | Saved as `SENT`; the app contains no code that sends email and no email provider | Really sent, retried, and never shown as sent when it was not | Code | Critical | Email sender + honest statuses |
| 3 | Reminders after the first month | The "already sent" key has no billing period, so month 2 and later get nothing | Every period gets its own reminders | Code + schema | High | Key includes the period end |
| 4 | Reminder days | 7, 3, 1, 0 days before; nothing after expiry; two duplicate engines | 7, 5, 3, 1, 0 before; 1, 3, 7, 15, 30, 60, 85 after | Code | High | One engine |
| 5 | Expiry | POS keeps working 7 more days (the number is written in 5 places) | Locked the day after expiry, in the restaurant's time zone | Test (existing suites assert 7 days) | High | One rule, one place |
| 6 | Lock coverage | Only new POS orders, new outlets and bulk sales check the subscription. Order changes, payments, tables, kitchen, menu, inventory, purchasing, reservations, tokens, campaigns do not. Customer QR orders are accepted from an expired restaurant | All paid operations refused, data still readable | Code | Critical | Check on every paid write |
| 7 | Payment page | If the webhook confirms first, the customer who paid sees "Duplicate ... rejected" | Success | Code | High | Treat as success |
| 8 | Payment webhook | `payment.captured` ignores the order number in the payment, so it adds a second payment row and leaves the first `PENDING`. If Razorpay sends empty payment notes, the order's own notes are ignored and the event is refused | One row, always matched | Code | High | Match by order number; merge notes |
| 9 | New customer closes the browser after paying | Paid, but no restaurant is created until they come back | Created from the verified webhook | Code | Critical | Shared settlement step |
| 10 | Price or coupon change between opening and paying | A real payment is refused | The price shown at checkout is honoured | Code | High | Keep the agreed amount |
| 11 | Failed / refunded / cancelled events | A failed payment can move a never-paid or expired plan to `PAST_DUE`; refunds of a subscription are not recorded; a cancel event can cancel an unrelated plan | Only the matching record changes | Code | High | Tighter matching |
| 12 | 90-day retention and deletion | Does not exist | Review queue with safeguards | Code | High | New |
| 13 | Platform Admin pages | 11 pages read the database without the platform context. The security rules then return nothing: tenants, outlets, users, payments, invoices, audit logs, notifications, integrations, demo requests, recent activity all show empty | Real data for authorised admins | **Test**: owner sees 1 restaurant, app login sees 0 | Critical | Use the platform context |
| 14 | Live updates between devices | Sent inside one server process only. Two screens on different servers wait for polling: orders 30 s, kitchen 20 s, tables 15 s, inventory 20 s. An open POS never sees menu or price changes | Under 1 s after saving | Code | High | Shared change signal, polling kept as fallback |
| 15 | WhatsApp and print retries | The retry job is never scheduled | Scheduled | Code | Medium | Run from the daily job; on-demand retry stays |
| 16 | Voice | Microphone is blocked for the whole site by a security header; no voice code | Voice selection and announcements | Code | New feature | Build |
| 17 | Subscription receipt | Prints supplier GSTIN `33AAACR1234F1Z5`, which looks like a placeholder | RestroNex's real number | Code | High (legal) | **Owner must supply it** |

## Working (kept as it is)

Tenant and outlet isolation, staff roles, order pricing on the server, duplicate-order protection, signature checks,
stock ledger, bills and GST, held orders, kitchen tickets, receipt printing and PWA pass their existing automated
suites on this code (results below). Two things here were already checked on real services by earlier sessions:
see `RELEASE-READINESS-REPORT-2026-12-22.md` and `RESTAURANT-TODAY-2026-12-23.md`.

## Baseline test run

Unchanged code `5a3e8a2`, clean environment, local PostgreSQL 17 with the live schema, 24 December 2026:
89 suites, 72 pass. The other 17 did not test the product, because of what they need:

| Reason | Suites |
| --- | --- |
| Need demo restaurants that are not in the test database | aggregator-overview-audit, all-features-comprehensive, full-e2e, integrations-suite, live-e2e-order-flow, marketplace-e2e, menu-images, kds-order-flow, stage2-four-slot-routing, step16-complete-system-audit |
| Need real Razorpay test credentials or a running server | razorpay-standard-integration, all-pipelines, production-handover-audit (2 of 13 checks) |
| Their fixed port is held by a leftover server of another session | clerk-identity-linking-rls, dashboard-counters-rls |
| Need a full git checkout or the mobile project | phase56a-recon, mobile-ux-perf |

## Needs the owner

1. An email provider account and a sending domain. Without them no reminder can really be delivered.
2. RestroNex's real GST number for subscription receipts.
3. A decision on the legal retention period for bills before any restaurant's data is ever deleted.
