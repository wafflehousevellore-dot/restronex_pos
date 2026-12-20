# Module-by-Module Test Results (20 Dec 2026)

## Evidence sources
| Gate | Code | Environment | Result |
|---|---|---|---|
| **E2E-FULL**: Playwright, chromium, retries 0, 41 tests | `f63654a` (= Production code `c01971d`) | Production build on `localhost:3001`; Staging Clerk dev instance; local PostgreSQL with RLS; Razorpay test keys + mock mode; disposable sandbox tenants | **41/41 passed** (16.7 min, 04:02–04:20 UTC) |
| **DB**: 44 database/integration suites | `audit/final-customer-handover` (`15afad1` + this audit's tests) | Disposable PostgreSQL 17 on 127.0.0.1:55432 with the migrations, app role NOBYPASSRLS | **44/44 passed**. `test-postgres-rls` run alone (it starts its own server on the same port): 13 scenarios, 77/77 tables forced, 308 policies, 0 unexpected errors |
| **E2E-AUDIT**: onboarding + staff specs on the audit build | audit branch | as E2E-FULL | **6/6 passed** (3.6 min, 04:32–04:36 UTC) |
| **LOAD**: `tests/e2e/perf/load.perf.spec.ts` | `f63654a` build | as E2E-FULL | passed; see `PERFORMANCE-AND-RELIABILITY-REPORT.md` |
| **PROD-RO**: read-only Production checks | `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb` | Production | see `PRODUCTION-READ-ONLY-VERIFICATION.md` |
| **Unit**: `scripts/test-onboarding-staff-roles.ts` | audit branch | node | 5/5 |

**Totals: 41 E2E (release) + 6 E2E (audit branch) + 44 DB suites + 1 load run + 5 unit checks: all passed, 0 failed.** One defect (P1-1) was found by code and permission review, not by an existing test; it is fixed on the audit branch. Nothing physical was tested: an emulator, simulator or mock is not evidence of device, printer, payment or customer acceptance.

DB suites run: identity-tenant-outlet RLS, final-app RLS, floor-KDS RLS, KDS-SSE RLS, menu-inventory RLS, SSR RLS regression, local demo blockers, orders RLS, mobile bearer auth RLS, payments/checkout/QR RLS, provisioning RLS, phase 5.6d regression, cron cleanup, rate limit (PG), marketplace and keys, inventory RLS, stabilization, PDF and thermal, pre-handover P0/P1 remediation, restaurant E2E (DB), remediation RLS, postgres-rls, platform finance reports RLS, printing/messaging RLS, Razorpay webhook subscription, staff-customer RLS, user appearance RLS, webhooks-cron RLS, authorization, payment security, WhatsApp invoice, WhatsApp-printer pipeline, Android distribution, preview safety gate, mobile theme sync, phase 5.6 security, stock reversal, WhatsApp unreadable token, Tamil raster, ledger concurrency, print and outlet selection, reports and recipes, onboarding staff roles.

## Status legend
- **PASS**: automated evidence on this release code.
- **PASS (prior)**: evidence from an earlier gate on identical code (Phase 8.1, 19–20 Dec).
- **PARTIAL**: implemented, but part is untested or missing.
- **FAIL**: defect found.
- **BLOCKED**: prerequisite missing.
- **NOT TESTED**: no valid evidence.
- **GAP**: not implemented.

## A. Authentication and sessions — PASS
| Check | Evidence | Status |
|---|---|---|
| Unauthenticated pages and APIs redirect or 401 | E2E auth #1 (cross-browser); PROD-RO 11 × 401 | PASS |
| Owner login, session survives reload, sign-out | E2E auth #4 | PASS |
| Clerk sign-in pages render (Organizations enabled) | E2E auth #2 | PASS |
| Bad sign-in payload → 4xx, no stack trace | E2E auth #5 | PASS |
| Staff portal login + RBAC 403 | E2E staff #2 | PASS |
| Mobile bearer-token auth under RLS | DB `test-mobile-auth-bearer-rls` | PASS |
| Password reset email | Clerk hosted flow | NOT TESTED (NT-4) |
| Google sign-in on Production | config verified (PROD-RO §4); not exercised | NOT TESTED |

## B. Onboarding, organisation and outlets — PASS with P1-1 (fixed on branch)
| Check | Evidence | Status |
|---|---|---|
| Sign-up → checkout → 10-step wizard → dashboard | E2E onboarding #1 | PASS |
| Multi-org, second outlet, business settings | E2E onboarding #2 | PASS |
| Deactivate outlet (no RLS RETURNING error) | E2E onboarding #3 | PASS |
| Plan `maxOutlets` limit blocks extra outlets | E2E onboarding #4 | PASS |
| **Wizard staff get a working role** | Release code stores OUTLET_MANAGER/KITCHEN = 0 permissions | **FAIL on release → fixed on audit branch** (P1-1) |
| Regression for P1-1 | unit 5/5; E2E onboarding #1 extended: wizard submits MANAGER, KITCHEN_STAFF, legacy OUTLET_MANAGER and OWNER, then reads the stored roles back (expects MANAGER, KITCHEN_STAFF, MANAGER, CASHIER) | **PASS on audit branch** (E2E-AUDIT 6/6). On release code the legacy value would be stored as OUTLET_MANAGER, so this assertion would fail; that negative run was not executed, but the defect is proven by `getEffectivePermissions` returning 0. |

## C. Dashboard — PASS
KPIs, date and outlet filters, sidebar navigation (E2E dashboard #1); outlet switcher persists (E2E dashboard #2).

## D. Menu — PASS
Categories, items with variants, search, availability toggle (E2E menu #1); paise precision preserved (E2E menu #2); menu RLS (DB). Image upload goes to Supabase Storage (code review; 1 image exists on Production). Image upload is not covered by E2E: **PARTIAL (untested path)**.

## E. POS billing — PASS
| Check | Evidence |
|---|---|
| Search, quantity, hold/resume, cash checkout, invoice, print preview | E2E pos #1 |
| Split **payment** (exact paise) | E2E pos #2 |
| Add-ons stored on order items | E2E pos #3 |
| Duplicate submission → one order | E2E pos #4; LOAD: 25 simultaneous → 1 order |
| 18% and 0% GST on cart and receipt | E2E pos #5 |
| Split **table bill** into separate bills | GAP (FG-1) |

## F. Kitchen display (KDS) — PASS / PARTIAL
KOT created from a POS order and moved through ACCEPT → PREPARING → READY → COMPLETED (E2E kitchen #1). Item checkbox and Rush persist (E2E kitchen #2). KDS RLS and SSE authorization (DB). Live push under a network drop: **NOT TESTED** (NT-2).

## G. Inventory — PASS
Ingredient create, RESTOCK +, WASTE −, insufficient-stock validation (E2E inv #1). Supplier and PO display (E2E inv #2). Wholesale bulk sale deducts stock and rejects over-quantity (E2E inv #3). Ledger concurrency and stock reversal (DB). Recipes (DB `test-phase6o-reports-recipes`).

## H. Subscription — PARTIAL
Checkout and activation (E2E onboarding #1). Plan outlet limit (E2E onboarding #4). Webhook-driven renewal and dedup (DB `test-razorpay-webhook-subscription`). **Expiry is enforced in web pages only, not in APIs or the Android app** (P2-1).

## I. Printing — PASS (software) / BLOCKED (hardware)
58/80 mm receipt layout with GST/FSSAI and long-name wrap (E2E print #1). Invoice PDF, reprint, public invoice link (E2E print #2). Tamil/Unicode in thermal and A4 PDF (E2E print #3; DB Tamil raster). Print queue and outlet selection (DB). **Physical EC58B: BLOCKED** (B-1).

## J. Payments, tables and QR — PASS
| Check | Evidence |
|---|---|
| Direct UPI: bad VPA → 400, QR preview, settle, ledger | E2E pay #1 |
| Refund bounds + partial cash refund | E2E pay #2 |
| Forged verify / webhook signatures rejected | E2E pay #3; DB payment security; PROD-RO 401 |
| Table CRUD, duplicate numbers, opaque tokens, safe delete | E2E tables #1 |
| Guest QR order → POS/KDS, idempotent, server-priced, unpaid until settled; transfer and cancel | E2E tables #2 |
| Invalid, forged, disabled and rotated QR rejected | E2E tables #3; PROD-RO 404 |
| Cross-tenant tables, menu and outlets unreachable | E2E tables #4 |
| Razorpay Checkout UI capture with test card | NOT TESTED (NT-1) |
| Rotate-QR button, QR image download | GAP (FG-2, FG-3) |

## K. Staff, reports, audit — PASS (staff roles see B and P2-2/P2-3)
Invite cashier, accept, outlet scoping, 403 outside scope (E2E staff #2). Copy invite link (E2E staff #1). All report tabs, filters, sanitized CSV export (E2E reports #1). Orders page filters and controls (E2E reports #2). Staff/customer RLS and platform finance RLS (DB).

## L. Responsive and cross-browser — PASS (emulated) / BLOCKED (devices)
Public pages, pricing and PWA manifest with no horizontal scroll (E2E resp #1). Mobile guest QR order (E2E resp #2, emulated viewport). Mobile navigation and POS layout (E2E resp #3, emulated). Real iPhone Safari and Android Chrome: **BLOCKED** (B-2, B-3).

## M. Integrations
| Integration | Status |
|---|---|
| WhatsApp invoices | GAP / BLOCKED. Code paths tested (DB WhatsApp suites); unreadable token handled; no Meta credentials on Production. |
| Sentry | Enabled by fallback DSN. Alert delivery NOT TESTED (NT-3). |
| Android app | Distribution metadata (DB `test-android-distribution`); website serves 1.1.0. 1.2.1 not published. Physical: BLOCKED. |
| Native iOS | GAP |

## Feature implementation summary
| Status | Count | Features |
|---|---|---|
| Fully implemented and tested | 11 modules | Auth, onboarding (after P1-1), dashboard, menu, POS, inventory, payments, tables/QR, staff, reports, printing (software) |
| Partially implemented / partially tested | 4 | Subscription enforcement (P2-1), KDS live push (NT-2), menu image upload (no E2E), integrations (Sentry alerting) |
| Not implemented | 6 | Table bill split, rotate-QR UI, QR image download, WhatsApp delivery, native iOS app, BLE-only printers |
