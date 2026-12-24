import type { Prisma } from "@/generated/prisma/client";

/** Serialises points changes for one order inside the caller's transaction. */
export async function acquireOrderLoyaltyLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  scope: "earn" | "reverse"
): Promise<void> {
  if (!/^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || "")) {
    return;
  }
  const lockKey = `loyalty_${scope}:${tenantId}:${orderId}`;
  await (tx as any).$executeRawUnsafe(
    `SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext($1))`,
    lockKey
  );
}

/** Gives back redeemed points and takes back earned ones. Safe to call twice for one order. */
export async function reverseOrderLoyaltyPoints(
  tx: Prisma.TransactionClient,
  tenantId: string,
  order: { id: string; orderNumber: string }
): Promise<{ alreadyReversed: boolean; reversedCount: number }> {
  // Serialize concurrent reversals for the same order inside PostgreSQL transaction
  await acquireOrderLoyaltyLock(tx, tenantId, order.id, "reverse");

  // Guard against duplicate reversal replay
  const alreadyReversed = await tx.loyaltyTxn.findFirst({
    where: {
      customer: { tenantId },
      type: "REFUND_REVERSAL",
      OR: [
        { reference: { contains: order.id } },
        { reference: { contains: order.orderNumber } },
      ],
    },
  });

  if (alreadyReversed) {
    return { alreadyReversed: true, reversedCount: 0 };
  }

  // Find all EARN/EARNED/REDEEM/REDEEMED txns referencing this order scoped to tenant
  const txns = await tx.loyaltyTxn.findMany({
    where: {
      customer: { tenantId },
      OR: [
        { reference: { contains: order.id } },
        { reference: { contains: order.orderNumber } },
      ],
      type: { in: ["EARN", "EARNED", "REDEEM", "REDEEMED"] },
    },
  });

  let reversedCount = 0;
  for (const t of txns) {
    const reversePoints = -t.points;
    const customer = await tx.customer.findFirst({
      where: { id: t.customerId, tenantId },
      select: { id: true, loyaltyPoints: true },
    });
    if (!customer) continue;

    // Clamp negative reversals so balance never drops below 0
    const effectiveDelta =
      reversePoints < 0
        ? -Math.min(Math.max(0, customer.loyaltyPoints), Math.abs(reversePoints))
        : reversePoints;

    if (effectiveDelta !== 0) {
      await tx.customer.updateMany({
        where: { id: customer.id, tenantId },
        data: { loyaltyPoints: { increment: effectiveDelta } },
      });
    }

    await tx.loyaltyTxn.create({
      data: {
        customerId: customer.id,
        points: effectiveDelta,
        type: "REFUND_REVERSAL",
        reference: `Reversal for Order #${order.orderNumber} (${order.id})`,
      },
    });
    reversedCount += 1;
  }

  return { alreadyReversed: false, reversedCount };
}

/**
 * Takes money that went back to the customer, or was never paid, off their total spend.
 * With `cancelled`, the visit and the points of the bill are undone too.
 */
export async function reverseCustomerSale(
  tx: Prisma.TransactionClient,
  order: { id: string; orderNumber: string; tenantId: string; customerPhone: string | null },
  amountPaise: number,
  cancelled: boolean
): Promise<void> {
  const phone = order.customerPhone?.trim();
  // Only bills made by staff are added to a customer's totals; QR and delivery-app orders are not
  if (!phone || !order.orderNumber.startsWith("ORD-")) return;

  const customer = await tx.customer.findFirst({
    where: { tenantId: order.tenantId, phone },
    select: { id: true, totalSpentPaise: true, visitCount: true },
  });
  if (customer) {
    await tx.customer.updateMany({
      where: { id: customer.id, tenantId: order.tenantId },
      data: {
        totalSpentPaise: { decrement: Math.min(Math.max(0, amountPaise), customer.totalSpentPaise) },
        ...(cancelled && customer.visitCount > 0 ? { visitCount: { decrement: 1 } } : {}),
      },
    });
  }
  if (cancelled) await reverseOrderLoyaltyPoints(tx, order.tenantId, order);
}
