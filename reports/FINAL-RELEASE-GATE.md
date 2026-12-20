# Final Release Gate (20 Dec 2026)

This gate decides two things:
- **Gate 1:** whether the version **currently on Production** may be handed to the first restaurant.
- **Gate 2:** whether the audit branch may be deployed.

**This audit deployed nothing.** Gate 2 needs a separate, explicit owner approval.

## Gate 1 — Current Production (`dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb`, code `c01971d`)
| # | Criterion | Result |
|---|---|---|
| 1 | Production serves a known, reviewed commit | ✅ 68/68 deployed source files identical to `c01971d` |
| 2 | Full E2E on that code, retries 0 | ✅ 41/41 |
| 3 | DB / RLS regression | ✅ 44/44 suites (audit branch; DB layer identical to release) |
| 4 | RLS + FORCE RLS on every Production table; app role cannot bypass | ✅ 79/79, NOBYPASSRLS |
| 5 | Security advisors | ✅ 0 |
| 6 | Unauthenticated APIs, forged webhooks and forged QR tokens rejected on Production | ✅ |
| 7 | No P0 open | ✅ none |
| 8 | P1 open on Production | ⚠️ **P1-1**: wizard "Manager"/"Kitchen Chef" get no permissions. **Workaround:** add those staff via Staff → Invite. |
| 9 | Duplicate-order protection under concurrency | ✅ 25 → 1 |
| 10 | Rollback target exists | ✅ `dpl_GxJdmX5bTMijxJ54mjqwPq2gnyYk` |
| 11 | Backup before onboarding | ⏳ **Owner action**: manual backup (Free plan, no automated backups) |
| 12 | Physical acceptance (Android phone, EC58B printer, iPhone, payment) | ⏳ **BLOCKED**: run `PHYSICAL-DEVICE-ACCEPTANCE-CHECKLIST.md` with the restaurant |

**Gate 1 verdict:** pass **with conditions** (items 8, 11, 12).

## Gate 2 — Deploying `audit/final-customer-handover`
| Item | Value |
|---|---|
| Code change | `15afad1`: onboarding role options + `normalizeAssignableStaffRole` (3 source files). No migration, no env change, no schema change. |
| Tests added | `scripts/test-onboarding-staff-roles.ts` (5/5); onboarding E2E wizard-role assertions (6/6 with staff specs); opt-in load test |
| Production impact | New wizard staff only. Existing memberships unchanged (P2-2 stays an owner decision). |
| Required before deploy | 1. Owner approval in writing. 2. Merge into the release branch. 3. Full E2E 41/41 + DB 44/44 on the merged commit. 4. Deploy from a clean worktree. 5. Smoke: health, 13 public pages, 401s. 6. Record the new deployment ID and rollback target. |
| Rollback | Promote `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb` |
| Cost | None (no paid service involved) |

**Gate 2 verdict:** ready to deploy **after owner approval**; not deployed.

## APK
APK 1.2.1 stays unpublished until a physical EC58B print is evidenced (standing rule). The website keeps serving 1.1.0.

## Gate 3 — Deploying `audit/master-frd` (added by the master FRD audit, 21 Dec 2026)
Branch `audit/master-frd`, HEAD `bfcd265`. Everything under test was built from source `f8095d9`; later commits (`afd7129`, `bfcd265`) add test files only. **Nothing is deployed.** Full evidence: `RESTRONEX-MASTER-FRD-AUDIT-AND-REMEDIATION.md` §6a and §9.

| # | Criterion | Result |
|---|---|---|
| 1 | Production build, `tsc` (web and mobile), ESLint | ✅ build passes; 0 type errors; 0 lint errors (`src tests`: 442 warnings vs 444 on the release; 0 on added lines) |
| 2 | Full browser suite, retries 0, final build | ✅ **47 passed, 0 failed, 2 skipped** (opt-in profiles), exit 0 |
| 3 | Database / RLS regression | ✅ **50/50** (postgres-rls 13, orders 13, identity 19/19, payments-QR 20/20, floor-KDS 22, inventory 10/10, staff-customer 15, authorization all) |
| 4 | P0 (legacy password sign-up takeover) | ✅ fixed `0581083`; E2E fails on the old code, passes now |
| 5 | P1 (wizard staff roles) | ✅ fixed, merged `52abd69` |
| 6 | Public QR payload has no tenant/outlet/table ids at any depth (FRD-API-01) | ✅ `f8095d9`; recursive unit test and E2E on the GET, order, replay and PATCH responses. Guest payment routes: source inspection only |
| 7 | Guest add-on ordering: valid, invalid, cross-tenant, tampered prices, totals, idempotency | ✅ E2E |
| 8 | Cloudflare policy stub honest (501), auth unchanged (FRD-PLAT-01) | ✅ 4/4 |
| 9 | Pricing fetches once (FRD-WEB-02); defect reproduced on the release build | ✅ 4/4 fixed build; release build fails 2 of 4 |
| 10 | Database migration, env var or Production setting change required | ✅ none |
| 11 | **Browser suite on router Wi-Fi without the DNS workaround** | ⏳ **owner/environment**: run `PLAYWRIGHT_RETRIES=0 npx playwright test --project=chromium` against a production build with no `PLAYWRIGHT_HOST_RESOLVER_RULES` |
| 12 | Owner approval to deploy; deploy from a clean worktree | ⏳ **owner** |
| 13 | Physical acceptance (EC58B, phone, real payment) | ⏳ BLOCKED |

**Gate 3 verdict:** software gates pass. Deploy after items 11 and 12. Rollback: promote `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb`.

## Gate 3 addendum (21 Dec 2026, source `f034727`)
| # | Criterion | Result |
|---|---|---|
| 14 | P0 follow-ups: squatter's old legacy session; unverified-email / other-Clerk-user linking | ✅ `7767c4d`, `f034727`; identity **21/21**, guard **14/14** (both fail on previous code) |
| 15 | `tsc`, `npm run lint`, `next build` on `f034727` | ✅ 0 type errors; 0 lint errors (448 warnings); build passes |
| 16 | Database / RLS and script regression on `f034727` | ✅ **52/52 exit 0** |
| 17 | **Browser suite on the final source** | ✅ **47 passed, 0 failed, 2 skipped (opt-in perf profiles), 0 retries, exit 0** on source `f034727` (HEAD `e9e2067`, docs-only after). **Network: iPhone hotspot (`172.20.10.2`), approved DNS-based alternative, NOT router Wi-Fi.** See addendum 2 |
| 18 | DB proposals (QR uniqueness, guest-order entitlement) | ✅ reviewed and verified on a disposable DB (13/13); ⏳ **owner approval, NOT applied** |
| 19 | Exact deploy and rollback plan | ✅ `P0-DEPLOYMENT-AND-ROLLBACK-PLAN.md` |
| 20 | Owner acceptance checklist | ✅ `OWNER-ACCEPTANCE-CHECKLIST.md`; ⏳ physical tests not performed |

**Addendum verdict:** the P0 takeover is live in Production until a gated deploy. Deploy only after items 12, 17 and owner approval of the plan; no migration is needed for the P0.

## Gate 3 addendum 2: browser gate on the iPhone hotspot (21 Dec 2026)
Owner-approved alternative to the router-Wi-Fi requirement (DNS-based verification). **This is not proof of router-Wi-Fi compatibility.**
- Network: iPhone Personal Hotspot, `en0` `172.20.10.2`, gateway `172.20.10.1`.
- Resolver actually used: `1.1.1.1` / `8.8.8.8`, **set manually on the Wi-Fi network service** (the hotspot's own DNS returns nothing for `*.client.protect.clerk.com`). This is a system setting, not a test or app workaround; it is disclosed because it differs from the DHCP-provided DNS.
- DNS and HTTPS: 6 rounds over about 3.5 minutes (`browser-gate-2026-12-21-dns-checks.log`) for `cdn.protect.clerk.com` and 3 distinct real `*.client.protect.clerk.com` hosts captured from the app's own pages. Every lookup resolved through the system resolver (addresses rotate between queries) and every HTTPS request verified its certificate (`ssl_verify=0`, HTTP 404 on `/`, expected).
- No override: `PLAYWRIGHT_HOST_RESOLVER_RULES` unset (log header confirms), `/etc/hosts` has only defaults, no shell-rc or config override.
- Run: `PLAYWRIGHT_RETRIES=0 npx playwright test --project=chromium` against `next start -p 3010` of the production build (`.next/BUILD_ID` 01:12; source identical to `e9e2067` apart from reports). Working tree clean, no test changes. Result **47 passed, 0 failed, 2 skipped** (`load.perf`, `web-vitals.perf`, opt-in profiles), 11.0 min, process exit code 0 (`browser-gate-2026-12-21-iphone-hotspot.log`). Local PostgreSQL and Staging Clerk dev instance only; nothing deployed, no Production access.
