# Staging check: release 2, 22 December 2026

**Result: the security and staff checks passed, and so did payments, except the amount shown after a GST change. Two GST faults were found here, and a dashboard fault in later local tests. All three are fixed in `b88a262`, which is not on Staging.** Release `b88a262`, not `083f6c5`.

| | |
|---|---|
| Deployed, with the owner's approval | `083f6c5` to `restronex-staging` |
| Deployment | `dpl_xXREVSS7uG47Hi1TxhVMyx5z6ZXB`, Ready, `dub1`, first attempt, about 2 minutes |
| Go back to | `dpl_AFCe135vCCgTKzeCa2GQEk2TZeNQ` (the hotfix) |
| Production | Unchanged: `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo` |

The upload came from a clean copy of `083f6c5`. The files on Vercel were not compared one by one; the new features below exist only in release 2.

## Checks

| Check | Result |
|---|---|
| 12 signed-out checks: health, private data, old sign-up, unsigned webhooks, forged session, bad QR | PASS |
| Public QR menu no longer shows internal restaurant, outlet or tenant IDs | PASS |
| GST form: 18% to 5% with a confirmation; 41%, -1% and text refused | PASS |
| New bill after the change uses 5%: ₹299 + ₹14.95 = ₹313.95. A fake price from the guest is ignored | PASS |
| Older bills keep their amounts, and the online invoice still shows 9% + 9% | PASS |
| Pay a table's QR order in the POS: ₹705.64 recorded, no second order, table freed | PASS |
| **Amount shown in the POS before paying that order** | **FAIL: ₹627.90 instead of ₹705.64** (fault 1) |
| Repeated guest order makes no copy; overpaying is refused; two payments at once record one | PASS |
| Add staff without an invitation; a withdrawn link explains itself | PASS, both faults from the hotfix check are gone |
| Test manager: 14 attempts to gain access or change the owner | PASS, all refused |
| Manager's normal work: orders, tables, POS menu, inviting a cashier | PASS |
| New owner: restaurant details to checkout. No data without paying | PASS, no payment made |
| Expense, token and booking can be added | PASS |
| Day close: 4 bills, ₹1,842.05 sales, ₹248.05 GST, ₹1,528.10 cash, ₹313.95 UPI | PASS, matches the bills |
| Server errors logged by release 2 | None seen |
| PDF and thermal reprint of an old bill after a GST change | NOT TESTED on Staging; failed in a local test (fault 2) |
| Card payment, onboarding after payment, typing into sign-in forms, real printer and phones | NOT TESTED |
| Speed | NOT MEASURED. Staging's database is in Mumbai and its servers in Dublin, so it says nothing about Production |

## Fault 1: wrong amount shown after a GST change
If a table has an unpaid order when the restaurant changes its GST rate, the POS worked the bill out again at the new rate. The system recorded the right amount, but the cashier would collect the amount on screen. The POS now shows the order's own total.

## Fault 2: old bills printed with the new rate
PDFs and thermal prints of bills made before a GST change would show the new rate beside the old tax amount. The amounts were right; the percentage was not. Bills now keep the rate they were made with.

Fault 2 comes from code that the hotfix and the live site also contain. It matters there only if a restaurant's rate is changed. **Until `b88a262` is live, do not change any restaurant's GST rate.**

## Fault 3: mornings missing from the hourly graph
Sales made before 10 am did not appear in the dashboard's hourly graph. The hotfix has the same line. Found by a local test that ran after midnight; not checked on Staging.

## Clean-up
The test manager and cashier were removed, all test invitations withdrawn or used, and both test sign-ins deleted from Clerk. GST is back at 18%. Left in the Staging database: test bills, one expense, a cancelled token and booking, a closed day, inactive staff records, and two unpaid registrations named "Staging Onboarding Test".
