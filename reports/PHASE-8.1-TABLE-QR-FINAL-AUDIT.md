# Phase 8.1 — Table Management & QR Ordering: Final Audit (20 Dec 2026)

Environment: production build (`next build` + `next start`) of branch `release/phase-7-mobile-pos`, bound to **Staging** Clerk (dev instance), an isolated local database and Razorpay **test** keys in mock mode. Every test ran on a freshly provisioned sandbox tenant that was removed afterwards. No Production deploy, Production setting change, real charge, WhatsApp send, or real customer order was made.

Legend:
- **PASS**: verified by an automated test in this audit.
- **PASS (code)**: verified by reading the implementation; no automated test.
- **FAIL**: defect found and still open.
- **FIXED**: defect found in this audit and fixed in code (not yet on Production).
- **NOT IMPLEMENTED**: the feature does not exist.
- **NOT TESTED**: exists, but not exercised.
- **BLOCKED**: cannot be tested here; the prerequisite is named.

## Decision
**Table Management and QR Ordering are READY for the first restaurant**, with one condition: the two fixes in commit `c6de00a` are not on Production yet. Until they are deployed, Production behaves as follows (neither is a data-loss or cross-tenant issue):
- Disabling QR ordering, rotating a QR code or deleting a table can take up to about 15 s to stop new guest orders on a warm server instance.
- After an edit or delete, the staff table list can show old data for up to 15 s.

Deploying `c6de00a` (or a later commit) through the normal release gates removes both. This audit did not deploy, as Phase 8.1 rules require.

## Evidence
| Suite | Result |
|---|---|
| New `tests/e2e/tables/tables-qr.spec.ts` (4 journeys) | **4/4 PASS** |
| Same run: kitchen, POS, responsive and staff E2E specs | **12/12 PASS** (16/16 total, 8.6 min, 0 retries) |
| Database regression on disposable PostgreSQL 17 (incl. payments-checkout-QR RLS, floor/KDS RLS, orders RLS, identity/tenant/outlet RLS, payment security) | **43/43 PASS** |
| `test-postgres-rls` (standalone) | PASS: 13 scenarios, 308 explicit policies verified, 0 unexpected errors |
| `tsc --noEmit`, ESLint on changed files | clean |

The first run of the new spec had **2 failures**. Both were investigated rather than weakened:
1. **Deleted table still listed.** A real defect: the API sent `Cache-Control: private, s-maxage=5, stale-while-revalidate=15`, so the browser served the pre-change list. **FIXED** (`no-store`; the server-side cache is still invalidated on every write).
2. **QR-disabled table returned 404, not 403.** Correct behaviour. The `public_qr` RLS policy on `Table` exposes only rows with `qrOrderingEnabled = true`, so the database refuses before the route's 403 branch. The test now accepts 403 or 404 **and** asserts that no order was created for the table.

## Table management
| Capability | Status | Evidence |
|---|---|---|
| Create table (number, area, capacity) | PASS | E2E test 1 |
| Duplicate table number in an outlet rejected (create and rename) | PASS | 4xx on create, 400 on rename; DB unique `(outletId, number)` |
| Edit number, area or capacity | PASS | E2E test 1 |
| Delete table | PASS | Owner only; removed from the list immediately (after the fix) |
| Delete an occupied table blocked | PASS | 400, E2E test 2 |
| Status: occupied on order, available on close or cancel | PASS | E2E test 2 |
| Move / transfer order to another table | PASS | `MOVE_ORDER`: source becomes AVAILABLE, target OCCUPIED, `order.tableId` updated |
| Close table | PASS | `CLOSE_TABLE` releases the table |
| Cancel order releases the table | PASS | E2E test 2 |
| Assign existing order to table (`ASSIGN_ORDER`) | PASS (code) | Same-outlet check inside the RLS transaction |
| Merge tables (`MERGE_TABLES`) | PASS (code) | Same-outlet check; needs `tables.transfer` |
| **Split table / split bill by table** | **NOT IMPLEMENTED** | No API or UI |
| Reservations | PASS (code) | `ReservationsManager`, `/api/reservations` |
| Orders from QR visible in POS and KDS | PASS | `/api/orders` and `/api/kds` show the guest order |
| Realtime push of new QR orders (SSE stream) | NOT TESTED | E2E polls the APIs; the live stream was not asserted |
| Concurrent edits (two staff on the same table) | PASS (code) | Delete uses a guarded `deleteMany` returning 409; idempotency prevents duplicate guest orders. No load test. |
| Tenant isolation: another tenant's table cannot be edited, rotated, closed, deleted, listed or used as a move target | PASS | E2E test 4 (403/404; victim table unchanged) |
| Role permissions | PASS (code) + staff E2E | OWNER: all. MANAGER: view, manage, transfer. WAITER: view, transfer. CASHIER: view. Delete is OWNER only. Staff E2E confirms 403 outside the assigned outlet. |

## QR codes
| Capability | Status | Evidence |
|---|---|---|
| Opaque token (`tbl_` + 32 hex characters, random; contains neither table ID nor tenant ID) | PASS | E2E test 1 (all tables, unique) |
| Token stable across reads | PASS | E2E test 1 |
| Invalid, forged or random tokens and table IDs rejected | PASS | 404, E2E test 3 |
| Rotate QR: old token dead immediately, new token works | PASS (API) / FIXED | E2E test 3; also closes active QR sessions |
| **Rotate-QR button in the staff UI** | **NOT IMPLEMENTED** | API only (`PATCH action: ROTATE_QR`) |
| Disable QR ordering on a table: refused immediately | PASS / FIXED | E2E test 3: 403 or 404, no order created, even with the GET cache primed |
| QR display and print | PASS (code) | `TableQrModal`: QR level H, URL `/order/table/<token>`, print through the browser |
| QR download as an image file | NOT IMPLEMENTED | Print only; owners can print to PDF |
| Scan with a phone camera | NOT TESTED | No physical device here; the URL format is covered by E2E |

## Guest QR ordering
| Capability | Status | Evidence |
|---|---|---|
| Menu loads for a valid token (only active, not-sold-out items) | PASS / PASS (code) | GET 200 in E2E; the item filter was read in code |
| Variants priced on the server | PASS | "Large" priced at 44,900 paise × 2; client prices of 1 paise ignored |
| Unknown variant rejected | PASS | 400 |
| Add-ons / modifiers priced on the server | PASS (code) | `validateAndPriceCartItems` |
| Item notes | PASS | Accepted in E2E |
| Idempotent replay (double tap / retry) | PASS | Same `idempotencyKey` returns the same `orderId` |
| Empty cart rejected | PASS | 400 |
| Sold-out or inactive item rejected | PASS (code) | `addon-pricing.ts` rejects `!isActive` and `isSoldOut` |
| Price changed after the menu loaded | PASS (code) | Pricing always reads current DB prices at order time |
| Another tenant's menu item rejected | PASS | 400, E2E test 4 |
| Guest order is unpaid until settled | PASS | `isPaid=false` |
| Rate limit | PASS (code) | 60 requests/min per token |
| Mobile layout of the guest page | NOT TESTED | Responsive E2E covers staff pages only |

## Payments on QR orders
| Method | Status | Evidence |
|---|---|---|
| Pay at counter / cashier settlement | PASS | POS E2E settles orders; QR orders stay unpaid until settled |
| Direct UPI | PASS | Payments E2E (Phase 8, 37/37) and the sandbox UPI configuration; QR payments RLS suite |
| Razorpay online settlement of a QR table bill | PASS (server) | Signature and API verification path; forged signature 401; payment-security suite. The real test-mode Checkout UI capture is NOT TESTED. |
| PhonePe | PASS (code) | Status API verification only; not configured for the first restaurant |

## Open findings (not changed in this audit)
| Severity | Finding |
|---|---|
| P2 | Roles HEAD_OFFICE, OUTLET_MANAGER and ORG_ADMIN have no default permission set; the DB default role is OUTLET_MANAGER. One Production membership has OUTLET_MANAGER. The invite UI only offers roles with permission sets, so new staff are unaffected. Review that one membership. |
| P3 | Guest QR GET returns internal IDs (`tenantId`, `outletId`, table `id`). No access follows from them, because RLS and the token gate every write, but they could be trimmed. |
| P3 | No rotate-QR button; a leaked QR (photographed sticker) needs an API call to rotate. |
| — | Split table not implemented; QR download as an image not implemented. |

## Commits
- `c6de00a` fix(tables,qr): authorize guest QR orders from the DB; no browser caching of table lists
- `2285d07` test(e2e): table management and QR guest ordering journeys
- `548e320` docs(handover): correct staff role list

## Production deployment (after the audit, on the owner's instruction)
Approved by the owner after the audit ("Deploy after gates").

| Item | Value |
|---|---|
| Source | `c01971d` (= `c6de00a` code + tests/docs), clean worktree `phase81-deploy-c01971d`, 0 local changes, no env files |
| Gates | `tsc` clean; ESLint 0 errors; full E2E **41/41 PASS** (19.8 min, 0 retries); DB regression 43/43; Staging deploy `dpl_ELQxWY31pCJGYtPbRd4oDoNmDVpW` smoke-tested |
| Production | `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb` → www.restronexpos.com |
| Smoke | health ok (DB healthy); 13 public pages 200; 8 protected APIs 401 (incl. `/api/tables`); invalid QR tokens 404; forged Razorpay webhook 401; refund GET 405; Android route still v1.1.0 (`9472f748…71a1`); Vercel runtime errors: none |
| Rollback | promote `dpl_GxJdmX5bTMijxJ54mjqwPq2gnyYk` (web only; no DB change in this release) |

No database migration, setting, environment variable or Production configuration was changed.
