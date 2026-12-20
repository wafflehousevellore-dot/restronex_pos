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
