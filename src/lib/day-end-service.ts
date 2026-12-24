import type { Prisma } from "@/generated/prisma/client";
import { withOptionalRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { appCache } from "@/lib/cache";
import { getTimeZoneDayBoundsUtc } from "@/lib/timezone";

export interface DayEndCloseParams {
  tenantId: string;
  outletId: string;
  userId?: string | null;
  date?: string | null;
  openingFloatPaise?: number;
  countedCashPaise?: number | null;
  cashAdditionsPaise?: number;
  cashAdditionsReason?: string | null;
  cashWithdrawalsPaise?: number;
  cashWithdrawalsReason?: string | null;
  managerNotes?: string | null;
  forceCloseWithOpenOrders?: boolean;
  tx?: Prisma.TransactionClient;
  rlsContext?: RlsContextParams;
}

export async function closeOutletDayEnd(params: DayEndCloseParams) {
  const rlsCtx: RlsContextParams = params.rlsContext ?? {
    userId: params.userId ?? null,
    tenantId: params.tenantId,
    outletId: params.outletId,
    accessMode: "tenant_member",
  };

  const outcome = await withOptionalRlsTransaction(
    rlsCtx,
    async (tx) => {
      const outlet = await tx.outlet.findFirst({
        where: { id: params.outletId, tenantId: params.tenantId },
        include: { tenant: { select: { name: true, timeZone: true } } },
      });

      if (!outlet) {
        return { error: "Invalid outlet for organization", status: 403 as const };
      }

      const bounds = getTimeZoneDayBoundsUtc(params.date, outlet.tenant?.timeZone);

      // Check for any unfinished orders (including PREPARING/READY/SERVED and cross-midnight open orders)
      const pendingOrdersCount = await tx.order.count({
        where: {
          tenantId: params.tenantId,
          outletId: params.outletId,
          status: {
            in: [
              "DRAFT",
              "OPEN",
              "PLACED",
              "ACCEPTED",
              "IN_PROGRESS",
              "PREPARING",
              "READY",
              "SERVED",
              "BILL_REQUESTED",
              "BILLED",
            ],
          },
          // A bill paid at the POS keeps the status BILLED, so only unpaid ones are still open
          NOT: { status: { in: ["BILLED", "IN_PROGRESS"] }, isPaid: true },
          ...(params.date ? { createdAt: { lte: bounds.endOfDay } } : {}),
        },
      });

      if (pendingOrdersCount > 0 && !params.forceCloseWithOpenOrders) {
        return {
          error: `There are ${pendingOrdersCount} unbilled/open dining orders remaining today. Settle or cancel them before day-end closing.`,
          status: 409 as const,
          pendingOrdersCount,
        };
      }

      const orders = await tx.order.findMany({
        where: {
          tenantId: params.tenantId,
          outletId: params.outletId,
          status: { not: "CANCELLED" },
          createdAt: { gte: bounds.startOfDay, lte: bounds.endOfDay },
        },
        select: {
          totalPaise: true,
          subtotalPaise: true,
          taxPaise: true,
          discountPaise: true,
          serviceChargePaise: true,
        },
      });

      const cancelledOrdersCount = await tx.order.count({
        where: {
          tenantId: params.tenantId,
          outletId: params.outletId,
          status: "CANCELLED",
          createdAt: { gte: bounds.startOfDay, lte: bounds.endOfDay },
        },
      });

      const payments = await tx.payment.findMany({
        where: {
          tenantId: params.tenantId,
          outletId: params.outletId,
          status: { in: ["COMPLETED", "PARTIALLY_REFUNDED"] },
          order: { status: { not: "CANCELLED" } },
          createdAt: { gte: bounds.startOfDay, lte: bounds.endOfDay },
        },
        select: { method: true, amountPaise: true, refundedPaise: true },
      });

      const expenseAgg = await tx.expense.aggregate({
        where: {
          tenantId: params.tenantId,
          outletId: params.outletId,
          createdAt: { gte: bounds.startOfDay, lte: bounds.endOfDay },
        },
        _sum: { amountPaise: true },
      });

      const refundsRaw = await tx.paymentRefund.findMany({
        where: {
          tenantId: params.tenantId,
          status: "PROCESSED",
          createdAt: { gte: bounds.startOfDay, lte: bounds.endOfDay },
        },
        select: { amountPaise: true, orderId: true },
      });

      let refundedPaise = 0;
      if (refundsRaw.length > 0) {
        const refundOrderIds = Array.from(new Set(refundsRaw.map((r) => r.orderId)));
        const outletOrders = await tx.order.findMany({
          where: {
            tenantId: params.tenantId,
            outletId: params.outletId,
            id: { in: refundOrderIds },
            // A fully refunded order is cancelled and already missing from sales
            status: { not: "CANCELLED" },
          },
          select: { id: true },
        });
        const outletOrderSet = new Set(outletOrders.map((o) => o.id));
        refundedPaise = refundsRaw
          .filter((r) => outletOrderSet.has(r.orderId))
          .reduce((sum, r) => sum + r.amountPaise, 0);
      }

      const totalSalesPaise = orders.reduce((s, o) => s + o.totalPaise, 0);
      const totalTaxPaise = orders.reduce((s, o) => s + o.taxPaise, 0);
      const totalDiscountPaise = orders.reduce((s, o) => s + o.discountPaise, 0);
      const ordersCount = orders.length;
      const totalExpensePaise = expenseAgg._sum.amountPaise || 0;
      const netSalesPaise = Math.max(0, totalSalesPaise - refundedPaise);

      let cashSalesPaise = 0;
      let upiSalesPaise = 0;
      let cardSalesPaise = 0;
      let onlineSalesPaise = 0;
      let otherSalesPaise = 0;

      for (const p of payments) {
        const netAmount = Math.max(0, p.amountPaise - (p.refundedPaise || 0));
        if (netAmount <= 0) continue;
        const method = (p.method || "").toUpperCase();
        if (method === "CASH") cashSalesPaise += netAmount;
        else if (method === "UPI") upiSalesPaise += netAmount;
        else if (method === "CARD") cardSalesPaise += netAmount;
        else if (method === "RAZORPAY_ONLINE") onlineSalesPaise += netAmount;
        else otherSalesPaise += netAmount;
      }

      const openingFloatPaise = Number.isFinite(params.openingFloatPaise)
        ? Math.max(0, Math.round(params.openingFloatPaise!))
        : 0;
      const cashAdditionsPaise = Number.isFinite(params.cashAdditionsPaise)
        ? Math.max(0, Math.round(params.cashAdditionsPaise!))
        : 0;
      const cashWithdrawalsPaise = Number.isFinite(params.cashWithdrawalsPaise)
        ? Math.max(0, Math.round(params.cashWithdrawalsPaise!))
        : 0;

      // Expected Cash in Drawer
      const expectedCashPaise = openingFloatPaise + cashSalesPaise + cashAdditionsPaise - cashWithdrawalsPaise;
      const countedCashPaise =
        params.countedCashPaise !== undefined &&
        params.countedCashPaise !== null &&
        Number.isFinite(params.countedCashPaise)
          ? Math.round(params.countedCashPaise)
          : expectedCashPaise;
      const cashVariancePaise = countedCashPaise - expectedCashPaise;

      const existing = await tx.dayEndSummary.findFirst({
        where: {
          tenantId: params.tenantId,
          outletId: params.outletId,
          date: bounds.date,
        },
      });

      const now = new Date();
      const summary = existing
        ? await tx.dayEndSummary.update({
            where: { id: existing.id },
            data: {
              salesPaise: totalSalesPaise,
              expensePaise: totalExpensePaise,
              orders: ordersCount,
              closedAt: now,
            },
          })
        : await tx.dayEndSummary.create({
            data: {
              tenantId: params.tenantId,
              outletId: params.outletId,
              date: bounds.date,
              salesPaise: totalSalesPaise,
              expensePaise: totalExpensePaise,
              orders: ordersCount,
              closedAt: now,
            },
          });

      if (params.userId) {
        await tx.auditLog.create({
          data: {
            tenantId: params.tenantId,
            userId: params.userId,
            action: existing ? "DAY_END_RECLOSED" : "DAY_END_CLOSED",
            entity: "DayEndSummary",
            entityId: summary.id,
            metadataJson: JSON.stringify({
              outletId: params.outletId,
              date: bounds.date,
              timeZone: bounds.timeZone,
              salesPaise: totalSalesPaise,
              netSalesPaise,
              refundedPaise,
              ordersCount,
              cancelledOrdersCount,
              pendingOrdersCount,
              cashSalesPaise,
              upiSalesPaise,
              cardSalesPaise,
              onlineSalesPaise,
              openingFloatPaise,
              cashAdditionsPaise,
              cashAdditionsReason: params.cashAdditionsReason,
              cashWithdrawalsPaise,
              cashWithdrawalsReason: params.cashWithdrawalsReason,
              countedCashPaise,
              expectedCashPaise,
              variancePaise: cashVariancePaise,
              managerNotes: params.managerNotes,
            }),
          },
        });
      }

      const zReport = {
        reportType: "DAILY_Z_REPORT",
        date: bounds.date,
        timeZone: bounds.timeZone,
        closedAt: summary.closedAt.toISOString(),
        outletName: outlet.name,
        tenantName: outlet.tenant?.name || "Restaurant",
        ordersCount,
        cancelledOrdersCount,
        pendingOrdersCount,
        totalSalesPaise,
        netSalesPaise,
        refundedPaise,
        totalTaxPaise,
        totalDiscountPaise,
        cashSalesPaise,
        upiSalesPaise,
        cardSalesPaise,
        onlineSalesPaise,
        otherSalesPaise,
        totalExpensePaise,
        openingFloatPaise,
        cashAdditionsPaise,
        cashAdditionsReason: params.cashAdditionsReason,
        cashWithdrawalsPaise,
        cashWithdrawalsReason: params.cashWithdrawalsReason,
        countedCashPaise,
        expectedCashPaise,
        cashVariancePaise,
        managerNotes: params.managerNotes,
      };

      return { summary, zReport };
    },
    { tx: params.tx }
  );

  if (!("error" in outcome)) {
    appCache.delPrefix(`report_${params.tenantId}`);
  }

  return outcome;
}
