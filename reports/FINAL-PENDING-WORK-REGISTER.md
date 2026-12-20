# Final Pending Work Register (20 Dec 2026)

Every open item from the final customer handover audit.

Classes:
- **P0**: critical security or data integrity.
- **P1**: major functionality or payment.
- **P2**: important customer-facing.
- **P3**: minor.
- **FEATURE GAP**: not implemented.
- **BLOCKED**: external prerequisite missing.
- **NOT TESTED**: no valid evidence.

Effort figures are engineering estimates, excluding review and deployment windows.

**P0: none found.**

## P1
### P1-1 Onboarding wizard gives "Manager" and "Kitchen Chef" staff no permissions — FIXED ON BRANCH, NOT DEPLOYED
- **Module:** A. Onboarding / K. Staff.
- **Location:** `src/app/app/onboarding/page.tsx:905-908` (role options), `src/app/api/onboarding/step/route.ts` step 6 (role pass-through), `src/lib/permissions.ts` (`DEFAULT_ROLE_PERMISSIONS`).
- **Reproduce:**
  1. New owner → onboarding step "Staff".
  2. Add a staff email with role "Manager" or "Kitchen Chef" → Continue.
  3. The membership is stored as `OUTLET_MANAGER` or `KITCHEN`.
  4. `getEffectivePermissions("OUTLET_MANAGER")` and `getEffectivePermissions("KITCHEN")` return **0 permissions** (proved on release code `f63654a`), so the staff member signs in and is refused (403) everywhere.
- **Business impact:** the first restaurant's manager and kitchen staff cannot work if added in the wizard. Cashier and Waiter are unaffected.
- **Security impact:** none (fails closed).
- **Fix:** commit `15afad1` on `audit/final-customer-handover`.
  - The wizard offers `MANAGER` and `KITCHEN_STAFF`.
  - The API stores only roles that have a permission set (`normalizeAssignableStaffRole`): legacy aliases are mapped, and privileged, unknown or empty input becomes CASHIER.
  - Existing memberships are not changed.
- **Regression tests:**
  - `scripts/test-onboarding-staff-roles.ts`: 5/5 pass.
  - The onboarding E2E on the audit build (see `MODULE-BY-MODULE-TEST-RESULTS.md`).
- **Effort remaining:** deploy through the normal gates, about 1 hour. **Workaround until deployed:** invite Manager and Kitchen staff from **Staff → Invite**, which offers correct roles.

## P2
### P2-1 Subscription status is enforced in web pages, not in the APIs
- **Module:** H. Subscription.
- **Location:** `src/lib/server-auth.ts:535-542` (`requireSubscription` option). Only `src/app/api/outlets/route.ts` sets it. `src/app/app/pos/page.tsx:38` and `src/app/app/dashboard/page.tsx:103` gate the UI.
- **Reproduce:**
  1. Tenant whose subscription is past `currentPeriodEnd` + 7-day grace.
  2. The web dashboard and POS show the subscribe card.
  3. But `POST /api/orders`, `/api/kds`, `/api/tables`, and the Android app (which calls the APIs directly) keep working.
- **Business impact:** an expired restaurant can keep billing through the Android app or direct API use (revenue leakage). No customer data exposure.
- **Security impact:** none across tenants (RLS and membership still apply).
- **Fix:** add a subscription check to the order-creating and KDS APIs and `/api/mobile/context`. Keep read-only access (reports, exports) so owners can retrieve their data. Show a clear "subscription expired" state in the app.
- **Regression tests:** E2E with an expired sandbox tenant: POST order → 402; reports still 200; renewal → 200 again. Plus the existing 41 E2E.
- **Effort:** 1–2 days.

### P2-2 Existing Production OUTLET_MANAGER membership has no permissions
- **Module:** K. Staff.
- **Location:** Production `Membership` (1 row, ACTIVE, created 19 Nov 2026, not outlet-scoped).
- **Impact:** that person cannot use the app. Fails closed.
- **Fix:** **owner decision.** Change the role to MANAGER (gains 43 permissions across all outlets of that tenant), or to a narrower role. Not changed in this audit by rule.
- **Test:** sign in as that user afterwards; check POS access.
- **Effort:** 10 minutes after the decision.

### P2-3 Other unmapped roles can still be created
- **Module:** K. Staff / platform admin.
- **Location:** `src/app/platform/users/UsersAdminClient.tsx:8` and `src/app/api/platform/users/route.ts:126` offer `HEAD_OFFICE` and `OUTLET_MANAGER`. Neither is in `DEFAULT_ROLE_PERMISSIONS`. Several routes check `roles: ["OWNER","MANAGER","HEAD_OFFICE"]`.
- **Impact:** a platform admin can create zero-permission members. Restaurant owners can't (the staff invite UI offers only valid roles).
- **Fix:** add permission sets for HEAD_OFFICE (multi-outlet manager) and map OUTLET_MANAGER → MANAGER. Or remove them from the platform admin options. Changing the mapping alters the P2-2 membership's access, so do it with P2-2.
- **Tests:** `test-onboarding-staff-roles` extended to the platform role list; staff RBAC E2E.
- **Effort:** 0.5 day.

### P2-4 No automated database backups (Supabase Free plan)
- **Module:** Operations.
- **Impact:** data loss window equals the time since the last manual backup. Manual backup and restore was proven on 19 Dec 2026 (`BACKUP-AND-RESTORE-RUNBOOK.md`).
- **Fix:** take a manual backup before onboarding and weekly. Upgrade to a paid Supabase plan for daily backups (recurring cost; check current Supabase pricing before deciding).
- **Effort:** 15 minutes per manual backup.

## P3
| ID | Item | Location | Fix | Effort |
|---|---|---|---|---|
| P3-1 | 14 Production table QR tokens use legacy, shorter formats (≈48-bit and 20-character). Not guessable in practice and rate-limited, but below the current 128-bit standard. | Production `Table.qrToken` | Rotate via `PATCH /api/tables {action:"ROTATE_QR"}` per table (owner reprints stickers), or after P3-2 | 0.5 h + reprint |
| P3-2 | No "Rotate QR" button (API only) | `TableQrModal.tsx` | Add a button calling `ROTATE_QR`, with a confirm step and a reprint prompt | 0.5 day |
| P3-3 | `Table.qrToken` has an index but no unique constraint | `prisma/schema.prisma:458,468` | Unique partial index via migration (needs a baselined migration, Staging first) | 0.5 day |
| P3-4 | No Content-Security-Policy header | `next.config` headers | Add a CSP in report-only mode first (Clerk, Razorpay, Sentry, Supabase origins) | 1 day |
| P3-5 | pg "client.query() while executing" DeprecationWarning ×22/24 h | concurrent queries on one interactive-transaction client | Serialize `Promise.all` inside transactions; required before pg 9 | 1 day |
| P3-6 | Guest QR GET returns internal IDs (`tenantId`, `outletId`, table `id`) | `src/app/api/qr/[token]/route.ts` GET | Return only what the guest page needs | 2 h |
| P3-7 | 3 unindexed foreign keys; 58 unused indexes (INFO) | Supabase advisors | Add the 3 indexes when the aggregator feature is used; review unused ones later | 1 h |
| P3-8 | `/api/marketplace` null-id TypeError on an older deployment | marketplace route | Not seen on the current deployment; monitor | — |
| P3-9 | Lint: 444 warnings, 0 errors | repo-wide | Gradual clean-up | ongoing |

## FEATURE GAP
| ID | Feature | Note |
|---|---|---|
| FG-1 | Split one table's order into separate bills | Split **payment** (cash + UPI) exists and is tested |
| FG-2 | Rotate-QR button | See P3-2 |
| FG-3 | Download QR as an image file | Print, or print to PDF, only |
| FG-4 | WhatsApp invoice delivery | Meta app, verification, template and env vars missing; share link / PDF instead |
| FG-5 | Native iOS app | Website on iPhone; an iOS simulator build exists but is not distributed |
| FG-6 | BLE-only thermal printers | App supports Bluetooth Classic (SPP) and dual-mode printers |

## BLOCKED (external prerequisite)
| ID | Item | Prerequisite |
|---|---|---|
| B-1 | EC58B physical printing (English, Tamil, duplicate protection, reconnect) | Real Android phone + EC58B at the restaurant (`PHYSICAL-DEVICE-ACCEPTANCE-CHECKLIST.md` §3) |
| B-2 | Android app on a physical phone | Owner's device |
| B-3 | iPhone Safari on a physical phone (login, POS, QR scan) | iPhone |
| B-4 | WhatsApp live delivery | Meta Business verification + env vars |

## NOT TESTED
| ID | Item | Why / how to close |
|---|---|---|
| NT-1 | Razorpay test-mode Checkout UI capture end to end | Local test keys invalid; mock mode used. Close on Staging with test keys and the test card. |
| NT-2 | KDS live push (SSE stream) under a network drop | E2E verifies tickets and status changes via APIs and reload, not the stream. Close with a manual Wi-Fi-off test on the tablet. |
| NT-3 | Sentry alert delivery | No Sentry access. Trigger a test error on Staging and confirm the alert email. |
| NT-4 | Password reset email | Clerk-hosted. Run once on Staging. |
| NT-5 | Capacity at Production scale (Vercel + Supabase) | Load test was local only (see `PERFORMANCE-AND-RELIABILITY-REPORT.md`). No claim of 5,000 concurrent users. |

## Owner actions (summary)
1. Decide P2-2 (existing OUTLET_MANAGER member) and approve deploying P1-1.
2. Take a manual backup before onboarding; decide on the paid Supabase plan (P2-4).
3. Run the physical acceptance checklist with the restaurant (B-1 to B-3).
4. Disclose: no WhatsApp invoices, no iPhone app, no table bill split.
