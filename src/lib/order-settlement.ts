import type { Prisma } from "@/generated/prisma/client";
import { deductRecipeStockForOrder } from "@/lib/inventory/stock-ledger";
import { generateUnguessableToken } from "@/lib/messaging/invoice-token-service";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A guest's QR order cannot touch stock (the public connection has no access to it), so its
 * ingredients are deducted once, by the first member of staff who works on it.
 */
export async function deductQrOrderStockOnce(
  tx: Prisma.TransactionClient,
  params: { orderId: string; tenantId: string; userId?: string | null }
) {
  const order = await tx.order.findFirst({
    where: { id: params.orderId, tenantId: params.tenantId, type: "QR" },
    include: { items: { select: { menuItemId: true, quantity: true, name: true } } },
  });
  if (!order) return;
  // Same lock as reverseOrderStockConsumption, so a deduction and a cancellation cannot cross
  await tx.$executeRaw`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(${`stock_rev:${params.tenantId}:${order.orderNumber}`}))`;
  const done = await tx.stockMovement.findFirst({
    where: {
      tenantId: params.tenantId,
      type: "SALE_CONSUMPTION",
      reference: { startsWith: `Order #${order.orderNumber}:` },
    },
    select: { id: true },
  });
  if (done) return;
  await deductRecipeStockForOrder(tx, {
    tenantId: params.tenantId,
    outletId: order.outletId,
    orderId: order.id,
    orderNumber: order.orderNumber,
    userId: params.userId,
    items: order.items.flatMap((it) =>
      it.menuItemId ? [{ menuItemId: it.menuItemId, quantity: it.quantity, name: it.name }] : []
    ),
  });
}

/** Frees a table after a bill is paid, unless another bill from the last day is still unpaid there. */
export async function releaseTableAfterPayment(
  tx: Prisma.TransactionClient,
  params: { tableId: string; tenantId: string; outletId: string; paidOrderId: string }
) {
  const { tableId, tenantId, outletId, paidOrderId } = params;
  const next = await tx.order.findFirst({
    where: {
      tableId,
      tenantId,
      outletId,
      id: { not: paidOrderId },
      isPaid: false,
      status: { notIn: ["DRAFT", "CANCELLED", "REJECTED", "CLOSED", "COMPLETED"] },
      createdAt: { gte: new Date(Date.now() - DAY_MS) },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, totalPaise: true },
  });
  await tx.table.updateMany({
    where: { id: tableId, tenantId, outletId },
    data: next
      ? { status: "OCCUPIED", currentOrderId: next.id, orderTotalPaise: next.totalPaise }
      : { status: "AVAILABLE", currentOrderId: null, orderTotalPaise: 0 },
  });
}

/** Orders placed at the POS already have an invoice; a QR order gets one when staff take its payment. */
export async function ensureInvoiceRecord(
  tx: Prisma.TransactionClient,
  order: {
    id: string;
    tenantId: string;
    outletId: string;
    orderNumber: string;
    subtotalPaise: number;
    taxPaise: number;
    discountPaise: number;
    totalPaise: number;
    customerName: string | null;
    customerPhone: string | null;
  }
) {
  const existing = await tx.invoiceRecord.findUnique({ where: { orderId: order.id } });
  if (existing) return existing;
  return tx.invoiceRecord.create({
    data: {
      tenantId: order.tenantId,
      outletId: order.outletId,
      orderId: order.id,
      invoiceNumber: `INV-${order.orderNumber.replace(/^ORD-/, "")}`,
      subtotalPaise: order.subtotalPaise,
      taxPaise: order.taxPaise,
      discountPaise: order.discountPaise,
      totalPaise: order.totalPaise,
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      status: "FINALIZED",
      publicToken: generateUnguessableToken(),
      tokenExpiresAt: new Date(Date.now() + 90 * DAY_MS),
    },
  });
}
