import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { withRlsTransaction } from "@/lib/rls-context";
import { authErrorResponse, requireStaffContext } from "@/lib/server-auth";
import { buildPaginationHeaders, parsePaginationParams } from "@/lib/pagination";
import {
  getLoyaltyConfig,
  saveLoyaltyConfig,
  getOffersConfig,
  determineMembershipTier,
} from "@/lib/crm-service";

export const dynamic = "force-dynamic";

async function acquireOrderLoyaltyLock(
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

export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "pos.view",
    });
    const tenantId = membership.tenantId;
    const rlsContext = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member" as const,
    };

    const { page, limit, skip } = parsePaginationParams(req.nextUrl.searchParams, {
      defaultLimit: 40,
      maxLimit: 100,
    });

    const { config, loyaltyAgg, activeMembers, recentTxns, totalTxns } = await withRlsTransaction(rlsContext, async (tx) => {
      const loyaltyCfg = await getLoyaltyConfig(tenantId, { tx });
      const [agg, activeCount, txnRows, txnCount] = await Promise.all([
        tx.customer.aggregate({
          where: { tenantId, loyaltyPoints: { gt: 0 } },
          _sum: { loyaltyPoints: true },
        }),
        tx.customer.count({
          where: { tenantId, loyaltyPoints: { gt: 0 } },
        }),
        tx.loyaltyTxn.findMany({
          where: { customer: { tenantId } },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip,
          take: limit,
          include: {
            customer: { select: { id: true, name: true, phone: true } },
          },
        }),
        tx.loyaltyTxn.count({ where: { customer: { tenantId } } }),
      ]);
      return {
        config: loyaltyCfg,
        loyaltyAgg: agg,
        activeMembers: activeCount,
        recentTxns: txnRows,
        totalTxns: txnCount,
      };
    });

    // Aggregate program figures
    const totalBalance = loyaltyAgg._sum.loyaltyPoints ?? 0;

    let totalIssued = 0;
    let totalRedeemed = 0;
    for (const t of recentTxns) {
      if (t.points > 0) totalIssued += t.points;
      else totalRedeemed += Math.abs(t.points);
    }

    return NextResponse.json(
      {
        config,
        stats: {
          totalBalance,
          activeMembers,
          recentIssued: totalIssued,
          recentRedeemed: totalRedeemed,
        },
        transactions: recentTxns,
        pagination: {
          page,
          limit,
          total: totalTxns,
          hasMore: page * limit < totalTxns,
        },
      },
      { headers: buildPaginationHeaders({ page, limit, total: totalTxns }) }
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action } = body;
    const isAdminAction = ["UPDATE_CONFIG", "ADJUST", "REVERSE"].includes(String(action));
    const { user, membership } = await requireStaffContext({
      tenantId: typeof body?.tenantId === "string" ? body.tenantId : undefined,
      ...(isAdminAction
        ? { roles: ["OWNER", "MANAGER", "HEAD_OFFICE"] }
        : { permission: "pos.view" }),
    });
    const tenantId = membership.tenantId;
    const rlsContext = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member" as const,
    };

    // 1. Update program rules
    if (action === "UPDATE_CONFIG") {
      const updated = await withRlsTransaction(rlsContext, async (tx) => {
        return await saveLoyaltyConfig(tenantId, body.config, { tx });
      });
      return NextResponse.json({ success: true, config: updated });
    }

    // 2. Points Earn on Order
    if (action === "EARN") {
      const { customerId, customerPhone, orderId, eligibleAmountPaise } = body;
      if (!customerId && !customerPhone) {
        return NextResponse.json({ error: "Customer identification required." }, { status: 400 });
      }

      const res = await withRlsTransaction(rlsContext, async (tx) => {
        const config = await getLoyaltyConfig(tenantId, { tx });
        if (!config.enabled) {
          return { status: 400 as const, payload: { error: "Loyalty rewards program is currently disabled." } };
        }

        let ownedOrder: { id: string; orderNumber: string } | null = null;
        if (orderId) {
          ownedOrder = await tx.order.findFirst({
            where: {
              tenantId,
              OR: [{ id: String(orderId) }, { orderNumber: String(orderId) }],
            },
            select: { id: true, orderNumber: true },
          });
          if (!ownedOrder) {
            return { status: 404 as const, payload: { error: "Order not found in organization." } };
          }
          await acquireOrderLoyaltyLock(tx, tenantId, ownedOrder.id, "earn");
        }

        const customer = await tx.customer.findFirst({
          where: {
            tenantId,
            ...(customerId ? { id: String(customerId) } : { phone: String(customerPhone) }),
          },
        });

        if (!customer) {
          return { status: 404 as const, payload: { error: "Customer not found." } };
        }

        // Idempotency: Prevent awarding points twice for the same order across EARN/EARNED
        if (ownedOrder) {
          const existingTxn = await tx.loyaltyTxn.findFirst({
            where: {
              customerId: customer.id,
              type: { in: ["EARN", "EARNED"] },
              OR: [
                { reference: { contains: ownedOrder.id } },
                { reference: { contains: ownedOrder.orderNumber } },
              ],
            },
          });
          if (existingTxn) {
            return {
              status: 200 as const,
              payload: {
                success: true,
                pointsEarned: existingTxn.points,
                balance: customer.loyaltyPoints,
                alreadyProcessed: true,
              },
            };
          }
        }

        const offers = await getOffersConfig(tenantId, { tx });
        const tier = determineMembershipTier(customer.totalSpentPaise, offers.membershipTiers);

        const eligibleRs = Math.floor((Number(eligibleAmountPaise) || 0) / 100);
        const basePoints = Math.floor((eligibleRs / 100) * config.pointsPerHundredRupees);
        const pointsEarned = Math.max(1, Math.round(basePoints * (tier.pointsMultiplier || 1.0)));

        if (pointsEarned <= 0) {
          return {
            status: 200 as const,
            payload: { success: true, pointsEarned: 0, balance: customer.loyaltyPoints },
          };
        }

        await tx.customer.updateMany({
          where: { id: customer.id, tenantId },
          data: { loyaltyPoints: { increment: pointsEarned } },
        });
        const updatedCust = await tx.customer.findFirst({
          where: { id: customer.id, tenantId },
        });
        const txn = await tx.loyaltyTxn.create({
          data: {
            customerId: customer.id,
            points: pointsEarned,
            type: "EARNED",
            reference: ownedOrder
              ? `Order #${ownedOrder.orderNumber} (${ownedOrder.id}) (${tier.name} ${tier.pointsMultiplier}x)`
              : "Bill Earn",
          },
        });

        return {
          status: 200 as const,
          payload: {
            success: true,
            pointsEarned,
            newBalance: updatedCust?.loyaltyPoints ?? customer.loyaltyPoints + pointsEarned,
            transaction: txn,
          },
        };
      });

      return NextResponse.json(res.payload, { status: res.status });
    }

    // 3. Points Redemption at POS (atomic conditional balance debit)
    if (action === "REDEEM") {
      const { customerId, customerPhone, pointsToRedeem, orderId, orderSubtotalPaise } = body;
      const pts = parseInt(String(pointsToRedeem || 0), 10);

      if (!Number.isFinite(pts) || pts <= 0) {
        return NextResponse.json({ error: "Invalid points amount specified." }, { status: 400 });
      }
      if (!customerId && !customerPhone) {
        return NextResponse.json({ error: "Customer identification required." }, { status: 400 });
      }

      const res = await withRlsTransaction(rlsContext, async (tx) => {
        const config = await getLoyaltyConfig(tenantId, { tx });
        if (!config.enabled) {
          return { status: 400 as const, payload: { error: "Loyalty rewards program is currently disabled." } };
        }

        if (pts < config.minRedemptionPoints) {
          return {
            status: 400 as const,
            payload: { error: `Minimum ${config.minRedemptionPoints} points required for redemption.` },
          };
        }

        if (config.maxRedemptionPoints > 0 && pts > config.maxRedemptionPoints) {
          return {
            status: 400 as const,
            payload: { error: `Maximum ${config.maxRedemptionPoints} points can be redeemed per bill.` },
          };
        }

        let ownedOrder: { id: string; orderNumber: string } | null = null;
        if (orderId) {
          ownedOrder = await tx.order.findFirst({
            where: {
              tenantId,
              OR: [{ id: String(orderId) }, { orderNumber: String(orderId) }],
            },
            select: { id: true, orderNumber: true },
          });
          if (!ownedOrder) {
            return { status: 404 as const, payload: { error: "Order not found in organization." } };
          }
        }

        const customer = await tx.customer.findFirst({
          where: {
            tenantId,
            ...(customerId ? { id: String(customerId) } : { phone: String(customerPhone) }),
          },
        });

        if (!customer) {
          return { status: 404 as const, payload: { error: "Customer not found." } };
        }

        const discountPaise = pts * config.rupeesPerPoint * 100;
        if (orderSubtotalPaise && config.maxDiscountPercentage > 0) {
          const maxAllowedDiscountPaise = Math.round(
            Number(orderSubtotalPaise) * (config.maxDiscountPercentage / 100)
          );
          if (discountPaise > maxAllowedDiscountPaise) {
            return {
              status: 400 as const,
              payload: {
                error: `Points discount exceeds max allowed ${config.maxDiscountPercentage}% cap of bill (Max: ₹${Math.round(
                  maxAllowedDiscountPaise / 100
                )}).`,
              },
            };
          }
        }

        // Atomic conditional balance debit prevents concurrent over-redemption / negative balance
        const debited = await tx.customer.updateMany({
          where: {
            id: customer.id,
            tenantId,
            loyaltyPoints: { gte: pts },
          },
          data: { loyaltyPoints: { decrement: pts } },
        });

        if (debited.count === 0) {
          return {
            status: 400 as const,
            payload: {
              error: `Insufficient loyalty balance. Available: ${customer.loyaltyPoints} points.`,
            },
          };
        }

        const updatedCust = await tx.customer.findFirst({
          where: { id: customer.id, tenantId },
        });

        const txn = await tx.loyaltyTxn.create({
          data: {
            customerId: customer.id,
            points: -pts,
            type: "REDEEMED",
            reference: ownedOrder
              ? `Redemption for Order #${ownedOrder.orderNumber} (${ownedOrder.id})`
              : "Bill Redemption",
          },
        });

        return {
          status: 200 as const,
          payload: {
            success: true,
            pointsRedeemed: pts,
            discountPaise,
            newBalance: updatedCust?.loyaltyPoints ?? customer.loyaltyPoints - pts,
            transaction: txn,
          },
        };
      });

      return NextResponse.json(res.payload, { status: res.status });
    }

    // 4. Manual Adjustment with reason (atomic conditional update)
    if (action === "ADJUST") {
      const { customerId, points, reason } = body;
      const pts = parseInt(String(points || 0), 10);

      if (!Number.isFinite(pts) || !pts) {
        return NextResponse.json({ error: "Non-zero adjustment points required." }, { status: 400 });
      }
      if (!customerId) {
        return NextResponse.json({ error: "Customer ID is required." }, { status: 400 });
      }

      const res = await withRlsTransaction(rlsContext, async (tx) => {
        const customer = await tx.customer.findFirst({
          where: { id: String(customerId), tenantId },
        });

        if (!customer) {
          return { status: 404 as const, payload: { error: "Customer not found." } };
        }

        if (pts < 0) {
          const debitAmt = Math.abs(pts);
          const adjusted = await tx.customer.updateMany({
            where: {
              id: customer.id,
              tenantId,
              loyaltyPoints: { gte: debitAmt },
            },
            data: { loyaltyPoints: { decrement: debitAmt } },
          });
          if (adjusted.count === 0) {
            return {
              status: 400 as const,
              payload: {
                error: `Cannot debit points below 0. Current balance: ${customer.loyaltyPoints}.`,
              },
            };
          }
        } else {
          await tx.customer.updateMany({
            where: { id: customer.id, tenantId },
            data: { loyaltyPoints: { increment: pts } },
          });
        }

        const updatedCust = await tx.customer.findFirst({
          where: { id: customer.id, tenantId },
        });

        const txn = await tx.loyaltyTxn.create({
          data: {
            customerId: customer.id,
            points: pts,
            type: "MANUAL_ADJUSTMENT",
            reference: reason || "Manual Staff Adjustment",
          },
        });

        return {
          status: 200 as const,
          payload: {
            success: true,
            pointsAdjusted: pts,
            newBalance: updatedCust?.loyaltyPoints ?? customer.loyaltyPoints + pts,
            transaction: txn,
          },
        };
      });

      return NextResponse.json(res.payload, { status: res.status });
    }

    // 5. Points Reversal on Refund / Cancellation (serialized, idempotent, replay-protected)
    if (action === "REVERSE") {
      const { orderId } = body;
      if (!orderId) {
        return NextResponse.json({ error: "OrderId required for loyalty reversal." }, { status: 400 });
      }

      const res = await withRlsTransaction(rlsContext, async (tx) => {
        const ownedOrder = await tx.order.findFirst({
          where: {
            tenantId,
            OR: [{ id: String(orderId) }, { orderNumber: String(orderId) }],
          },
          select: { id: true, orderNumber: true },
        });
        if (!ownedOrder) {
          return { status: 404 as const, payload: { error: "Order not found in organization." } };
        }

        // Serialize concurrent reversals for the same order inside PostgreSQL transaction
        await acquireOrderLoyaltyLock(tx, tenantId, ownedOrder.id, "reverse");

        // Guard against duplicate reversal replay
        const alreadyReversed = await tx.loyaltyTxn.findFirst({
          where: {
            customer: { tenantId },
            type: "REFUND_REVERSAL",
            OR: [
              { reference: { contains: ownedOrder.id } },
              { reference: { contains: ownedOrder.orderNumber } },
            ],
          },
        });

        if (alreadyReversed) {
          return {
            status: 409 as const,
            payload: { error: "Loyalty points for this order have already been reversed." },
          };
        }

        // Find all EARN/EARNED/REDEEM/REDEEMED txns referencing this order scoped to tenant
        const txns = await tx.loyaltyTxn.findMany({
          where: {
            customer: { tenantId },
            OR: [
              { reference: { contains: ownedOrder.id } },
              { reference: { contains: ownedOrder.orderNumber } },
            ],
            type: { in: ["EARN", "EARNED", "REDEEM", "REDEEMED"] },
          },
        });

        if (txns.length === 0) {
          return {
            status: 200 as const,
            payload: { success: true, message: "No loyalty transactions associated with order." },
          };
        }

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
              reference: `Reversal for Order #${ownedOrder.orderNumber} (${ownedOrder.id})`,
            },
          });
          reversedCount += 1;
        }

        return {
          status: 200 as const,
          payload: { success: true, reversedCount },
        };
      });

      return NextResponse.json(res.payload, { status: res.status });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (err) {
    return authErrorResponse(err);
  }
}
