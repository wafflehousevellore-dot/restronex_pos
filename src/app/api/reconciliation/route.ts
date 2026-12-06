import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction } from "@/lib/rls-context";
import { authErrorResponse, getTenantOutletScope, requireOutletAccess, requireStaffContext } from "@/lib/server-auth";

export interface ReconciliationItem {
  id: string; // Order ID
  orderNumber: string;
  date: string;
  outletId: string;
  outletName: string;
  channel: string; // POS, SWIGGY, ZOMATO, QR, ONLINE
  billAmountPaise: number;
  totalPaidPaise: number;
  refundedPaise: number;
  variancePaise: number;
  reconciliationStatus: "MATCHED" | "DISCREPANCY" | "PENDING_GATEWAY" | "REFUNDED" | "UNPAID";
  primaryMethod: string;
  payments: Array<{
    id: string;
    method: string;
    amountPaise: number;
    status: string;
    reference?: string | null;
    razorpayPaymentId?: string | null;
    cardLast4?: string | null;
  }>;
  resolutionNotes?: string | null;
}

/**
 * GET /api/reconciliation?outletId=...&status=...&limit=50
 * Reconciles orders against tender records and payment attempts.
 */
export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "reports.financial",
    });
    const tenantId = membership.tenantId;
    const allowedOutlets = await getTenantOutletScope(membership, req.nextUrl.searchParams.get("outletId"));
    const statusFilter = req.nextUrl.searchParams.get("status");
    const limit = Math.min(100, Math.max(10, parseInt(req.nextUrl.searchParams.get("limit") || "60", 10)));

    const { orders, reconciliationLogs } = await withRlsTransaction(
      {
        userId: user.id,
        clerkUserId: user.clerkUserId ?? null,
        userEmail: user.email,
        tenantId,
        outletId: membership.outletId ?? null,
        accessMode: "tenant_member",
      },
      async (tx) => {
        const orders = await tx.order.findMany({
          where: {
            tenantId,
            outletId: { in: allowedOutlets },
            status: { not: "CANCELLED" },
          },
          include: {
            outlet: { select: { id: true, name: true } },
            payments: {
              select: {
                id: true,
                method: true,
                amountPaise: true,
                status: true,
                reference: true,
                razorpayPaymentId: true,
                cardLast4: true,
                refundedPaise: true,
              },
            },
          },
          orderBy: { createdAt: "desc" },
          take: limit,
        });

        const reconciliationLogs = await tx.paymentReconciliationLog.findMany({
          where: { tenantId },
          orderBy: { reconciledAt: "desc" },
          take: 100,
        });

        return { orders, reconciliationLogs };
      }
    );
  const logMap = new Map(reconciliationLogs.map((l) => [l.referenceId, l]));

  let matchedPaise = 0;
  let discrepancyPaise = 0;
  const pendingGatewayPaise = 0;
  let aggregatorVolumePaise = 0;

  const items: ReconciliationItem[] = orders.map((order) => {
    const totalPaid = order.payments.reduce((sum, p) => sum + p.amountPaise, 0);
    const totalRefunded = order.payments.reduce((sum, p) => sum + (p.refundedPaise || 0), 0);
    const netPaid = totalPaid - totalRefunded;
    const variance = netPaid - order.totalPaise;

    const isAggregator = (order.channel === "SWIGGY" || order.channel === "ZOMATO" || order.aggregatorOrderId);
    if (isAggregator) {
      aggregatorVolumePaise += order.totalPaise;
    }

    let status: ReconciliationItem["reconciliationStatus"] = "MATCHED";

    if (totalRefunded > 0 && netPaid === 0) {
      status = "REFUNDED";
    } else if (order.payments.length === 0) {
      status = "UNPAID";
      discrepancyPaise += order.totalPaise;
    } else if (Math.abs(variance) > 100) { // Discrepancy > ₹1
      status = "DISCREPANCY";
      discrepancyPaise += Math.abs(variance);
    } else {
      status = "MATCHED";
      matchedPaise += order.totalPaise;
    }

    const primaryMethod = order.payments[0]?.method || (isAggregator ? order.channel || "AGGREGATOR" : "UNPAID");
    const existingLog = logMap.get(order.id);

    return {
      id: order.id,
      orderNumber: order.orderNumber,
      date: order.createdAt.toISOString(),
      outletId: order.outletId,
      outletName: order.outlet.name,
      channel: isAggregator ? (order.channel || "AGGREGATOR") : (order.serviceMode || "POS"),
      billAmountPaise: order.totalPaise,
      totalPaidPaise: totalPaid,
      refundedPaise: totalRefunded,
      variancePaise: variance,
      reconciliationStatus: existingLog?.status === "RESOLVED" ? "MATCHED" : status,
      primaryMethod,
      payments: order.payments,
      resolutionNotes: existingLog?.notes || null,
    };
  });

  const filteredItems = statusFilter && statusFilter !== "ALL"
    ? items.filter((i) => i.reconciliationStatus === statusFilter)
    : items;

    return NextResponse.json({
      ok: true,
      items: filteredItems,
      summary: {
        totalAuditedOrders: items.length,
        matchedPaise,
        discrepancyPaise,
        pendingGatewayPaise,
        aggregatorVolumePaise,
        matchedCount: items.filter((i) => i.reconciliationStatus === "MATCHED").length,
        discrepancyCount: items.filter((i) => i.reconciliationStatus === "DISCREPANCY" || i.reconciliationStatus === "UNPAID").length,
      },
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

/**
 * POST /api/reconciliation
 * Sign off and resolve payment discrepancies with audit stamping.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { orderId, status = "RESOLVED", notes } = body;
    if (!orderId) return NextResponse.json({ error: "orderId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      tenantId: body?.tenantId || undefined,
      permission: "reports.financial",
    });
    const tenantId = membership.tenantId;

    const rlsCtx = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      userEmail: user.email,
      tenantId,
      outletId: membership.outletId ?? null,
      accessMode: "tenant_member" as const,
    };

    const order = await withRlsTransaction(rlsCtx, (tx) =>
      tx.order.findFirst({
        where: { id: String(orderId), tenantId },
        select: {
          id: true,
          outletId: true,
          payments: {
            select: {
              id: true,
              method: true,
              status: true,
              reference: true,
              razorpayPaymentId: true,
            },
          },
        },
      })
    );
    if (!order) {
      return NextResponse.json({ error: "Order not found in organization" }, { status: 404 });
    }
    await requireOutletAccess(membership, order.outletId);

    if (status === "RESOLVED") {
      const hasUnverifiedGateway = order.payments.some(
        (p) =>
          (p.method === "RAZORPAY_ONLINE" || p.method === "PHONEPE") &&
          p.status !== "COMPLETED" &&
          p.status !== "PARTIALLY_REFUNDED" &&
          p.status !== "REFUNDED"
      );
      if (hasUnverifiedGateway) {
        return NextResponse.json(
          { error: "Cannot mark unverified or pending gateway transaction as resolved." },
          { status: 400 }
        );
      }
    }

    const txOutcome = await withRlsTransaction(
      { ...rlsCtx, outletId: order.outletId },
      async (tx) => {
        if (status === "RESOLVED") {
          const existingResolved = await tx.paymentReconciliationLog.findFirst({
            where: {
              tenantId,
              source: "ORDER",
              referenceId: order.id,
              status: "RESOLVED",
            },
          });
          if (existingResolved) {
            return {
              error: "Order has already been reconciled and resolved.",
              status: 409 as const,
            };
          }
        }

        const log = await tx.paymentReconciliationLog.create({
          data: {
            tenantId,
            source: "ORDER",
            referenceId: order.id,
            status,
            notes: notes?.trim() || "Manually reconciled and authorized by manager.",
            metadataJson: JSON.stringify({ userId: user.id, resolvedAt: new Date().toISOString() }),
          },
        });

        await tx.auditLog.create({
          data: {
            tenantId,
            userId: user.id,
            action: "PAYMENT_RECONCILIATION_RESOLVED",
            entity: "Order",
            entityId: order.id,
            metadataJson: JSON.stringify({ status, notes }),
          },
        });

        return { ok: true as const, log };
      }
    );

    if ("error" in txOutcome) {
      return NextResponse.json({ error: txOutcome.error }, { status: txOutcome.status });
    }

    return NextResponse.json({ ok: true, log: txOutcome.log });
  } catch (err) {
    return authErrorResponse(err);
  }
}
