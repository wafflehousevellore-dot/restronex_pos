# Phase 6O — R-1 (tender mix) and I-1 (Recipes & BOM) fixes

- Branch: `fix/phase-6o-reports-recipes`, based on Production SHA `e95f680d6bf65a6a66f89de37c83a2bb1ae04bb6`
- Worktree: `RESTRO NEX /phase6o-reports-recipes`
- Status: committed on this branch only. **Not deployed.** The fix needs a separate, owner-approved deployment with a newly reviewed SHA.

## R-1: Reports showed a made-up tender breakdown

**Root cause.** `computeEnterpriseReport` (`src/lib/enterprise-reporting.ts`) built
`salesAnalytics.byPaymentMethod` only from `PaymentAttempt`, which holds gateway attempts. POS cash, UPI and card
tenders are stored in `Payment`, so most tenants had no attempts. In that case the code invented a split of
**UPI 65% / CASH 25% / CARD 10%** of gross sales.

**Fix.**
- The tender mix now comes from `Payment` rows. The query uses the same tenant, outlet scope and date window as the
  orders query, plus these filters: `status IN (COMPLETED, PARTIALLY_REFUNDED)`, `order.status != CANCELLED`, and
  the report's order-type and staff filters when they are set. This is the same approach as `reports-analytics.ts`.
- New pure helper `buildTenderMixFromPayments()` (exported):
  - Amounts are net of `refundedPaise`. Payments with a net of zero are skipped.
  - `orders` is the number of settled payments for each method.
  - `sharePct` is a share of total collected, not of gross sales.
  - Results are sorted by amount.
- **The made-up fallback is removed.** When there are no payments the list is `[]`. Overview and Sales Analytics
  now show "No settled payments in this period."
- **Found during this work, same pattern:** `financialAccounting.cashReconciliation` reported
  `totalCashSalesPaise`, `expectedCashPaise` and `actualCashPaise` as a made-up **25% of gross**. These now use the
  real CASH tender total. No UI renders this field, but the API payload exposes it.
- The UI shows tender amounts to the paisa with `formatINR`, for example ₹153.40 instead of ₹153. "Total
  Collections" is now the sum of the tender mix, not gross sales.

**Tax labels.** `OverviewTab.tsx` hard-coded "CGST + SGST (5%)" and "Tax (5%)". The payload carries no rate, and
outlets or items can use different rates. The labels are now "CGST + SGST (as billed)" and "Tax". The same
"Tax (5%)" header in `OutletPerformanceTab.tsx` was also fixed.

**Expected Production check after deployment.** For AJAY's Organization today, Reports → Overview → Tender
Breakdown should show **CASH ₹153.40 (100%), 1 transaction** and no UPI or CARD rows.

## I-1: Recipes & BOM tab showed "No Dishes Found"

**Root cause.** `RecipeManager.tsx` read `mRes.products` or a top-level array. `/api/menu` GET returns
`{ categories, cats, items, metrics }`, so the menu list was always empty and no recipe could be opened.

**Fix.** New helper `src/lib/menu-response.ts` → `extractMenuItemsFromMenuResponse()`. It reads `items` and still
accepts `products` and bare arrays. Error or unknown payloads return `[]`. `RecipeManager` uses this helper.

**Save and deduction path (checked against the code; not run live):**
- The UI sends `POST /api/recipes` with `{ menuItemId, yieldQty, ingredients: [{ inventoryItemId, quantity }] }`.
  This matches the route's `const { menuItemId, yieldQty = 1, ingredients = [] } = body`. The route checks that the
  tenant owns the menu item and the ingredients, upserts the recipe and replaces its ingredients.
- Items from `/api/menu` include `id`, `name`, `pricePaise` and `category`, which are the fields `RecipeManager`
  renders.
- `POST /api/orders` (step 10) loads recipes for the ordered items. For each ingredient it decrements
  `inventoryItem.currentStock` by `qty × ingredient.quantity / yieldQty`, scoped to the tenant and outlet, and writes
  a `SALE_CONSUMPTION` stock movement. Cancelling an order restores the stock.

## Tests and checks

| Check | Result |
|---|---|
| `npx tsc --noEmit` | ✅ exit 0 |
| `eslint` on the 7 changed or added files | ✅ 0 errors. There are 20 unused-var warnings, all of which already existed. |
| **New** `npx tsx scripts/test-phase6o-reports-recipes.ts` (11 checks: tender mix incl. the ₹153.40 CASH case, refunds, empty-state; no PaymentAttempt and no 0.65/0.25/0.10; no "(5%)"; `/api/menu` items parsing and legacy shapes; RecipeManager → `POST /api/recipes` contract; order BOM deduction present) | ✅ 11/11 |
| `npx tsx scripts/test-authorization.ts` (existing, isolated) | ✅ passed (10 scenarios) |
| `scripts/test-menu-inventory-rls-integration.ts` (existing) | ⚠️ Not completed. The test's own local `pg_ctl start` on port 55435 fails in this environment, and the script deletes its log when it exits. No API route this test covers was changed. |

## Not verified (needs a running environment)

- Live UI check: in Staging or after an approved deploy, open Recipes & BOM, confirm dishes are listed, save a
  recipe, then place a POS order and confirm the ingredient's stock goes down by the right amount and a
  `SALE_CONSUMPTION` movement appears.
- Production Reports tender-mix check, as described above.

## Follow-ups (out of scope, not changed)

- `GstTaxReportsTab.tsx` and `ExportCenterTab.tsx` still assume 2.5% CGST + 2.5% SGST in labels and help text.
- The `paymentMethod` and `categoryId` report filters are accepted but `computeEnterpriseReport` ignores them. This
  was already the case before this change.

## Files changed

- `src/lib/enterprise-reporting.ts`: tender mix from `Payment`, `buildTenderMixFromPayments`, made-up fallback and
  cash-reconciliation 25% removed
- `src/lib/menu-response.ts` (new)
- `src/components/app/inventory/RecipeManager.tsx`
- `src/components/app/reports/OverviewTab.tsx`, `SalesAnalyticsTab.tsx`, `OutletPerformanceTab.tsx`
- `scripts/test-phase6o-reports-recipes.ts` (new)
- `reports/PHASE-6O-R1-I1-FIXES.md` (this file)
