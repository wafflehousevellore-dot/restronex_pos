# Integration plan: security hotfix and redesigned UI

23 December 2026. The owner approved the design at `2d1c0f1`. **This is a plan. Nothing in it has been run: no push, merge, deployment or change to a release branch.**

> **Progress, 23 December:** the owner chose to create and test the combined branch. Steps 1 and 2 of section 4 are done: see [the results](RELEASE-REDESIGN-TEST-RESULTS.md). Everything from step 3 on still needs approval.
>
> **Later on 23 December:** the faster sales and time fix (`perf/sale-speed`, `d2f8354`) were added to `release/redesign` at the owner's request. The version to deploy as release 3 is now `6ef5e4a`. Staging already runs those two changes (`b720ecd`), so do not deploy an older redesign commit there: it would remove them.

## 1. Recommendation

Three Production releases, in this order:

| # | Release | Commit | What changes for restaurants |
|---|---|---|---|
| 1 | Security hotfix, alone | `4467cf8` (frozen, already checked on Staging up to payment) | Nothing visible |
| 2 | Billing and access fixes | `b88a262` (already checked on Staging up to payment) | Correct bills, day-end and outlet menus; servers move to Dublin |
| 3 | Phone app **and** redesign together | New branch `release/redesign`, section 4 | New look, installable app |

**Why the hotfix goes alone and first.** 13 of its 19 security fixes are missing from the live site and 3 are partial. It changes 15 source files and nothing visible, so it is quick to check and to undo. The redesign changes 288 files and must not delay it.

**Why the phone app and redesign go together.** The redesign is built on the phone app and restyles it. Released separately, restaurants would see two new looks in a row, and the phone app's own colours would be tested on real phones only to be replaced. The cost: a fault in this release takes longer to trace, because it holds two changes.

**Alternative:** release `2aa72eb` (phone app, already checked on Staging) as number 3 and the redesign as number 4. That means one more backup, build and go-live, but smaller steps.

## 2. How the versions relate

| Question | Checked result |
|---|---|
| Does the redesign contain the security hotfix? | **Yes, by content.** Every source line the hotfix added to the live code is present in the redesign |
| Do the hotfix's tests pass on the redesign? | **Yes, all 6 test files**, run today: 29 passed (security suite), 21 (Clerk identity), 15 scenarios (staff and customers), 21 (identity, tenant, outlet), 15 (old sessions), 4 (print windows) |
| Does it contain releases 2 and 3? | Yes. It starts at `2d45fff` and has the same hourly-graph fix as `2aa72eb` |
| Database, package, `vercel.json` or `next.config.ts` changes | None in any release, except the Dublin region setting (`dub1`) that arrives with release 2 |
| Server code the redesign changes | Colour names in the staff-roles route, and one optional `themeVersion` value saved with a user's appearance choice (no database change) |

### Trial merges (calculated only, nothing written to a branch)

| Merge into the redesign | Conflicts |
|---|---|
| `feature/pwa-mobile-app` (`e40db94`) | **None.** The result has the same code as the approved design; only reports and handover files are added |
| `hotfix/security-followup` (`4467cf8`) | 3 files: `TableQrModal.tsx`, `TablesClient.tsx`, `test-staff-customer-rls-integration.ts` |
| `fix/handover-billing-and-access` (`b88a262`) | 8 files, including `POSClient.tsx` and `DayEndCard.tsx` |

**So do not merge the hotfix or release 2 into the redesign.** The same work is already there as separate copies of the commits. Merging would only create conflicts in billing, table and printing code, where a wrong choice could undo a fix. Bring in the phone branch only.

## 3. Releases 1 and 2

Follow section 8 of `RELEASE-READINESS-REPORT-2026-12-22.md`, which has the exact commands, using `b88a262` for release 2. In short, for each: verified backup, Production build that is not live, go live, checks.

Before release 2:
- Settle the restaurant whose grace period ends on **26 December**. From release 2 on, an expired restaurant cannot sell through the Android app either.
- Change no restaurant's GST rate until release 2 is live, or old bills would show the new rate.

If the hotfix needs another change after today, make the same change on the redesign too and repeat the six tests in section 2.

## 4. Release 3: phone app and redesign

**Step 1. Create the branch (local).** In a new worktree, start `release/redesign` from `feature/pwa-mobile-app` and merge `design/dark-redesign` with a merge commit. Existing branches are not changed. Stop if there is any conflict, or if this prints anything:
```bash
git diff --stat design/dark-redesign release/redesign -- . ':!reports' ':!handover'
```

**Step 2. Test that exact commit (local).** All of these, judged by their own summaries:
- type check, lint and a clean production build;
- the six hotfix tests, then the full database, security, unit and money suites, compared with `2aa72eb`;
- browser tests on desktop, phone and tablet, including saved table bills, refunds, day-end and held orders;
- every page at 320, 375, 390, 430, 1024 and 1440 px.

**Step 3. Staging (approval).** Deploy to `restronex-staging`. Check while signed in:
- owner, staff and Super Admin sign-in, password reset, and **a new owner signing up by hand**, because Clerk's human check cannot be automated;
- a cash sale, a guest QR order paid by staff, a held bill, a refund, day-end;
- a manager still cannot widen their own access;
- KDS, inventory, an invoice PDF, a printed bill and a kitchen ticket;
- a phone that already has the older version picks up the new look without reinstalling.

**Step 4. Real devices (owner).** One Android phone, one iPhone, the EC58B printer. Read the KDS from normal kitchen distance.

**Step 5. Backup, then a Production build that is not live (approval).** Check it is Ready and in `dub1`.

**Step 6. Tell the restaurants.** Send the new look in pictures a day or two before. Ask them to **finish all held orders before the update**: ones that cannot be matched to a restaurant will be hidden.

**Step 7. Go live (approval),** in a quiet hour, not over a meal service or 31 December. Then repeat the live checks from the readiness report, plus one page each of POS, KDS and QR menu on a phone.

## 5. Going back

No release changes the database structure, so going back never needs a database restore.

| If this fails | Go back to | Note |
|---|---|---|
| 1. Hotfix | `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo` | Reopens the security holes |
| 2. Fixes | The hotfix's deployment | All 19 security fixes stay |
| 3. Phone app and redesign | Release 2's deployment | Security and billing fixes stay. **Finish held orders first:** the older version cannot see them |

Never go back to `dpl_H2zyQ9ctnXCSjP6fH8d7BicVw5Fb` or older: that reopens the account takeover.

Go back at once if sign-in or sales fail, a total or tax is wrong, one restaurant sees another's data, or a POS or KDS button cannot be read or pressed. A wrong colour on a minor page is fixed forward instead.

## 6. Risks specific to the redesign

| Risk | Handling |
|---|---|
| Staff cannot find buttons during a rush | Names and positions of actions were kept; send pictures first; go live in a quiet hour |
| People who had chosen the light theme see dark | Intended. They can choose light again in Settings |
| A held-orders browser test failed once on 23 December, then passed on retry | Most likely the test, not the app: its switch to the second restaurant did not take effect. It then passed 10 of 10 with no retries |
| Dark screens in bright light or on old kitchen tablets | Check in step 4 |
| The Android APK keeps its old look | Separate work and a separate approval |
| Known and unchanged: React warning 418, Super Admin overview showing 0 businesses with test data | Not blockers, but check the overview against real data on Staging |

## 7. Approvals needed, one at a time

| # | Approval | When |
|---|---|---|
| 1 | Phone app and redesign together, or separately | Now |
| 2 | Create and test `release/redesign` locally | Now |
| 3 | Hotfix: Production build, then go live | After a restored and checked backup |
| 4 | Release 2: Production build, then go live | Hotfix stable, new backup, 26 December restaurant settled |
| 5 | Redesign to Staging | Step 2 passes. Staging holds one version at a time, so not while release 1 or 2 is being checked there |
| 6 | Redesign: Production build, then go live | Staging and real devices pass, new backup |

The first blocker is the owner's: **there is no Production backup yet.** Follow `BACKUP-AND-RESTORE-RUNBOOK.md`. Steps 1 and 2 of section 4 do not depend on it.
