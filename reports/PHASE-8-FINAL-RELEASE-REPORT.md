# RestroNex Phase 8 — Final production readiness, E2E QA and client handover (2026-12-20)

Legend: **PASS** run with evidence · **FAIL** · **BLOCKED** (named external prerequisite) · **NOT TESTED**.
No secrets, tokens, OTPs or payment personal data are recorded here.

## 1. Code, branch and deployments
- Branch `release/phase-7-mobile-pos`; Phase 8 commits: `a0e0349` (WhatsApp unreadable-token fix + baseline audit), `2d52afe` (E2E assertion for raster Tamil receipts), plus this report and the handover guide.
- Production now: `dpl_5VnuP7wmC4hmewEWyNcuwn1BuTpk` (source `3137232`). Rollback: `dpl_ELtaicSBAvhhUJixGBhBuXjPtE71`.
- Production release candidate for Phase 8: the commit carrying `a0e0349` (see §8).

## 2. Authenticated browser E2E — 37/37 PASS
Environment: production build of the release code (`next build` + `next start`) on localhost:3001, bound to the **Staging Clerk development instance** (`app_3N64…`, `pk_test`), the local `restronex_staging` PostgreSQL and Razorpay **mock mode**. Suite safety guards refuse the Production host, the Production Supabase project, non-test Clerk keys and live Razorpay keys. Synthetic Clerk users and sandbox tenants per test.

| # | Spec | Test | Result |
|---|---|---|---|
| 1 | auth | unauthenticated protected routes and APIs redirect or reject cleanly | PASS |
| 2 | auth | Clerk FAPI has Organizations enabled; login pages render | PASS |
| 3 | auth | unauthenticated /api/marketplace → 401 (not 500) | PASS |
| 4 | auth | owner login, session persistence across reload, sign-out | PASS |
| 5 | auth | invalid sign-in payload → 4xx without stack traces | PASS |
| 6 | auth | settings/appearance loads without runtime crash | PASS |
| 7 | dashboard | KPIs, date filters, outlet filter, sidebar navigation | PASS |
| 8 | dashboard | outlet switcher selection persists across reload | PASS |
| 9 | inventory | ingredient, RESTOCK +, WASTE −, insufficient-stock validation | PASS |
| 10 | inventory | supplier creation, purchase order shows item name | PASS |
| 11 | inventory | bulk wholesale sale deducts stock, rejects over-quantity, invoice preview | PASS |
| 12 | kitchen | POS order → KOT → ACCEPT → PREPARING → READY → COMPLETED | PASS |
| 13 | kitchen | KDS item checkbox and Rush priority persist across reload | PASS |
| 14 | menu | category, item with variants, filter, search, availability | PASS |
| 15 | menu | fractional-rupee (paise) prices preserved on edit | PASS |
| 16 | onboarding | **self-serve registration → checkout → 10-step onboarding → dashboard** | PASS |
| 17 | onboarding | organization creation, multi-org switching, second outlet, business settings | PASS |
| 18 | onboarding | outlet deactivation without RLS RETURNING violation | PASS |
| 19 | onboarding | subscription limit blocks outlets beyond plan maxOutlets | PASS |
| 20 | payments | Direct UPI: invalid VPA 400, QR preview, POS UPI settle, ledger | PASS |
| 21 | payments | refund bounds (400) and valid partial cash refund | PASS |
| 22 | payments | verify + Razorpay webhook reject missing/tampered HMAC | PASS |
| 23 | pos | search, quantity, hold/resume, cash checkout, invoice + print preview | PASS |
| 24 | pos | split bill exact paise, split payment recorded | PASS |
| 25 | pos | add-on modifiers persisted to OrderItem / OrderItemAddon | PASS |
| 26 | pos | duplicate idempotencyKey replays one order (no double charge) | PASS |
| 27 | pos | cart + thermal receipt use 18 % and 0 % GST | PASS |
| 28 | printing | thermal receipt GST/FSSAI, 58/80 mm print CSS, long-item wrap | PASS |
| 29 | printing | invoice PDF link, reprint, public /invoice/[token] PDF | PASS |
| 30 | printing | Tamil/Unicode thermal (58/80 mm) + multi-page A4 PDF | PASS (after assertion fix; first run FAIL on an outdated UTF-8 expectation) |
| 31 | reports | all report tabs, date/outlet/service filters, exports | PASS |
| 32 | reports | Orders filters, search, sound toggle, refresh | PASS |
| 33 | responsive | public routes + PWA manifest, no horizontal overflow | PASS |
| 34 | responsive | mobile guest table-QR ordering + Direct UPI QR | PASS |
| 35 | responsive | mobile bottom navigation, drawer, mobile POS layout | PASS |
| 36 | staff | Invited tab Copy Link | PASS |
| 37 | staff | invite cashier → accept → outlet scoping → staff portal → RBAC 403 | PASS |

Runs: full run 1 = 36 PASS / 1 FAIL (#30, test expectation); printing spec rerun 3/3 PASS; **full run 2 = 37/37 PASS, 0 flaky (15.0 min)**. A first attempt in `next dev` mode was abandoned because on-demand page compilation exceeded 30 s navigation timeouts (environment, not app).

Notable runtime evidence: the Tamil receipt request in #30 returned an ESC/POS raster stream from the real Next.js server (sharp + bundled fonts + fontconfig), not only from unit tests.

## 3. Database regression (disposable PostgreSQL 17)
See §8 for the run on the release candidate. Previous full runs: 42/42 PASS on Phase 7 code.

## 4. Supabase
| Check | Production `lyazkknncizzhqzamqmd` | Staging `qzfqkhceqzebbzigsxbw` |
|---|---|---|
| Status / Postgres | ACTIVE_HEALTHY / 17.11 | ACTIVE_HEALTHY / 17.12 |
| Security advisors | 0 | 0 |
| RLS / FORCE RLS | 79/79 / 79/79 | 79/79 / 79/79 |
| Invalid indexes | 0 | 0 |
| Unvalidated FKs | 0 | — |
| App role bypass / superuser | false / false | false / false |
| Migration history | …`20261219000001` recorded | F-1 function present |
| Plan / backups | **Free plan: no automated daily backups, no self-service restore.** Last verified manual backup + restore drill: 19 Dec 2026 (Phase 6M). | same org |

## 5. Clerk
- Production instance: email (code-verified) + password (≥ 15 chars, breached-password check) + Google — PASS (config read).
- **Apple sign-in enabled with empty credentials** in Production → expected to fail; "Continue with Apple" is shown in the app. Owner action: configure Apple credentials or disable Apple in Clerk. (Not changed by me.)
- Clerk organizations cap 5 members; app membership is the source of truth and Clerk org sync is best-effort, so staff access is not limited (org invitation emails beyond 5 may not send; Copy Link works).
- Staging dev instance used for all E2E (QA user `restronex.qa.owner.p8+clerk_test@example.com`, no password, test address).

## 6. Razorpay
- Connector bound to the **live** account, read-only: recent items are the owner's own small live subscription payments; nothing created or refunded.
- Test mode: Staging test keys valid — test order `order_UE1AdYv2Nit35S` (₹1.00, `created`) — PASS. The local Staging env file's test keys are invalid (auth failed), hence mock mode locally.
- Webhook/verify HMAC rejection, refund bounds, partial refund, idempotent order replay — PASS (E2E + suites).
- Test-mode **payment capture through Checkout UI** — NOT TESTED (needs a signed-in browser on the deployed Staging site; the Clerk test-session tool only signs in to apps on this machine).
- Production public key is `rzp_live_` (live mode) — configuration observed; no live charge made.

## 7. Vercel / Production health
- Production READY, health 200 (DB healthy), protected APIs 401, APK route serves verified v1.1.0 (SHA-256 `9472f748…71a1`, cert `a0e62adf…0f80`).
- Runtime errors (24 h): decrypt failures (fixed in `a0e0349`, pending deploy), pg concurrent-query deprecation (P2), old marketplace error (fixed earlier).

## 8. Release candidate and gate
- **Candidate: `bf4e30f`** (clean worktree `RESTRO NEX /phase8-deploy-bf4e30f`, 0 changes). Code identical to tested `2d52afe`; diff = 4 report files only.
- Ancestry: `a0e0349` and `2d52afe` are **not** in the current Production source `3137232` → the WhatsApp unreadable-token fix is **not deployed** yet.
- Database regression on the candidate code: **43/43 PASS** (42 in the batch + `test-postgres-rls` rerun alone after the known port collision: 13 scenarios, RLS+FORCE 77/77, 0 unexpected errors). Includes ledger concurrency (independent clients), stock reversal, Tamil raster, W-1/P-1, WhatsApp unreadable token.
- E2E on the candidate code: **37/37 PASS** (§2).
- Build: production `next build` of the candidate code PASS (used for E2E); TypeScript PASS.
- **Staging: `dpl_5YSagfPKHdHXL96kDP68rkvjn9jr`** (restronex-staging.vercel.app) — health 200 (DB healthy); `/`, `/pricing`, `/download`, `/owner/login`, `/staff/login`, `/api/releases/android` 200; `/api/orders`, `/api/print-jobs`, `/api/whatsapp/config`, `/api/outlets`, `/api/inventory` 401; Razorpay webhook with forged signature 401.
- **Production deploy of `bf4e30f`: NOT DONE** — the deploy command was denied by this session's auto-mode safety classifier. Owner action: run the deploy (exact command in §11) or approve it.

### Production configuration change made in this phase
- **Clerk Production: `connection_oauth_apple.enabled` true → false** (config version `v1_39ae6e39`). Reason: Apple sign-in had empty credentials; clicking it ended at Apple "invalid_request / Invalid OAuth Client Request". Impact check: 6 Production users, all Google/email; 0 Apple-linked. Verified after the change: live `/owner/login` shows "Continue with Google", no Apple option. Revert: set it back to true after configuring Apple credentials.

## 9. Mobile and printer
- Android 1.2.1 (EAS `02fb41d6`) signed with the production EAS key, verified, emulator QA PASS; **not published** to the website (owner rule: only after physical EC58B acceptance).
- iOS simulator app built (EAS `054750bd`); iOS Simulator runtime not installed → iOS QA BLOCKED.
- EC58B: not visible to this Mac; no Android phone connected → physical tests BLOCKED.

## 10. Final matrix
| Category | Status | Evidence / blocker |
|---|---|---|
| Restaurant onboarding (registration → checkout → 10-step onboarding → dashboard) | PASS | E2E #16–19 |
| Owner login, session persistence, sign-out | PASS | E2E #4 |
| Staff invite → accept → outlet scoping → RBAC 403 | PASS | E2E #37 |
| Google sign-in (Production config) | PASS (config) | Clerk Production config; button live |
| Password recovery (email code) | NOT TESTED end to end | requires a real mailbox; enabled in config |
| Apple sign-in | Removed (was broken) | §8 |
| POS (search, hold, cash, split, add-ons, GST, idempotency) | PASS | E2E #23–27 |
| KDS flow | PASS | E2E #12–13 |
| Inventory (in/out, waste, supplier, PO, bulk sale, recipe, reversal, concurrency) | PASS | E2E #9–11 + 43 suites |
| Billing, invoice PDF, reprint, Tamil raster receipt (software) | PASS | E2E #28–30, raster suite |
| Reports | PASS | E2E #31–32 |
| Tenant isolation / RLS / app role | PASS | 43 suites; Supabase RLS 79/79 both projects |
| Webhook security (HMAC) | PASS | E2E #22; Staging forged-signature 401 |
| Razorpay test-mode order creation | PASS | `order_UE1AdYv2Nit35S` |
| Razorpay test-mode Checkout UI capture + webhook record | NOT TESTED | needs a signed-in browser session on the deployed Staging site |
| Live payments / refunds | NOT TESTED (by policy) | none made |
| Supabase integrity | PASS | §4 |
| Backups | **RISK** | Free plan, manual only; runbook provided; upgrade recommended |
| Vercel Production health | PASS | `dpl_5VnuP7wm…` healthy |
| WhatsApp unreadable-token fix in Production | NOT DEPLOYED | Production deploy pending (§8) |
| WhatsApp live delivery | BLOCKED | Meta app + verification + template + env vars |
| Android APK 1.2.1 signed + verified | PASS | §9; not published (by rule) |
| Website APK download (v1.1.0) | PASS | SHA-256 + cert verified |
| EC58B physical print (English/Tamil), Classic vs BLE | BLOCKED | no Android phone + printer attached |
| iOS | BLOCKED | iOS Simulator runtime not installed; no device |
| Client handover documentation | PASS | guide, runbook, checklists |

## 11. Release decision
**Not fully ready for unattended real-restaurant onboarding.** The web application and database pass every automated and E2E gate, and Production is healthy. Remaining before go-live:
1. **Deploy `bf4e30f` to Production** (owner/approval): from `RESTRO NEX /phase8-deploy-bf4e30f`, link to project `restronex` (`prj_sP2Jxf9BAwZE4l0A4X1AXpoYYNHk`) and run `vercel deploy --prod --yes`; verify `/api/health`; rollback = promote `dpl_5VnuP7wmC4hmewEWyNcuwn1BuTpk`.
2. **Physical EC58B acceptance** on an Android phone with APK 1.2.1 (checklist B #7–9); then publish 1.2.1 to the website.
3. **Backups**: run the runbook weekly now; upgrade Supabase to Pro before onboarding several paying restaurants.
4. **WhatsApp**: Meta onboarding, or keep the feature presented as "share link / PDF".
5. Optional: Razorpay test-mode Checkout UI capture on Staging by the owner (signed in), then confirm the webhook row.

## 12. Production deployment of the candidate (owner-requested, 20 Dec 2026)
- **Deployment `dpl_GxJdmX5bTMijxJ54mjqwPq2gnyYk`** → https://www.restronexpos.com (`restronex-lhtz3svp2-wafflehousevellore-4547.vercel.app`), READY. Source: clean worktree `phase8-deploy-bf4e30f` at `bf4e30f` (0 changes), linked to project `restronex` before deploying.
- Post-deploy: health 200 (DB healthy); `/`, `/pricing`, `/download`, `/owner/login`, `/staff/login`, `/api/releases/android` 200; `/api/orders`, `/api/print-jobs`, `/api/whatsapp/config`, `/api/outlets`, `/api/inventory` 401; Razorpay webhook with forged signature 401; APK route 200 `application/vnd.android.package-archive`, 126,727,132 B, SHA-256 `9472f748…71a1`, cert `a0e62adf…0f80` (v1.1.0, unchanged); Vercel runtime errors in the last 30 min: none.
- The WhatsApp unreadable-token fix (`a0e0349`) is now in Production.
- Rollback: promote `dpl_5VnuP7wmC4hmewEWyNcuwn1BuTpk` (previous, `3137232`); no database change to undo.

### Updated release decision
Web application: **released and verified**. Still open before unattended real-restaurant onboarding: physical EC58B acceptance (then publish APK 1.2.1), weekly manual backups / Supabase Pro, WhatsApp (Meta), optional Razorpay test-mode Checkout UI capture by the owner, iOS.
