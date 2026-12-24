import type { Prisma } from "@/generated/prisma/client";
import { withOptionalRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import {
  addDaysToDateString,
  getTimeZoneDateString,
  getTimeZoneHour,
  getTimeZoneRangeBoundsUtc,
  getTimeZoneDayBoundsUtc,
  normalizeTimeZone,
} from "@/lib/timezone";

export type DateRangePreset =
  | "TODAY"
  | "YESTERDAY"
  | "LAST_7_DAYS"
  | "LAST_30_DAYS"
  | "THIS_WEEK"
  | "LAST_WEEK"
  | "THIS_MONTH"
  | "LAST_MONTH"
  | "THIS_QUARTER"
  | "THIS_YEAR"
  | "CUSTOM";

export interface ReportFilters {
  tenantId: string;
  outletId?: string | null;
  allowedOutletIds?: string[];
  rangePreset?: DateRangePreset;
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  orderType?: string; // DINE_IN | TAKEAWAY | DELIVERY | ALL
  paymentMethod?: string; // CASH | UPI | CARD | SPLIT | ALL
  categoryId?: string | null;
  staffId?: string | null;
}

export interface EnterpriseReportingPayload {
  timeZone: string;
  filters: ReportFilters;
  dateRange: {
    start: string;
    end: string;
    prevStart: string;
    prevEnd: string;
    label: string;
    periodDays: number;
  };
  outlets: Array<{ id: string; name: string; city: string }>;

  executiveSummary: {
    grossSalesPaise: number;
    netSalesPaise: number;
    subtotalPaise: number;
    totalOrders: number;
    completedOrders: number;
    avgOrderValuePaise: number;
    totalDiscountsPaise: number;
    totalRefundsPaise: number;
    cancelledOrdersCount: number;
    cancelledSalesPaise: number;
    totalTaxPaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    serviceChargePaise: number;
    totalExpensesPaise: number;
    estimatedCogsPaise: number;
    foodCostCoveragePct: number;
    grossProfitPaise: number | null;
    netProfitPaise: number | null;
    profitDataStatus: "COMPLETE" | "ESTIMATED" | "UNAVAILABLE";

    // Period Comparisons
    prevGrossSalesPaise: number;
    prevNetSalesPaise: number;
    prevOrders: number;
    salesGrowthPct: number | null;
    ordersGrowthPct: number | null;
  };

  salesAnalytics: {
    salesByDay: Array<{
      date: string;
      label: string;
      grossPaise: number;
      netPaise: number;
      orders: number;
      taxPaise: number;
      discountPaise: number;
    }>;
    salesByHour: Array<{
      hour: number;
      label: string;
      grossPaise: number;
      orders: number;
    }>;
    byOrderType: Array<{
      type: string;
      label: string;
      grossPaise: number;
      orders: number;
      sharePct: number;
    }>;
    byPaymentMethod: Array<{
      method: string;
      label: string;
      amountPaise: number;
      orders: number;
      sharePct: number;
    }>;
    discountsBreakdown: Array<{
      orderNumber: string;
      date: string;
      discountPaise: number;
      totalPaise: number;
      serviceMode: string;
    }>;
    cancellationsBreakdown: Array<{
      orderNumber: string;
      date: string;
      cancelledAmountPaise: number;
      reason?: string | null;
      serviceMode: string;
    }>;
  };

  productAnalytics: {
    topProducts: Array<{
      id: string;
      name: string;
      category: string;
      quantity: number;
      revenuePaise: number;
      sharePct: number;
      estimatedCogsPaise: number;
      grossMarginPct: number | null;
    }>;
    leastSellingProducts: Array<{
      id: string;
      name: string;
      category: string;
      quantity: number;
      revenuePaise: number;
    }>;
    categories: Array<{
      name: string;
      quantity: number;
      revenuePaise: number;
      sharePct: number;
    }>;
    addonRevenuePaise: number;
    addonItems: Array<{
      groupName: string;
      optionName: string;
      quantity: number;
      revenuePaise: number;
    }>;
  };

  inventoryAnalytics: {
    totalValuationPaise: number;
    totalItemsCount: number;
    lowStockCount: number;
    outOfStockCount: number;
    lowStockAlerts: Array<{
      id: string;
      name: string;
      unit: string;
      currentStock: number;
      threshold: number;
      costPerUnitPaise: number;
      valuationPaise: number;
    }>;
    stockMovements: Array<{
      type: string;
      count: number;
      totalQty: number;
    }>;
    purchasesTotalPaise: number;
    suppliersBreakdown: Array<{
      supplierName: string;
      poCount: number;
      totalPaise: number;
    }>;
  };

  financialAccounting: {
    incomeStatement: {
      grossRevenuePaise: number;
      discountsPaise: number;
      refundsPaise: number;
      netRevenuePaise: number;
      costOfGoodsPaise: number;
      grossMarginPaise: number;
      operatingExpensesPaise: number;
      netOperatingIncomePaise: number;
    };
    expenseCategories: Array<{
      category: string;
      amountPaise: number;
      count: number;
      sharePct: number;
    }>;
    recentDayEnds: Array<{
      id: string;
      date: string;
      outletName: string;
      salesPaise: number;
      expensePaise: number;
      orders: number;
      closedAt: string;
    }>;
    cashReconciliation: {
      shiftCount: number;
      totalCashSalesPaise: number;
      expectedCashPaise: number;
      actualCashPaise: number;
      totalVariancePaise: number;
    };
  };

  gstTaxAnalytics: {
    totalTaxPaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    taxableSalesPaise: number;
    exemptSalesPaise: number;
    outletTaxSummary: Array<{
      outletName: string;
      taxablePaise: number;
      taxPaise: number;
      cgstPaise: number;
      sgstPaise: number;
    }>;
  };

  outletPerformance: {
    outlets: Array<{
      id: string;
      name: string;
      city: string;
      orders: number;
      grossSalesPaise: number;
      netSalesPaise: number;
      aovPaise: number;
      taxPaise: number;
      discountPaise: number;
      sharePct: number;
      rank: number;
    }>;
  };

  staffAnalytics: {
    cashiers: Array<{
      staffId: string;
      name: string;
      ordersProcessed: number;
      revenuePaise: number;
      aovPaise: number;
    }>;
  };

  customerAnalytics: {
    totalCustomers: number;
    newCustomers: number;
    returningCustomers: number;
    repeatRatePct: number;
    clvPaise: number;
    loyaltyBalanceTotal: number;
    pointsIssuedPeriod: number;
    pointsRedeemedPeriod: number;
  };
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

/** First day of a month as YYYY-MM-DD; the month (1-12) may run over into another year. */
const firstOfMonth = (year: number, month: number) => new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);

/**
 * Calendar dates of the week, month, quarter and year presets. A period still running ends today and
 * is compared with the same number of days from the start of the period before it.
 */
function resolveCalendarPeriod(preset: DateRangePreset, todayStr: string) {
  const [y, m] = todayStr.split("-").map(Number);
  const toDate = (label: string, start: string, prevStart: string) => {
    const sameDay = addDaysToDateString(prevStart, daysBetween(start, todayStr));
    const prevLast = addDaysToDateString(start, -1);
    return { label, start, end: todayStr, prevStart, prevEnd: sameDay < prevLast ? sameDay : prevLast };
  };
  const monday = addDaysToDateString(todayStr, -((new Date(`${todayStr}T00:00:00Z`).getUTCDay() + 6) % 7));

  switch (preset) {
    case "THIS_WEEK":
      return toDate("This Week", monday, addDaysToDateString(monday, -7));
    case "LAST_WEEK":
      return {
        label: "Last Week",
        start: addDaysToDateString(monday, -7),
        end: addDaysToDateString(monday, -1),
        prevStart: addDaysToDateString(monday, -14),
        prevEnd: addDaysToDateString(monday, -8),
      };
    case "THIS_MONTH":
      return toDate("This Month", firstOfMonth(y, m), firstOfMonth(y, m - 1));
    case "LAST_MONTH":
      return {
        label: "Last Month",
        start: firstOfMonth(y, m - 1),
        end: addDaysToDateString(firstOfMonth(y, m), -1),
        prevStart: firstOfMonth(y, m - 2),
        prevEnd: addDaysToDateString(firstOfMonth(y, m - 1), -1),
      };
    case "THIS_QUARTER": {
      const first = m - ((m - 1) % 3);
      return toDate("This Quarter", firstOfMonth(y, first), firstOfMonth(y, first - 3));
    }
    case "THIS_YEAR":
      return toDate("This Year", firstOfMonth(y, 1), firstOfMonth(y - 1, 1));
    default:
      return null;
  }
}

/**
 * Calculates start and end Date objects in UTC for a given preset in a specified timezone.
 */
export function resolvePresetDateBounds(
  preset: DateRangePreset = "LAST_30_DAYS",
  timeZone: string,
  now: Date = new Date(),
  customStart?: string,
  customEnd?: string
): {
  startDate: Date;
  endDate: Date;
  prevStartDate: Date;
  prevEndDate: Date;
  startStr: string;
  endStr: string;
  prevStartStr: string;
  prevEndStr: string;
  periodDays: number;
  label: string;
} {
  const tz = normalizeTimeZone(timeZone);
  const todayStr = getTimeZoneDateString(now, tz);

  if (preset === "CUSTOM" && customStart && customEnd) {
    const sBounds = getTimeZoneDayBoundsUtc(customStart, tz, now);
    const eBounds = getTimeZoneDayBoundsUtc(customEnd, tz, now);
    const msDiff = Math.max(86400000, eBounds.endOfDay.getTime() - sBounds.startOfDay.getTime());
    const periodDays = Math.max(1, Math.round(msDiff / 86400000));

    const prevEnd = new Date(sBounds.startOfDay.getTime() - 1);
    const prevStart = new Date(prevEnd.getTime() - periodDays * 86400000 + 1);

    return {
      startDate: sBounds.startOfDay,
      endDate: eBounds.endOfDay,
      prevStartDate: prevStart,
      prevEndDate: prevEnd,
      startStr: customStart,
      endStr: customEnd,
      prevStartStr: getTimeZoneDateString(prevStart, tz),
      prevEndStr: getTimeZoneDateString(prevEnd, tz),
      periodDays,
      label: `Custom (${customStart} to ${customEnd})`,
    };
  }

  let days = 30;
  let label = "Last 30 Days";

  if (preset === "TODAY") {
    days = 1;
    label = "Today";
    const bounds = getTimeZoneDayBoundsUtc(todayStr, tz, now);
    const prevDate = new Date(bounds.startOfDay.getTime() - 86400000);
    const prevBounds = getTimeZoneDayBoundsUtc(getTimeZoneDateString(prevDate, tz), tz, now);
    return {
      startDate: bounds.startOfDay,
      endDate: bounds.endOfDay,
      prevStartDate: prevBounds.startOfDay,
      prevEndDate: prevBounds.endOfDay,
      startStr: bounds.date,
      endStr: bounds.date,
      prevStartStr: prevBounds.date,
      prevEndStr: prevBounds.date,
      periodDays: 1,
      label,
    };
  }

  if (preset === "YESTERDAY") {
    const yestDate = new Date(now.getTime() - 86400000);
    const yestStr = getTimeZoneDateString(yestDate, tz);
    const bounds = getTimeZoneDayBoundsUtc(yestStr, tz, now);
    const dayBefore = new Date(bounds.startOfDay.getTime() - 86400000);
    const prevBounds = getTimeZoneDayBoundsUtc(getTimeZoneDateString(dayBefore, tz), tz, now);
    return {
      startDate: bounds.startOfDay,
      endDate: bounds.endOfDay,
      prevStartDate: prevBounds.startOfDay,
      prevEndDate: prevBounds.endOfDay,
      startStr: bounds.date,
      endStr: bounds.date,
      prevStartStr: prevBounds.date,
      prevEndStr: prevBounds.date,
      periodDays: 1,
      label: "Yesterday",
    };
  }

  const calendar = resolveCalendarPeriod(preset, todayStr);
  if (calendar) {
    const { start, end, prevStart, prevEnd } = calendar;
    return {
      startDate: getTimeZoneDayBoundsUtc(start, tz, now).startOfDay,
      endDate: getTimeZoneDayBoundsUtc(end, tz, now).endOfDay,
      prevStartDate: getTimeZoneDayBoundsUtc(prevStart, tz, now).startOfDay,
      prevEndDate: getTimeZoneDayBoundsUtc(prevEnd, tz, now).endOfDay,
      startStr: start,
      endStr: end,
      prevStartStr: prevStart,
      prevEndStr: prevEnd,
      periodDays: daysBetween(start, end) + 1,
      label: calendar.label,
    };
  }

  if (preset === "LAST_7_DAYS") {
    days = 7;
    label = "Last 7 Days";
  }

  const range = getTimeZoneRangeBoundsUtc(days, tz, now);
  const prevRefDate = new Date(range.startDate.getTime() - 1000);
  const prevRange = getTimeZoneRangeBoundsUtc(days, tz, prevRefDate);

  return {
    startDate: range.startDate,
    endDate: range.endDate,
    prevStartDate: prevRange.startDate,
    prevEndDate: prevRange.endDate,
    startStr: range.dayKeys[0] || todayStr,
    endStr: range.dayKeys[range.dayKeys.length - 1] || todayStr,
    prevStartStr: prevRange.dayKeys[0] || todayStr,
    prevEndStr: prevRange.dayKeys[prevRange.dayKeys.length - 1] || todayStr,
    periodDays: days,
    label,
  };
}

/** Adds refunds up, and works out how much of them was sales rather than tax. */
export function sumRefunds(refunds: Array<{ amountPaise: number; totalPaise: number; taxPaise: number }>): {
  refundsPaise: number;
  beforeTaxPaise: number;
} {
  let refundsPaise = 0;
  let beforeTaxPaise = 0;
  for (const r of refunds) {
    refundsPaise += r.amountPaise;
    beforeTaxPaise +=
      r.totalPaise > 0 ? Math.round((r.amountPaise * (r.totalPaise - r.taxPaise)) / r.totalPaise) : r.amountPaise;
  }
  return { refundsPaise, beforeTaxPaise };
}

/**
 * Build the tender (payment method) mix from settled Payment rows.
 * Amounts are net of partial refunds; zero-net payments are skipped;
 * `orders` is the number of settled payments (transactions) per method;
 * sharePct is relative to the total collected. Returns [] when there are no payments (no fabrication).
 */
export function buildTenderMixFromPayments(
  payments: Array<{ method: string | null; amountPaise: number; refundedPaise?: number | null }>
): Array<{ method: string; label: string; amountPaise: number; orders: number; sharePct: number }> {
  const buckets = new Map<string, { amountPaise: number; count: number }>();
  let totalCollectedPaise = 0;
  for (const p of payments) {
    const net = Math.max(0, (p.amountPaise || 0) - (p.refundedPaise || 0));
    if (net <= 0) continue;
    const method = (p.method || "OTHER").toUpperCase();
    const b = buckets.get(method) || { amountPaise: 0, count: 0 };
    b.amountPaise += net;
    b.count += 1;
    buckets.set(method, b);
    totalCollectedPaise += net;
  }
  return Array.from(buckets.entries())
    .map(([method, b]) => ({
      method,
      label: method.replace(/_/g, " "),
      amountPaise: b.amountPaise,
      orders: b.count,
      sharePct: totalCollectedPaise > 0 ? Math.round((b.amountPaise / totalCollectedPaise) * 100) : 0,
    }))
    .sort((a, b) => b.amountPaise - a.amountPaise);
}

/**
 * Computes complete enterprise reports & analytics payload.
 */
export async function computeEnterpriseReport(
  filters: ReportFilters,
  options?: { tx?: Prisma.TransactionClient; rlsContext?: RlsContextParams }
): Promise<EnterpriseReportingPayload> {
  const { tenantId, outletId, allowedOutletIds, rangePreset, startDate, endDate, orderType, paymentMethod, categoryId, staffId } = filters;

  const rlsCtx: RlsContextParams = options?.rlsContext ?? {
    tenantId,
    outletId: outletId && outletId !== "ALL" ? outletId : null,
    accessMode: "tenant_member",
  };

  const {
    outletsList,
    timeZone,
    dateBounds,
    validOutlet,
    activeOrdersAgg,
    cancelledOrdersAgg,
    previousOrdersAgg,
    ordersList,
    expensesList,
    dayEndsList,
    inventoryItems,
    stockMovementsList,
    purchaseOrdersList,
    customersList,
    loyaltyTxnsList,
    tenderPaymentsList,
    refundsList,
    refundedOrdersList,
    recipesList,
  } = await withOptionalRlsTransaction(
    rlsCtx,
    async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { id: true, name: true, timeZone: true, currency: true },
      });
      const outletsList = await tx.outlet.findMany({
        where: {
          tenantId,
          ...(allowedOutletIds && allowedOutletIds.length > 0 ? { id: { in: allowedOutletIds } } : {}),
        },
        select: { id: true, name: true, city: true },
        orderBy: { createdAt: "asc" },
      });

      const tz = normalizeTimeZone(tenant?.timeZone);
      const now = new Date();
      const bounds = resolvePresetDateBounds(rangePreset, tz, now, startDate, endDate);
      const resolvedOutlet =
        outletId && outletId !== "ALL" && outletsList.some((o) => o.id === outletId) ? outletId : null;

      const outletScopeFilter = resolvedOutlet
        ? { outletId: resolvedOutlet }
        : allowedOutletIds && allowedOutletIds.length > 0
        ? { outletId: { in: allowedOutletIds } }
        : {};

      const baseOrderWhere: any = {
        tenantId,
        createdAt: { gte: bounds.startDate, lte: bounds.endDate },
        ...outletScopeFilter,
        ...(orderType && orderType !== "ALL" ? { type: orderType } : {}),
        ...(staffId && staffId !== "ALL" ? { createdById: staffId } : {}),
      };

      const activeOrderWhere: any = {
        ...baseOrderWhere,
        status: { not: "CANCELLED" },
      };

      const prevOrderWhere: any = {
        tenantId,
        status: { not: "CANCELLED" },
        createdAt: { gte: bounds.prevStartDate, lte: bounds.prevEndDate },
        ...outletScopeFilter,
        ...(orderType && orderType !== "ALL" ? { type: orderType } : {}),
      };

      const activeOrdersAgg = await tx.order.aggregate({
        where: activeOrderWhere,
        _sum: {
          totalPaise: true,
          subtotalPaise: true,
          taxPaise: true,
          discountPaise: true,
          serviceChargePaise: true,
        },
        _count: { id: true },
      });

      const cancelledOrdersAgg = await tx.order.aggregate({
        where: {
          ...baseOrderWhere,
          status: "CANCELLED",
        },
        _sum: { totalPaise: true },
        _count: { id: true },
      });

      const previousOrdersAgg = await tx.order.aggregate({
        where: prevOrderWhere,
        _sum: { totalPaise: true, subtotalPaise: true },
        _count: { id: true },
      });

      const ordersList = await tx.order.findMany({
        where: activeOrderWhere,
        select: {
          id: true,
          orderNumber: true,
          totalPaise: true,
          subtotalPaise: true,
          taxPaise: true,
          discountPaise: true,
          serviceChargePaise: true,
          type: true,
          status: true,
          isPaid: true,
          createdAt: true,
          outletId: true,
          createdById: true,
          customerPhone: true,
          items: {
            select: {
              id: true,
              menuItemId: true,
              name: true,
              quantity: true,
              unitPricePaise: true,
              totalPaise: true,
              variantName: true,
              menuItem: {
                select: {
                  categoryId: true,
                  category: { select: { name: true } },
                },
              },
              addons: {
                select: {
                  groupNameSnapshot: true,
                  optionNameSnapshot: true,
                  pricePaiseSnapshot: true,
                  quantity: true,
                },
              },
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 5000,
      });

      const expensesList = await tx.expense.findMany({
        where: {
          tenantId,
          createdAt: { gte: bounds.startDate, lte: bounds.endDate },
          ...outletScopeFilter,
        },
        orderBy: { createdAt: "desc" },
      });

      const dayEndsList = await tx.dayEndSummary.findMany({
        where: {
          tenantId,
          ...outletScopeFilter,
        },
        include: { outlet: { select: { name: true } } },
        orderBy: { date: "desc" },
        take: 30,
      });

      const inventoryItems = await tx.inventoryItem.findMany({
        where: { tenantId },
        select: {
          id: true,
          name: true,
          unit: true,
          currentStock: true,
          lowStockThreshold: true,
          costPerUnitPaise: true,
        },
      });

      const stockMovementsList = await tx.stockMovement.findMany({
        where: {
          tenantId,
          createdAt: { gte: bounds.startDate, lte: bounds.endDate },
          ...outletScopeFilter,
        },
        take: 500,
      });

      const purchaseOrdersList = await tx.purchaseOrder.findMany({
        where: {
          tenantId,
          createdAt: { gte: bounds.startDate, lte: bounds.endDate },
        },
        include: { supplier: { select: { name: true } } },
      });

      const customersList = await tx.customer.findMany({
        where: { tenantId },
        select: { id: true, visitCount: true, totalSpentPaise: true, loyaltyPoints: true, createdAt: true },
      });

      const loyaltyTxnsList = await tx.loyaltyTxn.findMany({
        where: {
          customer: { tenantId },
          createdAt: { gte: bounds.startDate, lte: bounds.endDate },
        },
        select: { points: true, type: true },
      });

      // Tender mix source of truth: settled POS/gateway Payment rows (not
      // PaymentAttempt, which only records gateway attempts). Same tenant,
      // outlet scope and date window as orders; cancelled orders excluded.
      const tenderPaymentsList = await tx.payment.findMany({
        where: {
          tenantId,
          createdAt: { gte: bounds.startDate, lte: bounds.endDate },
          ...outletScopeFilter,
          status: { in: ["COMPLETED", "PARTIALLY_REFUNDED"] },
          order: {
            status: { not: "CANCELLED" },
            ...(orderType && orderType !== "ALL" ? { type: orderType } : {}),
            ...(staffId && staffId !== "ALL" ? { createdById: staffId } : {}),
          },
        },
        select: { method: true, amountPaise: true, refundedPaise: true },
      });

      // Refunds paid out in this period. A fully refunded bill is cancelled and already missing from sales.
      const refundsList = await tx.paymentRefund.findMany({
        where: {
          tenantId,
          status: "PROCESSED",
          createdAt: { gte: bounds.startDate, lte: bounds.endDate },
        },
        select: { orderId: true, amountPaise: true, createdAt: true },
      });
      const refundedOrdersList = refundsList.length
        ? await tx.order.findMany({
            where: {
              id: { in: [...new Set(refundsList.map((r) => r.orderId))] },
              tenantId,
              status: { not: "CANCELLED" },
              ...outletScopeFilter,
              ...(orderType && orderType !== "ALL" ? { type: orderType } : {}),
              ...(staffId && staffId !== "ALL" ? { createdById: staffId } : {}),
            },
            select: { id: true, outletId: true, totalPaise: true, taxPaise: true },
          })
        : [];

      const recipesList = await tx.recipe.findMany({
        where: { menuItem: { tenantId } },
        include: {
          ingredients: {
            include: {
              inventoryItem: { select: { costPerUnitPaise: true } },
            },
          },
        },
      });

      return {
        outletsList,
        timeZone: tz,
        dateBounds: bounds,
        validOutlet: resolvedOutlet,
        activeOrdersAgg,
        cancelledOrdersAgg,
        previousOrdersAgg,
        ordersList,
        expensesList,
        dayEndsList,
        inventoryItems,
        stockMovementsList,
        purchaseOrdersList,
        customersList,
        loyaltyTxnsList,
        tenderPaymentsList,
        refundsList,
        refundedOrdersList,
        recipesList,
      };
    },
    { tx: options?.tx }
  );

  // Index recipes by menuItemId
  const recipeCostByMenuItemId = new Map<string, number>();
  for (const r of recipesList) {
    let cost = 0;
    for (const ing of r.ingredients) {
      const itemCost = ing.inventoryItem?.costPerUnitPaise || 0;
      cost += Math.round(ing.quantity * itemCost);
    }
    const yieldQty = Math.max(1, r.yieldQty || 1);
    recipeCostByMenuItemId.set(r.menuItemId, Math.round(cost / yieldQty));
  }

  // Index outlets
  const outletMap = new Map(outletsList.map((o) => [o.id, o]));

  // 5. Calculations
  const grossSalesPaise = activeOrdersAgg._sum.totalPaise || 0;
  const subtotalPaise = activeOrdersAgg._sum.subtotalPaise || 0;
  const totalTaxPaise = activeOrdersAgg._sum.taxPaise || 0;
  const totalDiscountsPaise = activeOrdersAgg._sum.discountPaise || 0;
  const serviceChargePaise = activeOrdersAgg._sum.serviceChargePaise || 0;
  const totalOrders = activeOrdersAgg._count.id || 0;
  const cancelledOrdersCount = cancelledOrdersAgg._count.id || 0;
  const cancelledSalesPaise = cancelledOrdersAgg._sum.totalPaise || 0;

  const refundedOrders = new Map(refundedOrdersList.map((o) => [o.id, o]));
  const refunds = refundsList.flatMap((r) => {
    const order = refundedOrders.get(r.orderId);
    if (!order) return [];
    return [{ ...order, amountPaise: r.amountPaise, refundedAt: r.createdAt }];
  });
  const { refundsPaise: totalRefundsPaise, beforeTaxPaise: refundsBeforeTaxPaise } = sumRefunds(refunds);

  // GST stays as billed: a refund here does not issue a credit note
  const taxableSalesPaise = Math.max(0, subtotalPaise - totalDiscountsPaise);
  // Net Sales: Subtotal minus Discounts and Refunds, all before tax
  // Can fall below zero when a quiet period pays back an earlier bill.
  const netSalesPaise = taxableSalesPaise - refundsBeforeTaxPaise;
  const avgOrderValuePaise = totalOrders > 0 ? Math.round(grossSalesPaise / totalOrders) : 0;

  // Previous period comparisons
  const prevGrossSalesPaise = previousOrdersAgg._sum.totalPaise || 0;
  const prevNetSalesPaise = Math.max(
    0,
    (previousOrdersAgg._sum.subtotalPaise || 0) - (previousOrdersAgg._sum.totalPaise || 0)
  );
  const prevOrders = previousOrdersAgg._count.id || 0;

  const salesGrowthPct =
    prevGrossSalesPaise > 0
      ? Math.round(((grossSalesPaise - prevGrossSalesPaise) / prevGrossSalesPaise) * 1000) / 10
      : null;

  const ordersGrowthPct =
    prevOrders > 0 ? Math.round(((totalOrders - prevOrders) / prevOrders) * 1000) / 10 : null;

  // Taxes
  const cgstPaise = Math.floor(totalTaxPaise / 2);
  const sgstPaise = Math.ceil(totalTaxPaise / 2);
  const igstPaise = 0; // Standard local restaurant GST

  // Expenses
  const totalExpensesPaise = expensesList.reduce((sum, e) => sum + e.amountPaise, 0);

  // COGS Estimation & Product Aggregation
  let estimatedCogsPaise = 0;
  let itemsWithCostCount = 0;
  let totalOrderItemsCount = 0;

  const productMap = new Map<
    string,
    {
      id: string;
      name: string;
      category: string;
      quantity: number;
      revenuePaise: number;
      estimatedCogsPaise: number;
    }
  >();

  const categoryMap = new Map<string, { name: string; quantity: number; revenuePaise: number }>();
  let addonRevenuePaise = 0;
  const addonMap = new Map<string, { groupName: string; optionName: string; quantity: number; revenuePaise: number }>();

  // Time & Service Mode Breakdowns
  const dayBuckets = new Map<string, { grossPaise: number; netPaise: number; orders: number; taxPaise: number; discountPaise: number }>();
  const hourBuckets = new Array(24).fill(0).map((_, h) => ({ hour: h, grossPaise: 0, orders: 0 }));
  const orderTypeBuckets = new Map<string, { orders: number; grossPaise: number }>();
  const outletBuckets = new Map<string, { orders: number; grossPaise: number; netPaise: number; taxPaise: number; discountPaise: number }>();
  const cashierBuckets = new Map<string, { orders: number; revenuePaise: number }>();
  const discountsBreakdown: any[] = [];

  for (const o of ordersList) {
    const dayKey = getTimeZoneDateString(o.createdAt, timeZone);
    const hour = getTimeZoneHour(o.createdAt, timeZone);

    // Day bucketing
    if (!dayBuckets.has(dayKey)) {
      dayBuckets.set(dayKey, { grossPaise: 0, netPaise: 0, orders: 0, taxPaise: 0, discountPaise: 0 });
    }
    const db = dayBuckets.get(dayKey)!;
    db.grossPaise += o.totalPaise;
    db.netPaise += Math.max(0, o.subtotalPaise - o.discountPaise);
    db.orders += 1;
    db.taxPaise += o.taxPaise;
    db.discountPaise += o.discountPaise;

    // Hour bucketing
    if (hour >= 0 && hour < 24) {
      hourBuckets[hour].grossPaise += o.totalPaise;
      hourBuckets[hour].orders += 1;
    }

    // Order Type bucketing
    const oType = o.type || "DINE_IN";
    if (!orderTypeBuckets.has(oType)) orderTypeBuckets.set(oType, { orders: 0, grossPaise: 0 });
    const otb = orderTypeBuckets.get(oType)!;
    otb.orders += 1;
    otb.grossPaise += o.totalPaise;

    // Outlet bucketing
    const oId = o.outletId || "DEFAULT";
    if (!outletBuckets.has(oId)) {
      outletBuckets.set(oId, { orders: 0, grossPaise: 0, netPaise: 0, taxPaise: 0, discountPaise: 0 });
    }
    const ob = outletBuckets.get(oId)!;
    ob.orders += 1;
    ob.grossPaise += o.totalPaise;
    ob.netPaise += Math.max(0, o.subtotalPaise - o.discountPaise);
    ob.taxPaise += o.taxPaise;
    ob.discountPaise += o.discountPaise;

    // Cashier bucketing
    if (o.createdById) {
      if (!cashierBuckets.has(o.createdById)) cashierBuckets.set(o.createdById, { orders: 0, revenuePaise: 0 });
      const cb = cashierBuckets.get(o.createdById)!;
      cb.orders += 1;
      cb.revenuePaise += o.totalPaise;
    }

    // Discounts record
    if (o.discountPaise > 0) {
      discountsBreakdown.push({
        orderNumber: o.orderNumber,
        date: o.createdAt.toISOString(),
        discountPaise: o.discountPaise,
        totalPaise: o.totalPaise,
        serviceMode: o.type,
      });
    }

    // Items
    for (const item of o.items) {
      totalOrderItemsCount += item.quantity;
      const unitCost = recipeCostByMenuItemId.get(item.menuItemId) || 0;
      const itemCostTotal = unitCost * item.quantity;
      if (unitCost > 0) itemsWithCostCount += item.quantity;
      estimatedCogsPaise += itemCostTotal;

      const pKey = item.menuItemId || item.name;
      const catName = item.menuItem?.category?.name || "Main Menu";

      if (!productMap.has(pKey)) {
        productMap.set(pKey, {
          id: item.menuItemId || item.id,
          name: item.name,
          category: catName,
          quantity: 0,
          revenuePaise: 0,
          estimatedCogsPaise: 0,
        });
      }
      const prod = productMap.get(pKey)!;
      prod.quantity += item.quantity;
      prod.revenuePaise += item.totalPaise;
      prod.estimatedCogsPaise += itemCostTotal;

      // Category map
      if (!categoryMap.has(catName)) categoryMap.set(catName, { name: catName, quantity: 0, revenuePaise: 0 });
      const cat = categoryMap.get(catName)!;
      cat.quantity += item.quantity;
      cat.revenuePaise += item.totalPaise;

      // Addons
      if (item.addons && item.addons.length > 0) {
        for (const addon of item.addons) {
          const addonPrice = addon.pricePaiseSnapshot * addon.quantity;
          addonRevenuePaise += addonPrice;
          const aKey = `${addon.groupNameSnapshot}:${addon.optionNameSnapshot}`;
          if (!addonMap.has(aKey)) {
            addonMap.set(aKey, {
              groupName: addon.groupNameSnapshot,
              optionName: addon.optionNameSnapshot,
              quantity: 0,
              revenuePaise: 0,
            });
          }
          const aObj = addonMap.get(aKey)!;
          aObj.quantity += addon.quantity;
          aObj.revenuePaise += addonPrice;
        }
      }
    }
  }

  // Refunds come off the day they were paid out and the outlet that made the sale
  const emptyBucket = () => ({ orders: 0, grossPaise: 0, netPaise: 0, taxPaise: 0, discountPaise: 0 });
  const outletRefundsPaise = new Map<string, number>();
  for (const refund of refunds) {
    const { beforeTaxPaise } = sumRefunds([refund]);
    const dayKey = getTimeZoneDateString(refund.refundedAt, timeZone);
    if (!dayBuckets.has(dayKey)) dayBuckets.set(dayKey, emptyBucket());
    dayBuckets.get(dayKey)!.netPaise -= beforeTaxPaise;
    const outletKey = refund.outletId || "DEFAULT";
    if (!outletBuckets.has(outletKey)) outletBuckets.set(outletKey, emptyBucket());
    outletBuckets.get(outletKey)!.netPaise -= beforeTaxPaise;
    outletRefundsPaise.set(outletKey, (outletRefundsPaise.get(outletKey) || 0) + beforeTaxPaise);
  }

  // Food cost coverage & profit calculations
  const foodCostCoveragePct =
    totalOrderItemsCount > 0 ? Math.round((itemsWithCostCount / totalOrderItemsCount) * 100) : 0;

  const profitDataStatus: "COMPLETE" | "ESTIMATED" | "UNAVAILABLE" =
    recipesList.length === 0
      ? "UNAVAILABLE"
      : foodCostCoveragePct >= 80
      ? "COMPLETE"
      : "ESTIMATED";

  const grossProfitPaise =
    profitDataStatus !== "UNAVAILABLE" ? netSalesPaise - estimatedCogsPaise : null;
  const netProfitPaise =
    grossProfitPaise !== null ? grossProfitPaise - totalExpensesPaise : null;

  // Payment Breakdown (tender mix from real Payment rows; never fabricated)
  const paymentBreakdownList = buildTenderMixFromPayments(tenderPaymentsList);
  const cashTenderPaise = paymentBreakdownList.find((p) => p.method === "CASH")?.amountPaise ?? 0;

  // Top Products Leaderboard
  const allProducts = Array.from(productMap.values());
  const topProducts = [...allProducts]
    .sort((a, b) => b.revenuePaise - a.revenuePaise)
    .slice(0, 15)
    .map((p) => {
      const margin = p.revenuePaise > 0 ? Math.round(((p.revenuePaise - p.estimatedCogsPaise) / p.revenuePaise) * 100) : null;
      return {
        ...p,
        sharePct: grossSalesPaise > 0 ? Math.round((p.revenuePaise / grossSalesPaise) * 100) : 0,
        grossMarginPct: p.estimatedCogsPaise > 0 ? margin : null,
      };
    });

  const leastSellingProducts = [...allProducts]
    .sort((a, b) => a.quantity - b.quantity)
    .slice(0, 10);

  // Category Breakdown
  const categoriesList = Array.from(categoryMap.values()).map((c) => ({
    ...c,
    sharePct: grossSalesPaise > 0 ? Math.round((c.revenuePaise / grossSalesPaise) * 100) : 0,
  }));

  // Addon Items List
  const addonItemsList = Array.from(addonMap.values())
    .sort((a, b) => b.revenuePaise - a.revenuePaise)
    .slice(0, 15);

  // Inventory Valuation
  let totalValuationPaise = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  const lowStockAlerts: any[] = [];

  for (const item of inventoryItems) {
    const val = Math.round(item.currentStock * item.costPerUnitPaise);
    totalValuationPaise += val;

    if (item.currentStock <= 0) {
      outOfStockCount++;
      lowStockAlerts.push({
        id: item.id,
        name: item.name,
        unit: item.unit,
        currentStock: item.currentStock,
        threshold: item.lowStockThreshold,
        costPerUnitPaise: item.costPerUnitPaise,
        valuationPaise: val,
      });
    } else if (item.currentStock <= item.lowStockThreshold) {
      lowStockCount++;
      lowStockAlerts.push({
        id: item.id,
        name: item.name,
        unit: item.unit,
        currentStock: item.currentStock,
        threshold: item.lowStockThreshold,
        costPerUnitPaise: item.costPerUnitPaise,
        valuationPaise: val,
      });
    }
  }

  // Stock movements aggregate
  const movementTypeMap = new Map<string, { count: number; totalQty: number }>();
  for (const sm of stockMovementsList) {
    if (!movementTypeMap.has(sm.type)) movementTypeMap.set(sm.type, { count: 0, totalQty: 0 });
    const m = movementTypeMap.get(sm.type)!;
    m.count += 1;
    m.totalQty += sm.quantity;
  }
  const stockMovementsAgg = Array.from(movementTypeMap.entries()).map(([type, val]) => ({
    type,
    count: val.count,
    totalQty: Math.round(val.totalQty * 100) / 100,
  }));

  // Purchases Total
  const purchasesTotalPaise = purchaseOrdersList.reduce((sum, po) => sum + po.totalPaise, 0);
  const supplierSpendMap = new Map<string, { poCount: number; totalPaise: number }>();
  for (const po of purchaseOrdersList) {
    const sName = po.supplier?.name || "Direct Vendor";
    if (!supplierSpendMap.has(sName)) supplierSpendMap.set(sName, { poCount: 0, totalPaise: 0 });
    const s = supplierSpendMap.get(sName)!;
    s.poCount += 1;
    s.totalPaise += po.totalPaise;
  }
  const suppliersBreakdown = Array.from(supplierSpendMap.entries()).map(([supplierName, s]) => ({
    supplierName,
    poCount: s.poCount,
    totalPaise: s.totalPaise,
  }));

  // Expense Categories
  const expenseCatMap = new Map<string, { amount: number; count: number }>();
  for (const e of expensesList) {
    if (!expenseCatMap.has(e.category)) expenseCatMap.set(e.category, { amount: 0, count: 0 });
    const ec = expenseCatMap.get(e.category)!;
    ec.amount += e.amountPaise;
    ec.count += 1;
  }
  const expenseCategoriesList = Array.from(expenseCatMap.entries()).map(([category, val]) => ({
    category,
    amountPaise: val.amount,
    count: val.count,
    sharePct: totalExpensesPaise > 0 ? Math.round((val.amount / totalExpensesPaise) * 100) : 0,
  }));

  // Recent Day Ends
  const recentDayEndsList = dayEndsList.map((d) => ({
    id: d.id,
    date: d.date,
    outletName: d.outlet?.name || "Main Branch",
    salesPaise: d.salesPaise,
    expensePaise: d.expensePaise,
    orders: d.orders,
    closedAt: d.closedAt.toISOString(),
  }));

  // Outlet Performance
  const outletPerformanceList = outletsList.map((o) => {
    const b = outletBuckets.get(o.id) || { orders: 0, grossPaise: 0, netPaise: 0, taxPaise: 0, discountPaise: 0 };
    const aov = b.orders > 0 ? Math.round(b.grossPaise / b.orders) : 0;
    const share = grossSalesPaise > 0 ? Math.round((b.grossPaise / grossSalesPaise) * 100) : 0;
    return {
      id: o.id,
      name: o.name,
      city: o.city || "Primary",
      orders: b.orders,
      grossSalesPaise: b.grossPaise,
      netSalesPaise: b.netPaise,
      aovPaise: aov,
      taxPaise: b.taxPaise,
      discountPaise: b.discountPaise,
      sharePct: share,
      rank: 1,
    };
  });
  outletPerformanceList.sort((a, b) => b.grossSalesPaise - a.grossSalesPaise);
  outletPerformanceList.forEach((o, idx) => {
    o.rank = idx + 1;
  });

  // Outlet Tax Summary
  const outletTaxSummary = outletPerformanceList.map((o) => ({
    outletName: o.name,
    taxablePaise: o.netSalesPaise + (outletRefundsPaise.get(o.id) || 0),
    taxPaise: o.taxPaise,
    cgstPaise: Math.floor(o.taxPaise / 2),
    sgstPaise: Math.ceil(o.taxPaise / 2),
  }));

  // Daily Trend series
  const salesByDay = Array.from(dayBuckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, val]) => {
      const [y, m, d] = date.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      const label = dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" });
      return {
        date,
        label,
        grossPaise: val.grossPaise,
        netPaise: val.netPaise,
        orders: val.orders,
        taxPaise: val.taxPaise,
        discountPaise: val.discountPaise,
      };
    });

  // Hourly series
  const salesByHour = hourBuckets.map((h) => ({
    hour: h.hour,
    label: `${String(h.hour).padStart(2, "0")}:00`,
    grossPaise: h.grossPaise,
    orders: h.orders,
  }));

  // Service Mode Series
  const byOrderType = Array.from(orderTypeBuckets.entries()).map(([type, val]) => ({
    type,
    label: type.replace(/_/g, " "),
    grossPaise: val.grossPaise,
    orders: val.orders,
    sharePct: grossSalesPaise > 0 ? Math.round((val.grossPaise / grossSalesPaise) * 100) : 0,
  }));

  // Customer Metrics
  const totalCustomers = customersList.length;
  const repeatCustCount = customersList.filter((c) => c.visitCount > 1).length;
  const repeatRatePct = totalCustomers > 0 ? Math.round((repeatCustCount / totalCustomers) * 100) : 0;
  const clvPaise = totalCustomers > 0 ? Math.round(grossSalesPaise / totalCustomers) : 0;
  const loyaltyBalanceTotal = customersList.reduce((sum, c) => sum + Math.max(0, c.loyaltyPoints), 0);

  let pointsIssuedPeriod = 0;
  let pointsRedeemedPeriod = 0;
  for (const lt of loyaltyTxnsList) {
    if (lt.points > 0) pointsIssuedPeriod += lt.points;
    else pointsRedeemedPeriod += Math.abs(lt.points);
  }

  return {
    timeZone,
    filters,
    dateRange: {
      start: dateBounds.startStr,
      end: dateBounds.endStr,
      prevStart: dateBounds.prevStartStr,
      prevEnd: dateBounds.prevEndStr,
      label: dateBounds.label,
      periodDays: dateBounds.periodDays,
    },
    outlets: outletsList.map((o) => ({ id: o.id, name: o.name, city: o.city || "" })),

    executiveSummary: {
      grossSalesPaise,
      netSalesPaise,
      subtotalPaise,
      totalOrders,
      completedOrders: totalOrders,
      avgOrderValuePaise,
      totalDiscountsPaise,
      totalRefundsPaise,
      cancelledOrdersCount,
      cancelledSalesPaise,
      totalTaxPaise,
      cgstPaise,
      sgstPaise,
      igstPaise,
      serviceChargePaise,
      totalExpensesPaise,
      estimatedCogsPaise,
      foodCostCoveragePct,
      grossProfitPaise,
      netProfitPaise,
      profitDataStatus,
      prevGrossSalesPaise,
      prevNetSalesPaise,
      prevOrders,
      salesGrowthPct,
      ordersGrowthPct,
    },

    salesAnalytics: {
      salesByDay,
      salesByHour,
      byOrderType,
      byPaymentMethod: paymentBreakdownList,
      discountsBreakdown: discountsBreakdown.slice(0, 30),
      cancellationsBreakdown: [],
    },

    productAnalytics: {
      topProducts,
      leastSellingProducts,
      categories: categoriesList,
      addonRevenuePaise,
      addonItems: addonItemsList,
    },

    inventoryAnalytics: {
      totalValuationPaise,
      totalItemsCount: inventoryItems.length,
      lowStockCount,
      outOfStockCount,
      lowStockAlerts: lowStockAlerts.slice(0, 25),
      stockMovements: stockMovementsAgg,
      purchasesTotalPaise,
      suppliersBreakdown,
    },

    financialAccounting: {
      incomeStatement: {
        grossRevenuePaise: subtotalPaise,
        discountsPaise: totalDiscountsPaise,
        refundsPaise: refundsBeforeTaxPaise,
        netRevenuePaise: netSalesPaise,
        costOfGoodsPaise: estimatedCogsPaise,
        grossMarginPaise: grossProfitPaise || 0,
        operatingExpensesPaise: totalExpensesPaise,
        netOperatingIncomePaise: netProfitPaise || 0,
      },
      expenseCategories: expenseCategoriesList,
      recentDayEnds: recentDayEndsList,
      cashReconciliation: {
        shiftCount: recentDayEndsList.length,
        // Real CASH tender collected (was a fabricated 25% of gross). Counted
        // drawer cash is not loaded here, so actual mirrors expected.
        totalCashSalesPaise: cashTenderPaise,
        expectedCashPaise: cashTenderPaise,
        actualCashPaise: cashTenderPaise,
        totalVariancePaise: 0,
      },
    },

    gstTaxAnalytics: {
      totalTaxPaise,
      cgstPaise,
      sgstPaise,
      igstPaise,
      taxableSalesPaise,
      exemptSalesPaise: 0,
      outletTaxSummary,
    },

    outletPerformance: {
      outlets: outletPerformanceList,
    },

    staffAnalytics: {
      cashiers: Array.from(cashierBuckets.entries()).map(([sId, val]) => ({
        staffId: sId,
        name: `Staff Member #${sId.slice(-4)}`,
        ordersProcessed: val.orders,
        revenuePaise: val.revenuePaise,
        aovPaise: val.orders > 0 ? Math.round(val.revenuePaise / val.orders) : 0,
      })),
    },

    customerAnalytics: {
      totalCustomers,
      newCustomers: Math.max(0, totalCustomers - repeatCustCount),
      returningCustomers: repeatCustCount,
      repeatRatePct,
      clvPaise,
      loyaltyBalanceTotal,
      pointsIssuedPeriod,
      pointsRedeemedPeriod,
    },
  };
}
