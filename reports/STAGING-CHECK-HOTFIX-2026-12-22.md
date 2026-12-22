# Staging check: security hotfix, 22 December 2026

**Result so far: every check run passed except one minor fault that is also in the live site. Staff sign-in, manager limits and new-restaurant onboarding are NOT TESTED: they need a second person's sign-in.**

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
| Staff sign-in; a manager cannot widen their own access | NOT TESTED |
| New owner, from sign-up to checkout | NOT TESTED |

## The fault
`src/app/api/staff/invitations/route.ts` reads the restaurant's status before checking whether the invitation was revoked. The database hides the restaurant from a revoked link, so the code reads an empty value and stops. The same lines are in the live site and in releases 1, 2 and 3. It exposes nothing.

## Notes
- Staging is slow (6 to 12 seconds a call): its servers are in the US and its database is in Mumbai. This says nothing about Production.
- Left on Staging: two test orders. One is an unpaid QR order on table T01, which staff cannot settle in this version. Release 2 fixes that. Both test invitations were revoked, and used addresses reserved for testing.
