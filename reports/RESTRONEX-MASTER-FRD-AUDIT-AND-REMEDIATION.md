# RestroNex — Master FRD Audit & Remediation

Date: 20 Dec 2026. Branch `audit/master-frd` (worktree `master-frd`), built on `fix/phase-9-android-auth-print-perf` @ `3f6677b` (release `f63654a` + Phase 9). Test server port **3010** (3001 avoided). **No Production deployment, configuration, data or migration change was made.**

Status vocabulary: **PASS** (verified with evidence) · **FAIL** · **BLOCKED** (external access/owner action) · **NOT TESTED** · **NOT IMPLEMENTED**.

## 1. Executive summary
- **One P0 found and fixed:** a pre-registration **account takeover** through the legacy password routes (FRD-SEC-01). It was reproduced on the code Production runs (attacker obtained the victim's user ID) and is closed on this branch. Production check (read-only): no Clerk-linked account carries a password hash, so it has **not been exploited**.
- **Four P2s fixed:**
  - stored XSS / privilege escalation in three same-origin print windows (FRD-SEC-02);
  - Super Admin could assign roles with no permissions (FRD-AUTH-02);
  - subscription expiry not enforced for sales outside the web pages (FRD-SUB-01);
  - Phase 9 web build would fail on Vercel (FRD-BUILD-01).
- **One P3 fixed:** pg concurrent-query deprecation, which throws in pg@9 (FRD-DB-01). **Feature added:** Rotate QR code button (FRD-QR-01).
- **One P1 fixed and merged:** onboarding wizard staff roles (`15afad1` from `audit/final-customer-handover`, merged in `52abd69` on your instruction). Merged-code checks: onboarding, staff and auth E2E 13/13 (one environmental DNS-workaround failure passed on re-run); staff-role script 5/5.
- **Release recommendation:** see §17.

**Software regression on the final build (source `f8095d9`; later commits are test/doc only):** browser E2E **47 passed, 0 failed, 2 skipped (opt-in profiles), 0 retries**; database/RLS regression **50/50**; all unit and script suites pass; web and mobile type checks clean; ESLint 0 errors; production build passes. See §9 for every earlier failed run on the way here.

## 1a. Release-preparation addendum (21 Dec 2026, source `f034727`, docs head `ab69b2c`+)

**Checkpoint verified.** `dd19923`, `bfcd265`, `afd7129`, `f8095d9`, `82b19f9`, `52abd69`, `3f6677b`, `f63654a`, `c01971d` are all ancestors of `audit/master-frd`. The 47/0/2 browser run and the first 50/50 database run were on source `f8095d9`, which was byte-identical to the then-HEAD apart from tests and reports. All worktrees and uncommitted files of other sessions were left untouched. Only `7587c95` (docs-only, Phase 9 branch) is not merged here.

**Two further P0 gaps found in the account-takeover fix and closed** (the first fix `0581083` was not enough):
1. A squatter's legacy session issued before the owner linked Clerk kept acting for the owner for up to 7 days. Fix `7767c4d`: a legacy session is honoured for a Clerk-linked account only if issued at or after the build time; it never carries platform-admin rights.
2. The Clerk webhook and the staff callback linked accounts on an **unverified** email and overwrote name/avatar/email of a row bound to a **different** Clerk user. Fix `f034727`: one shared rule (`decideClerkLink`): Clerk id first; never touch a row bound to another Clerk user; bind an unbound row only for a verified email, clearing its password.
Proof: identity harness is now **21/21** (new scenario 18 real webhook events, scenario 19 real `getSession`), both fail on the previous code; `scripts/test-frd-legacy-session-guard.ts` 14/14. A first, blunter guard broke staff-callback and invite flows and ~20 harnesses; it was replaced by the build-time rule rather than weakening any test.

**Regression on `f034727` (code-identical to the docs head):** `tsc` 0 errors; `npm run lint` 0 errors, 448 warnings (baseline was 442-444; warnings only); production `next build` succeeds; database/RLS and script suites **52/52 exit 0** (includes identity 21/21, legacy-session guard 14/14, DB-proposals 13/13). **Browser suite re-run on this source: 47 passed, 0 failed, 2 skipped, 0 retries, exit 0** (production build, port 3010, no DNS workaround). Network was an **iPhone hotspot** with manually configured public DNS, verified by repeated DNS/HTTPS checks as an owner-approved alternative; it is not proof of router-Wi-Fi compatibility (see `FINAL-RELEASE-GATE.md`, Gate 3 addendum 2).

**Reviewed, unapplied database proposals** (`reports/db-proposals/PROPOSALS.md`): FRD-QR-03 unique `Table.qrToken` index (CONCURRENTLY, 14 rows, 0 duplicates) and FRD-SUB-02 SECURITY DEFINER entitlement function with a route patch, verified on a disposable PostgreSQL (13 checks incl. parity with `getEntitlements()` over 15 subscription situations). **Nothing applied to Production or Staging.**

**Production read-only facts (counts only):** 1 legacy password user without Clerk and 0 Clerk-linked users with a password hash (no evidence of exploitation); `Table` 14 rows, 0 NULL or duplicate tokens; entitlement: 3 paid tenants, 1 in grace (**guest QR ordering for that tenant would stop 26 Dec 2026** once the proposal is applied, and staff API sales already stop then under FRD-SUB-01), 2 with no subscription and no QR tables.

**Documents added:** `P0-DEPLOYMENT-AND-ROLLBACK-PLAN.md`, `db-proposals/PROPOSALS.md`, `OWNER-ACCEPTANCE-CHECKLIST.md`.

### Release report, by category
| Category | Items |
|---|---|
| **Verified software fixes** | SEC-01 incl. both follow-ups (21/21 identity, 14/14 guard); SEC-02 print XSS; AUTH-02 roles; SUB-01 staff sales gate; DB-01 serialized queries; BUILD-01; ONB-01 (P1); QR-01 Rotate QR; API-01 public payload deep strip; PLAT-01 501; WEB-02 pricing single fetch |
| **Database changes awaiting approval** | FRD-QR-03 unique index; FRD-SUB-02 entitlement function (+ route patch, only after the function exists) |
| **Production risks (today)** | The takeover hole is live until the web deploy; guest QR orders ignore subscription expiry; no automated database backups (Free plan); Production release not deployed; one membership has a role with no permissions (FRD-DATA-01); 14 legacy-format QR tokens (FRD-QR-02) |
| **Owner acceptance required** | `OWNER-ACCEPTANCE-CHECKLIST.md`: phone login/logout/switching, EC58B English and Tamil, POS and invoice, outlet and roles, QR guest ordering, test-mode payments |
| **External integrations not configured / not exercised** | Live Razorpay and PhonePe payments (mock/test only), WhatsApp (never sent), Swiggy/Zomato, Cloudflare policy feature (does not exist), Supabase paid backups |
| **Physical hardware tests not performed** | EC58B printer, physical Android phone, iPhone browser; no emulator result is claimed as a device pass |

## 2. Repository and architecture inventory
| Item | Count / fact |
|---|---|
| Web pages (`page.tsx`) | 121 |
| API routes (`route.ts`) | 125. Largest groups: platform 17, webhooks 8, staff 7, payments 7, customers 6, whatsapp 5, subscription 5, checkout 5 |
| Prisma models | 79; Supabase migrations 15 (8 applied on Production) |
| Mobile screens (Expo Router) | 25 (Android package `com.restronex.mobile`, APK 1.2.2 built, not published) |
| Test assets | 73 `scripts/test-*.ts`, 14 Playwright specs (+3 opt-in perf), 44 database regression suites in the runner |
| Stack | Next.js 16 (webpack) on Vercel; Supabase PostgreSQL 17 with RLS + FORCE RLS (79/79 tables, 315 policies) through the `restronex_app` role (NOBYPASSRLS); Clerk auth; Razorpay; Sentry |
| Active work preserved | worktrees `phase9-android-perf` (E2E verification session), `final-handover-audit`, `deploy-fdee668` (handover session's on-hold web deploy, port 3001), 13 older worktrees left untouched; main checkout `restronex` has 421 pre-existing uncommitted changes, not touched |

## 3. Feature inventory and verification matrix
| Module | Feature | Status | Evidence / note |
|---|---|---|---|
| A Public website | Home, pricing, features, legal, download | PASS | Production smoke 200; E2E L (responsive, no horizontal overflow) |
| A | Lighthouse-class metrics | PASS (local) | Phase 9 profile: public TTFB 1–60 ms, CLS ≤ 0.02 |
| A | SEO metadata, accessibility audit | NOT TESTED | No accessibility tooling run |
| B Auth | Clerk email+password, Google, email code, device verification | PASS | E2E A; emulator device tests; Production Clerk config read |
| B | Legacy password sign-up/sign-in | **FAIL → FIXED** (FRD-SEC-01) | `legacy-auth-takeover.spec.ts` fails on old code, passes now |
| B | Session expiry, revocation, account switching (Android) | PASS (emulator, Staging) | 13/13 device cases (Phase 9) |
| B | Protected routes/APIs (401/403) | PASS | E2E A; route-guard scan (125 routes, all guarded or public by design) |
| B | Tenant/outlet isolation | PASS | RLS suites; E2E staff RBAC; table/QR cross-tenant |
| B | Role permissions | PASS with defect fixed (FRD-AUTH-02) | `test-frd-assignable-roles.ts` |
| C Onboarding | Self-serve registration → checkout → 10 steps | PASS | E2E B |
| C | Wizard staff roles (Manager / Kitchen Chef) | **FAIL → FIXED** (P1, merged `52abd69`) | `test-onboarding-staff-roles.ts` 5/5; wizard staff-role E2E PASS |
| C | Multiple outlets, plan outlet limit | PASS | E2E B |
| D Super Admin | Guards on all 17 platform routes (+2FA) | PASS | route scan; 403 unauthenticated |
| D | Assign staff roles | FIXED (FRD-AUTH-02) | |
| D | Cloudflare usage "policy update" | NOT IMPLEMENTED | POST returns success but changes nothing (P3) |
| D | Platform UI end-to-end | NOT TESTED | no Playwright coverage, needs a platform-owner test identity with 2FA |
| E POS | Search, variants, add-ons, hold/resume, split payment, GST, idempotency | PASS | E2E E; orders RLS suite |
| E | Subscription enforcement for new sales | **FAIL → FIXED** (FRD-SUB-01) | orders suite scenario 13 (fails on old code) |
| E | Refund bounds | PASS | E2E J |
| F Menu | Categories, items, variants, availability, paise precision | PASS | E2E D |
| F | Image upload (Supabase Storage, MIME/size checks) | PASS (code) | no E2E |
| G Tables/QR | CRUD, transfer, close, cancel release, opaque tokens, rotation, disable | PASS | E2E J (4 journeys) |
| G | Rotate QR from the UI | **NOT IMPLEMENTED → ADDED** (FRD-QR-01) | |
| G | Merge tables | PASS (code) | API only |
| G | Split table bill | NOT IMPLEMENTED | |
| G | QR image download | NOT IMPLEMENTED | print only |
| G | Guest orders blocked when subscription expired | BLOCKED | needs a reviewed migration (public_qr cannot read Subscription) |
| H KDS | Accept → Preparing → Ready → Completed, rush, live stream | PASS | E2E F |
| H | Multi-station routing | NOT TESTED | |
| I Inventory | Stock in/out, suppliers, POs, wholesale, insufficient stock, ledger | PASS | E2E G; DB stock-ledger suites |
| J Payments | Razorpay order + signature + webhook HMAC + dedupe | PASS (test mode / mock) | E2E J; payment-security + webhook suites |
| J | Live payments | BLOCKED | no real charges by rule |
| K Printing | 58/80 mm ESC/POS, Tamil raster, mixed encoding | PASS (software) | Tamil test 8/8; E2E I |
| K | EC58B physical speed and quality | BLOCKED | no printer |
| L Android | Fresh install, login, logout, isolation, token refresh | PASS (emulator) / BLOCKED (physical, Production accounts) | Phase 9 + APK 1.2.2 gate |
| M Reports | Tabs, filters, CSV export | PASS | E2E K |
| N Integrations | WhatsApp, Swiggy/Zomato, email | NOT CONFIGURED | credentials/approvals missing |
| N | Sentry | PASS (config) | fallback DSN; alert delivery NOT TESTED |

## 4. Functional requirements: verification summary
| Requirement area | PASS | FAIL (open) | BLOCKED | NOT TESTED | NOT IMPLEMENTED |
|---|---|---|---|---|---|
| Auth, roles, isolation | ✔ (after fixes, incl. wizard roles) | — | Production sign-in on a real phone | — | — |
| Onboarding / outlets | ✔ | see above | — | — | — |
| Super Admin | guards, 2FA, roles | — | — | UI end-to-end | Cloudflare policy action |
| POS / billing / payments | ✔ | — | live payments | — | — |
| Menu / tables / QR / KDS | ✔ | — | guest-order subscription gate (migration) | KDS multi-station | split bill, QR image download |
| Inventory / reports | ✔ | — | — | — | — |
| Printing | ✔ software | — | EC58B physical | — | — |
| Android | ✔ emulator | — | physical phone, Production accounts | — | iOS native app |
| Integrations | Clerk, Razorpay (test), Sentry config | — | WhatsApp, Swiggy, Zomato (NOT CONFIGURED) | email delivery | — |

## 5. Defect register
| ID | Sev | Module | Finding | Status |
|---|---|---|---|---|
| FRD-SEC-01 | **P0** | Auth | `/api/auth/sign-up` created password users with no email verification; a later Clerk sign-up with the same verified email linked to that row, so the squatter's password signed in as the real owner | **FIXED** `0581083` |
| FRD-ONB-01 | **P1** | Onboarding | Wizard saves "Manager"/"Kitchen Chef" as roles with no permissions | **FIXED** `15afad1`, merged here in `52abd69` |
| FRD-SEC-02 | P2 | Tables, inventory UI | Stored XSS in three same-origin print windows; staff-editable text ran as script in whoever printed (e.g. the Owner) | **FIXED** `fd5c2f3` |
| FRD-AUTH-02 | P2 | Super Admin | Could assign HEAD_OFFICE/OUTLET_MANAGER (no permissions); could not assign MANAGER, INVENTORY_MANAGER, ACCOUNTANT | **FIXED** `b7c0cc6` |
| FRD-SUB-01 | P2 | Billing | Expired subscription still able to create sales via API/Android | **FIXED** `e2773cd` (POS/Android/wholesale) |
| FRD-SUB-02 | P2 | Guest QR | Guest orders not gated by subscription; public_qr cannot read Subscription | **BLOCKED**: needs a reviewed migration (SECURITY DEFINER check) |
| FRD-BUILD-01 | P2 | Build | Phase 9 web build fails wherever mobile deps aren't installed (Vercel) | **FIXED** `6a279cb` |
| FRD-DATA-01 | P2 | Production data | One active OUTLET_MANAGER membership has zero permissions | Owner decision (change the role in Super Admin; now possible) |
| FRD-DB-01 | P3 | DB | pg concurrent-query deprecation (breaks on pg@9) | **FIXED** `52fb3a6`: 0 warnings in a full E2E run (was 1 per process) |
| FRD-QR-01 | P3 | Tables | No UI to rotate a compromised QR code | **ADDED** `fd5c2f3` |
| FRD-QR-02 | P3 | Production data | 14 legacy-format QR tokens (48-bit / 20-char) | Owner: rotate them with the new button after deploy |
| FRD-QR-03 | P3 | DB | `qrToken` has no unique constraint | Needs a migration (BLOCKED) |
| FRD-PLAT-01 | P3 | Super Admin | Cloudflare usage "policy update" reported success while doing nothing | **FIXED** `82b19f9`: POST now answers 501 `NOT_IMPLEMENTED`. **PASS**: `test-frd-platform-cloudflare-stub.ts` 4/4 (403 without platform admin on GET and POST, 501 and no "updated" claim, GET summary intact, no UI consumer so no false success toast; fails on the previous code). The *feature itself* stays NOT IMPLEMENTED |
| FRD-WEB-01 | P3 | Web | No Content-Security-Policy header; Clerk loaded on marketing pages (~127 KB raw) | Open (CSP needs third-party allow-list testing) |
| FRD-TEST-01 | P2 | Tests | 51 `networkidle` waits broken by Clerk Protect polling | **FIXED** `3f6677b` (helper; no assertion removed) |
| FRD-API-01 | P3 | Guest QR | Public QR response returned internal tenant/outlet/table IDs, at the top level (`82b19f9` fixed only that) and nested in categories, items, add-on links/groups/options and the active order (8 paths) | **FIXED `f8095d9`, PASS** for the QR route (see §6a). Guest payment routes: verified by source inspection only |
| FRD-WEB-02 | P3 | Web | Pricing page fetched `/api/subscription-plans` twice when a saved plan was restored, and again on every plan click (the effect depended on the state it set). *Requested as "FRD-WEB-01"; renumbered because FRD-WEB-01 is the CSP finding.* | **FIXED** `82b19f9`. **PASS**: `tests/e2e/pricing` 4/4 on the fixed build; on the unchanged release build the saved-plan case fails (2 fetches, expected 1) |

## 6. Root-cause notes
- **FRD-SEC-01:** two authentication systems coexisted. The legacy JWT password path was kept for old users, but its sign-up stayed open without email verification. `getSession` linked a verified Clerk identity to any existing row by email and kept that row's password hash.
- **FRD-SEC-02:** print windows are built with `document.write` from template strings, so React's automatic escaping did not apply.
- **FRD-SUB-01:** entitlement checks lived in page components (`/app/pos`, dashboard), not in the API routes the Android app uses.
- **FRD-DB-01:** `Promise.all` over queries inside one interactive transaction sends several queries down one pg connection at once.
- **FRD-BUILD-01:** a test used `typeof import()` on a React Native module, which pulled it into the web type check.

- **FRD-API-01:** the first fix stripped three top-level objects. The menu comes from Prisma `include` (whole rows), so every nested row also carried `tenantId`/`outletId`. The E2E assertion added with the first fix caught it (tenant id found in the public JSON, run of `82b19f9`: 41 passed, 1 failed, 2 skipped).
- **FRD-WEB-02:** one effect restored the saved plan and fetched the plans, with `selected` in its dependency list; setting `selected` re-ran it.

## 6a. FRD-API-01, FRD-PLAT-01 and FRD-WEB-02 verification detail
**FRD-API-01 (public QR payload)**
| Check | Evidence | Result |
|---|---|---|
| No tenantId/outletId/tableId at any depth of `GET /api/qr/[token]` | E2E walks the whole parsed response (`findInternalScopeKeys`) and string-searches it for the real tenant, outlet and table ids | PASS |
| Same for the guest order response, the idempotent replay, and the payment-settle (PATCH) error response | E2E in the add-on test | PASS |
| Recursive unit test: 15 nested keys in the fixture, 0 after stripping; input not mutated; menu item / variant / add-on group / option ids and prices preserved; dates, null, empty values pass through; route wiring | `scripts/test-frd-public-payload.ts` 5/5 | PASS |
| Previous fix really was incomplete | same fixture through the old top-level-only logic leaves 8 nested keys | shown |
| Shared cached objects not mutated | the helper builds a copy; test asserts the cached rows still hold their `tenantId` | PASS |
| Server-side menu loading still has its ids | the route reads `cachedTableData.table.tenantId/outletId` unchanged; guest menu loads and orders succeed in E2E | PASS |
| Add-on groups and option ids still work | guest menu contains group and option ids; order succeeds with them | PASS |
| Guest order validation | unknown option, another restaurant's option, too many selections: all 400 with no order created | PASS |
| Client price tampering | client sends `pricePaise: 1`, `unitPricePaise: 1`, `totalPaise: 1`: server total 29,900 + 4,000 (DB prices) | PASS |
| Forged `groupId` | ignored: the server takes only the option id; stored against the real group id and name | PASS (behaviour documented; my first test assumed rejection and was wrong) |
| Server total equals persisted total | response `totals.subtotal` = persisted `subtotalPaise` = item `totalPaise` = 33,900 | PASS |
| Idempotency | same key replayed once and 6 times concurrently: one order id, exactly one new order row, no 5xx | PASS |
| Tenant isolation | the other restaurant's orders list does not contain the guest order | PASS |
| Guest payment routes (`create-intent`, `phonepe/initiate`, `phonepe/status`) | responses read in the source: they contain only the order's own id, order number, amounts and gateway fields | **PASS by source inspection plus a static guard** (`test-frd-public-payload.ts` scans every response literal in the three routes, 8/8 checks); **no E2E key scan** |

**FRD-PLAT-01:** the endpoint was only ever an orphan stub (no UI calls it). Behaviour and authorization checks are listed in the register row above. Authentication is unchanged: both handlers still call `getPlatformAdminSession` first.

**FRD-WEB-02 (pricing fetch count)**
| Case | Fixed build | Unchanged release build (`phase7-mobile-pos`, source identical to `c01971d`) |
|---|---|---|
| Plain load | 1 fetch, plans shown | 1 fetch, plans shown |
| Saved plan restored from cookie | 1 fetch, "Selected ✓" shown | **2 fetches (defect reproduced)** |
| API 500 / empty list | built-in plans shown, no crash | same |
| Remount (pricing → features → pricing) | 1 fetch per mount | 1 per mount |
| Click Growth: cookies `restronex_plan` and `restronex_checkout` set, `/get-started?plan=growth&cycle=MONTHLY` opens, no extra fetch | PASS | extra fetch after the click (same defect) |
React Strict Mode: `reactStrictMode: true` is set, but it double-invokes effects **only in development**. The tests run the production build, where the count is exactly as above; in `next dev` the fixed page would show two fetches per mount by design.
Test note: my first version clicked `nth(1)` of the "Get Started" buttons, but the page has four of them (three plans plus one more), so it opened Starter; the test was corrected to click inside the Growth card and assert the resulting URL.

## 7–8. Changes and commits (branch `audit/master-frd`, on top of `3f6677b`)
| Commit | Files |
|---|---|
| `6a279cb` build fix | `scripts/test-phase9-mobile-session-isolation.ts` |
| `0581083` P0 | `src/app/api/auth/sign-up/route.ts`, `src/app/api/auth/sign-in/route.ts`, `src/lib/auth.ts`, `tests/e2e/auth/legacy-auth-takeover.spec.ts`, `scripts/test-identity-tenant-outlet-rls-integration.ts` |
| `b7c0cc6` roles | `src/app/api/platform/users/route.ts`, `src/app/platform/users/UsersAdminClient.tsx`, `scripts/test-frd-assignable-roles.ts` |
| `e2773cd` subscription | `src/app/api/orders/route.ts`, `src/app/api/inventory/bulk-sales/route.ts`, `scripts/test-orders-rls-integration.ts` |
| `52fb3a6` pg | `src/lib/db.ts`, `scripts/test-frd-pg-serialized-queries.ts` |
| `fd5c2f3` XSS + rotate QR | `src/lib/html-escape.ts`, `src/components/app/tables/TableQrModal.tsx`, `src/components/app/tables/TablesClient.tsx`, `src/components/app/inventory/PurchaseOrderManager.tsx`, `scripts/test-frd-print-window-escaping.ts` |
| `2a78a23` test alignment | `scripts/test-phase56-security.ts`, `scripts/test-authorization.ts`, `scripts/test-phase59-inventory-rls.ts` |
| `52abd69` merge | P1 onboarding staff-role fix from `audit/final-customer-handover` (`15afad1`), its tests and the handover reports |
| `82b19f9` P3s (first pass) | `src/app/api/qr/[token]/route.ts`, `src/app/api/platform/cloudflare-usage/route.ts`, `src/components/marketing/PricingSelector.tsx` |
| `f8095d9` FRD-API-01 deep strip | `src/lib/public-payload.ts` (new), `src/app/api/qr/[token]/route.ts`, `scripts/test-frd-public-payload.ts`, `tests/e2e/tables/tables-qr.spec.ts` |
| `afd7129` tests | `tests/e2e/pricing/pricing-plans.spec.ts`, `scripts/test-frd-platform-cloudflare-stub.ts` |
| `bfcd265` tests | `tests/e2e/tables/tables-qr.spec.ts` (order, replay and PATCH responses) |
| `dd19923` test | static guard that guest payment route responses carry no scope ids |
| `7767c4d` P0 follow-up | `src/lib/security/legacy-credentials.ts`, `src/lib/security/jwt.ts`, `src/lib/auth.ts`, `src/app/app/layout.tsx`, `next.config.ts`, `scripts/test-frd-legacy-session-guard.ts`, identity harness scenario 19 |
| `f034727` P0 hardening | `src/app/api/webhooks/clerk/route.ts`, `src/app/staff/auth-callback/route.ts`, `legacy-credentials.ts` (`decideClerkLink`), identity harness scenario 18, guard tests |
| `ab69b2c` docs and proofs | `reports/db-proposals/*`, `reports/P0-DEPLOYMENT-AND-ROLLBACK-PLAN.md`, `scripts/test-frd-db-proposals.ts` |

Every fix has a regression test that **fails on the previous code**, demonstrated for SEC-01 (E2E), SUB-01 (200 ≠ 402), SEC-02 (unescaped interpolations listed) and roles.

## 9. Test evidence (20 Dec 2026, port 3010, Staging Clerk dev instance, isolated local PostgreSQL)
| Suite | Result |
|---|---|
| TypeScript (web, also without mobile deps) / mobile | PASS / PASS |
| ESLint | 0 errors; `eslint src tests` 442 warnings vs 444 on the release; 0 warnings on lines added by this branch |
| `next build` | PASS |
| Browser E2E, full suite, 0 retries, final build (source `f8095d9`) | **47 passed, 0 failed, 2 skipped** (opt-in load + web-vitals profiles), exit 0, 12.3 min |
| Database / RLS regression, 50 suites incl. `test-postgres-rls` 13, orders 13, identity/tenant/outlet 19/19, payments-checkout-QR 20/20, floor-KDS 22, inventory 10/10, staff-customer 15, authorization all checks (disposable PG 17, port 55600; no clashes with the self-hosting suites) | **50/50** |
| Unit/script: session isolation 14, Tamil receipt 8, print orchestrator 15, roles 4, pg queue 2, print escaping 4, WhatsApp token 6 | all PASS |
| Local server log during the final E2E | 0 pg deprecation warnings, 0 unhandled errors |


### Run history (every failed, skipped or re-run result)
| Run | Source | Result | Cause / action |
|---|---|---|---|
| E2E full (first) | `fd5c2f3` | 42 passed, 0 failed, 1 skipped | pre-merge baseline |
| E2E onboarding + staff + auth after merging the P1 fix | `52abd69` | 12 passed, 1 failed; passed on re-run | pinned Clerk Protect IP (hotspot DNS workaround) gave an SSL error |
| E2E full | `82b19f9` | **41 passed, 1 failed, 2 skipped**, exit 1 | **real**: tenant id inside the public QR JSON, nested ids (FRD-API-01 unresolved) → deep strip `f8095d9` |
| Pricing + tables/QR, on the rebuilt final source | `f8095d9` | 7 passed, 2 failed | (a) pricing remount test clicked the wrong "Get Started" button (my index mistake, page has 4 buttons) → test corrected; (b) add-on test expected a forged `groupId` to be rejected, but the server ignores client group ids by design → test corrected to assert the real group is stored |
| Pricing + tables/QR | `f8095d9` | 9 passed | |
| E2E full, final build | `f8095d9` (+ test-only commits) | **47 passed, 0 failed, 2 skipped**, exit 0 | |
| Tables spec with response assertions | `bfcd265` | 5 passed | same build |
| Pricing spec on the unchanged release build | `c01971d` code | 2 passed, **2 failed (the defect)** | saved plan: 2 fetches, after click: 3 |
| DB regression (earlier, first merged run) | `fd5c2f3` | 43/47: 3 failed from fixtures and old assertions now contradicted by FRD-SEC-01/SUB-01 (updated in `2a78a23`, none relaxed), 1 from a PostgreSQL port clash | |
| DB regression, final | `f8095d9` | **50/50** | |
Skipped tests are exactly the two opt-in profiles (`RUN_LOAD_TEST`, `RUN_WEB_VITALS`); no test is skipped, filtered, retried or flaky in the final run (retries disabled).

Caveat: the E2E used the opt-in resolver workaround for `cdn.protect.clerk.com` (hotspot DNS). The parallel verification session saw 2 TLS failures per run from that workaround after the host changed IP. **A clean run on router Wi-Fi is still required for the release gate.** The final full run above had no Clerk TLS errors, but it still used the workaround.

## 10. Database and security
- RLS + FORCE RLS 79/79 on Production and Staging; 315 policies; app role NOBYPASSRLS/NOSUPERUSER; 0 security advisors (read-only checks earlier today).
- 125 API routes scanned: each is guarded (staff, platform with 2FA, cron secret, webhook signature) or public by design (health, QR token, invoice token, sign-in, app download).
- Raw SQL is parameterised everywhere; no `eval`; `dangerouslySetInnerHTML` is used only for static or `JSON.stringify` content.
- Production (read-only): 0 Clerk-linked users with a password hash, so FRD-SEC-01 has not been exploited. 1 legacy password user (non-Clerk) still works.

## 11. Performance (measured)
- Phase 9 (same base): authenticated TTFB 380–580 ms → 10–20 ms; POS interaction ≤ 48 ms (≤ 32 ms at 4× CPU throttle); CLS < 0.1 on all profiled pages.
- Home initial JS 387 KB gzip.
- Handover load test (local, single server): guest menu 1,482 req/s at p99 152 ms with 0 errors; 25 simultaneous duplicate POS orders produced 1 order.
- **No claim of 5,000 concurrent users**: not measured on Production infrastructure (Vercel Hobby, Supabase Free).

## 12. External integrations
| Integration | Status |
|---|---|
| Clerk | PASS (Production config verified read-only; device verification works) |
| Razorpay | PASS in test/mock mode; live: BLOCKED (no real charges) |
| Sentry | Configured (fallback DSN); alert delivery NOT TESTED |
| WhatsApp invoices | NOT CONFIGURED (Meta app, verification, template, env) |
| Swiggy / Zomato | NOT CONFIGURED |
| Email (transactional) | NOT TESTED |
| Cloudflare R2 | NOT CONFIGURED (menu images use Supabase Storage, which works) |

## 12a. Unresolved findings (as of the final verified build)
No P0 or P1 software defect is open on this branch. Open items:
| ID | Sev | Why it is still open |
|---|---|---|
| FRD-SUB-02 | P2 | Guest QR orders are not blocked for an expired subscription. Reviewed and tested proposal in `db-proposals/` (function + route patch); awaiting owner approval, not applied |
| FRD-DATA-01 | P2 | One existing Production membership has a role with no permissions; changing it is an owner decision (possible in Super Admin after deploy) |
| FRD-QR-02 | P3 | 14 Production QR tokens use the old, shorter formats; rotate with the new button after deploy |
| FRD-QR-03 | P3 | `qrToken` has no unique constraint. Reviewed and tested proposal in `db-proposals/` (CONCURRENTLY index); awaiting owner approval, not applied |
| FRD-WEB-01 | P3 | No Content-Security-Policy header; Clerk script loaded on marketing pages |
| FRD-PLAT-01 | P3 | The 501 is honest, but the Cloudflare policy feature itself does not exist |
| FRD-API-01 (coverage gap) | P3 | Guest payment routes (`create-intent`, `phonepe/*`) are covered by source inspection and a static response-literal guard, not by an E2E key scan (needs live or mocked gateway flows) |
| Browser gate | closed with caveat | Clean 47/0/2 on `f034727` with no DNS workaround, on an iPhone hotspot with manual public DNS (approved alternative). Router-Wi-Fi compatibility remains unproven |
| External | gate | Physical devices, live payments, WhatsApp/Swiggy/Zomato, Supabase backups |

## 13. Physical-device acceptance
**BLOCKED:** EC58B printer, Android phone, iPhone browser, real UPI/Razorpay payment. Checklists: `PHASE-9-CLIENT-ACCEPTANCE-CHECKLIST.md`, `PHYSICAL-DEVICE-ACCEPTANCE-CHECKLIST.md` (audit branch), `PHASE-6M-*` (gate session).

## 14. Outstanding owner actions
1. ~~Merge the P1 onboarding fix~~: done (`52abd69`).
2. Connect the Mac to router Wi-Fi and tell me (IP must not start with `172.20.10`) so the browser gate can run without the DNS workaround (`FINAL-RELEASE-GATE.md` Gate 3 lists the exact command).
3. Review and approve (or decline) the two proposals in `reports/db-proposals/PROPOSALS.md`; take a manual backup before any Production DDL. Warn the restaurant whose grace ends 26 Dec 2026.
4. Change the existing OUTLET_MANAGER membership to a real role (Super Admin, after deploy).
5. Rotate the 14 legacy QR codes (new button, after deploy) and reprint the stickers.
6. Physical acceptance: EC58B, phone, real payment.
7. Supabase backups (Free plan: manual only) and the paid-plan decision.
8. Approve a Production web deploy of this branch using `P0-DEPLOYMENT-AND-ROLLBACK-PLAN.md`, and publishing APK 1.2.2 (separately gated).
9. Run `OWNER-ACCEPTANCE-CHECKLIST.md` on the physical phone and printer.

## 15. Deployment readiness
- **Web:** this branch (now including FRD-ONB-01, merge `52abd69`) is software-ready, with all automated gates green locally, once a full E2E run on router Wi-Fi is clean. No database migration is required for any fix here.
- **Android:** APK 1.2.2 (`ff1ac6a2`) is unaffected by the web fixes (it uses the same APIs). Its own gate stays NOT READY TO PUBLISH pending physical tests.

## 16. Rollback
- **Web:** promote the current Production deployment `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb` (no schema change to undo).
- Disabling legacy sign-up only affects the `/api/auth/sign-up` endpoint; nothing in the live UI uses it (owners sign up through Clerk).
- The subscription gate can be rolled back per route by removing `requireSubscription`.

## 17. Final recommendation
**Software fixes are verified: browser suite on `f8095d9`, database/script/type/lint/build gates re-run on `f034727` (§1a); the browser suite must be re-run on the final source on router Wi-Fi. Production release is NOT yet approved.** The P0 account-takeover hole exists in Production today, so the highest-priority action is a gated web deploy of this branch (P1 onboarding fix now merged), after one clean full E2E run on router Wi-Fi. Physical-device acceptance and live integrations remain separate owner-run gates.
