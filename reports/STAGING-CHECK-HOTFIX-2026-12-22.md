# Staging check: security hotfix, 22 December 2026

**Result: the security checks all passed. Two staff faults were found. Both are also in the live site, neither exposes anything, and both are fixed for release 2.**

| | |
|---|---|
| Deployed, with the owner's approval | `4467cf8` to `restronex-staging` |
| Deployment | `dpl_AFCe135vCCgTKzeCa2GQEk2TZeNQ`, Ready, `iad1`, first attempt, 2 minutes |
| Go back to | `dpl_ELQxWY31pCJGYtPbRd4oDoNmDVpW` |
| Production | Unchanged: `dpl_EfncKRPBeiAPnkbxj5DBw4uBuGvo` |

The full source list on Vercel is cut short, so only 68 source files could be compared (all match). The 15 hotfix files were not among them. The upload came from a clean copy of `4467cf8`.

## Results
| Check | Result |
|---|---|
| Signed out: health, private data refused, old password sign-up closed, unsigned webhooks refused, forged session refused, private pages redirect to sign-in | PASS, 12 of 12 |
| Owner: orders, tables, staff, tax, outlets, day-end, reports, inventory, customers, menu and kitchen load | PASS. An owner session from earlier today was used; a fresh sign-in was not tested |
| Held order: kept after a reload, brought back with the right item, type and total | PASS |
| Payment: test cash, ₹175.82, one order, tax correct | PASS |
| QR order: false price ignored, repeat not duplicated, reaches the kitchen, table occupied | PASS |
| QR guest cannot mark a bill paid | PASS |
| QR order with add-ons | NOT TESTED: this test menu has none |
| Invitation: created, Copy link gives the same link, opens signed out | PASS |
| Invitation: refused for a different email address, and for another restaurant's outlet | PASS |
| Invitation: opening a revoked link | **FAIL, minor.** Access is refused, but as a server error (500) instead of "revoked" |
| Code typed as a table area prints as plain text | PASS. Checked on the print page, not a printer |
| Staff: a test manager accepts an invitation and reaches the staff area and POS menu | PASS |
| Manager limits: change own role, permissions or outlets; change, suspend or remove the owner; invite an owner, head office, an all-outlet manager, someone with a permission the manager lacks, or into a foreign outlet; open platform admin | PASS, all 14 attempts refused |
| Manager can still read orders and tables, and invite a cashier | PASS |
| New owner: restaurant details, then checkout. Without paying, they see no restaurant data | PASS. No payment was made |
| Adding staff without an invitation | **FAIL.** Always a server error for a new person |
| Typing into the sign-up and sign-in forms | NOT TESTED: test accounts signed in with one-time test tickets |
| Onboarding steps after payment | NOT TESTED on Staging: needs a test-card payment |

## Fault 1: revoked invitation link
`src/app/api/staff/invitations/route.ts` reads the restaurant's status before checking whether the invitation was revoked. The database hides the restaurant from a revoked link, so the code reads an empty value and stops. The same lines are in the live site and in releases 1, 2 and 3. It exposes nothing. Expired and already-used links go through the same lines.

## Fault 2: adding staff without an invitation
With "send invitation" switched off in the Add Staff window, the database compares the new person's email with the owner's and refuses. **Until release 2 is live, always send an invitation.** After the fix, a new person can be added directly. Someone who already has an account must accept an invitation, so nobody is added without knowing.

Both fixes are in release 2 (`083f6c5`) and release 3 (`d91c266`), with tests that fail on the old code. They are not on Staging.

## Notes
- Staging is slow (6 to 12 seconds a call): its servers are in the US and its database is in Mumbai. This says nothing about Production.
- Left on Staging: two test orders. One is an unpaid QR order on table T01, which staff cannot settle in this version. Release 2 fixes that. All test invitations were accepted or withdrawn, and used addresses reserved for testing. The test manager was removed from the restaurant, and both test sign-ins were deleted from Clerk. Their inactive records, and one unpaid registration called "Staging Onboarding Test", remain in the Staging database.
