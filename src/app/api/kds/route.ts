import { normalizeTimeZone } from "@/lib/timezone";
import { NextRequest, NextResponse } from "next/server";
import { deductQrOrderStockOnce } from "@/lib/order-settlement";
import crypto from "crypto";
import type { Prisma } from "@/generated/prisma/client";
import {
  requireStaffContext,
  getTenantOutletScope,
  requireOutletAccess,
  requirePermission,
  authErrorResponse,
} from "@/lib/server-auth";
import { applyTransactionRlsContext, withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { appCache, getOrSetCache } from "@/lib/cache";
import { buildPaginationHeaders, parsePaginationParams } from "@/lib/pagination";
import { broadcastKdsEvent } from "@/lib/kds-events";
import {
  acknowledgeKitchenTicket,
  updateKitchenTicketStatus,
  type KitchenTicketMutationResult,
} from "@/lib/order-ingestion";

export const dynamic = "force-dynamic";

function httpError(status: number, message: string): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const outletId = req.nextUrl.searchParams.get("outletId");
    const ticketId = req.nextUrl.searchParams.get("ticketId");
    const station = req.nextUrl.searchParams.get("station");
    const status = req.nextUrl.searchParams.get("status");

    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "kitchen.view",
    });
    const tenantId = membership.tenantId;
    const allowedOutletIds = await getTenantOutletScope(membership, outletId);
    if (allowedOutletIds.length === 0) {
      return ticketId ? NextResponse.json({ error: "Ticket not found" }, { status: 404 }) : NextResponse.json([]);
    }

    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: allowedOutletIds.length === 1 ? allowedOutletIds[0] : null,
      accessMode: "tenant_member",
    };

    const ticketInclude = {
      order: {
        include: {
          items: { include: { addons: true } },
          table: { select: { id: true, number: true, area: true } },
          payments: {
            select: { id: true, method: true, amountPaise: true, status: true, createdAt: true },
            orderBy: { createdAt: "desc" as const },
            take: 1,
          },
        },
      },
    } satisfies Prisma.KitchenTicketInclude;

    if (ticketId) {
      const ticket = await withRlsTransaction(rlsCtx, (tx) =>
        tx.kitchenTicket.findFirst({
          where: { id: ticketId, tenantId, outletId: { in: allowedOutletIds } },
          include: ticketInclude,
        })
      );
      if (!ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
      return NextResponse.json(ticket, { headers: { "Cache-Control": "private, no-cache" } });
    }

    const whereClause: Prisma.KitchenTicketWhereInput = { tenantId, outletId: { in: allowedOutletIds } };
    if (station && station !== "ALL") whereClause.station = station;
    if (status && status !== "ALL") whereClause.status = status;

    const { page, limit, skip } = parsePaginationParams(req.nextUrl.searchParams, {
      defaultLimit: 80,
      maxLimit: 100,
    });

    // Single-flight coalescing cache (3s TTL) across all KDS screens in this outlet/station
    const cacheKey = `kds_${tenantId}_${allowedOutletIds.join(",")}_${station || "ALL"}_${status || "ALL"}_p${page}_l${limit}`;
    // After a live signal the screen wants what was just saved, also when another server saved it
    const readShared: typeof getOrSetCache = req.nextUrl.searchParams.has("fresh") ? (_key, read) => read() : getOrSetCache;
    const { tickets, total } = await readShared(
      cacheKey,
      () =>
        withRlsTransaction(rlsCtx, async (tx) => {
          const [rows, count] = await Promise.all([
            tx.kitchenTicket.findMany({
              where: whereClause,
              include: ticketInclude,
              orderBy: [{ priority: "desc" }, { createdAt: "desc" }, { id: "desc" }],
              skip,
              take: limit,
            }),
            tx.kitchenTicket.count({ where: whereClause }),
          ]);
          return { tickets: rows, total: count };
        }),
      3
    );

    // ETag conditional check (prevents redundant JSON serialization & payload bandwidth if unchanged)
    const hashPayload = tickets
      .map((t: any) => `${t.id}:${t.status}:${t.updatedAt instanceof Date ? t.updatedAt.getTime() : t.updatedAt || ""}`)
      .join(";");
    const etag = `"${crypto.createHash("md5").update(hashPayload).digest("hex")}"`;

    const clientEtag = req.headers.get("if-none-match");
    if (clientEtag && clientEtag === etag) {
      return new Response(null, {
        status: 304,
        headers: { ETag: etag, "Cache-Control": "private, no-cache" },
      });
    }

    const res = NextResponse.json(tickets, {
      headers: buildPaginationHeaders({ page, limit, total }),
    });
    res.headers.set("ETag", etag);
    res.headers.set("Cache-Control", "private, no-cache");
    return res;
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      permission: "kitchen.update_status",
    });
    const tenantId = membership.tenantId;
    const userName = user?.name || "Kitchen Staff";

    const { ticketId, status, action, priority } = body;
    if (!ticketId) {
      return NextResponse.json({ error: "ticketId is required" }, { status: 400 });
    }
    const isAck = action === "ACKNOWLEDGE" || action === "ACK";
    const isReprint = action === "REPRINT_KOT";
    const isSetPriority = action === "SET_PRIORITY" || typeof priority === "number";
    if (!isAck && !isReprint && !isSetPriority && !status) {
      return NextResponse.json({ error: "Invalid action or status parameter" }, { status: 400 });
    }
    if (isReprint) requirePermission(membership, "kitchen.manage_orders");

    const baseCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const outcome = await withRlsTransaction(
      baseCtx,
      async (tx): Promise<KitchenTicketMutationResult & { message?: string }> => {
        const ownedTicket = await tx.kitchenTicket.findFirst({
          where: { id: String(ticketId), tenantId },
          select: { id: true, outletId: true },
        });
        if (!ownedTicket) throw httpError(404, "Ticket not found");
        await requireOutletAccess(membership, ownedTicket.outletId, tx);
        const outletId = ownedTicket.outletId;
        await applyTransactionRlsContext(tx, { ...baseCtx, outletId });

        if (isAck) {
          return acknowledgeKitchenTicket(tx, { ticketId: ownedTicket.id, tenantId, outletId, userName });
        }

        if (isSetPriority) {
          const nextPriority = Math.max(0, Math.min(1, Math.round(Number(priority) || 0)));
          await tx.kitchenTicket.updateMany({
            where: { id: ownedTicket.id, tenantId, outletId },
            data: { priority: nextPriority },
          });
          const updated = await tx.kitchenTicket.findFirst({
            where: { id: ownedTicket.id, tenantId, outletId },
          });
          await tx.auditLog.create({
            data: {
              tenantId,
              userId: user.id,
              action: nextPriority > 0 ? "KDS_PRIORITY_RUSH_SET" : "KDS_PRIORITY_CLEARED",
              entity: "KitchenTicket",
              entityId: ownedTicket.id,
              metadataJson: JSON.stringify({ outletId, priority: nextPriority, by: userName }),
            },
          });
          return {
            ok: true,
            ticket: updated,
            message: nextPriority > 0 ? "Ticket marked RUSH" : "Rush priority cleared",
          };
        }

        if (isReprint) {
          const ticket = await tx.kitchenTicket.findFirst({
            where: { id: ownedTicket.id, tenantId, outletId },
            include: {
              order: {
                include: {
                  items: { include: { addons: true } },
                  table: { select: { id: true, number: true } },
                },
              },
            },
          });
          if (!ticket) throw httpError(404, "Ticket not found");
          if (ticket.order.tenantId !== tenantId || ticket.order.outletId !== outletId) {
            throw httpError(403, "Kitchen ticket order does not belong to this outlet");
          }

          const bumped = await tx.kitchenTicket.updateMany({
            where: { id: ticket.id, tenantId, outletId, reprintCount: ticket.reprintCount },
            data: { reprintCount: { increment: 1 } },
          });
          if (bumped.count !== 1) throw httpError(409, "Kitchen ticket changed concurrently");
          const updated = await tx.kitchenTicket.findFirst({ where: { id: ticket.id, tenantId, outletId } });
          const reprintCount = updated?.reprintCount ?? ticket.reprintCount + 1;

          const order = ticket.order;
          const kotLines = [
            "========================================",
            "     ** KOT REPRINT / DUPLICATE **      ",
            "========================================",
            `Order: ${order.orderNumber}  Source: ${order.type}`,
            `Type:  ${order.serviceMode}  Station: ${ticket.station}`,
            `Reprint #: ${reprintCount}`,
            `Time:  ${new Date().toLocaleTimeString("en-IN", { timeZone: normalizeTimeZone(membership.tenant.timeZone) })}`,
            ...(order.table?.number ? [`Table: ${order.table.number}`] : []),
            "----------------------------------------",
            ...order.items.map((it) => `${it.name.padEnd(28, " ")} ×${it.quantity}`),
            "----------------------------------------",
            ...(order.notes ? [`NOTE: ${order.notes}`, "----------------------------------------"] : []),
            "========================================",
          ].join("\n");

          await tx.printJob.create({
            data: {
              tenantId,
              outletId,
              orderId: order.id,
              idempotencyKey: `kot_reprint_${ticket.id}_${reprintCount}`,
              jobType: "KOT",
              paperWidth: "80mm",
              contentJson: JSON.stringify({
                ticketId: ticket.id,
                orderNumber: order.orderNumber,
                isReprint: true,
                reprintCount,
                textPlain: kotLines,
              }),
              status: "QUEUED",
            },
          });
          return { ok: true, ticket: updated, message: "KOT reprint queued" };
        }

        const moved = await updateKitchenTicketStatus(tx, {
          ticketId: ownedTicket.id,
          tenantId,
          outletId,
          status: String(status),
          userName,
        });
        if (moved.ok && moved.event?.orderId && status !== "CANCELLED") {
          await deductQrOrderStockOnce(tx, { orderId: moved.event.orderId, tenantId, userId: user.id });
        }
        return moved;
      },
      { maxWait: 15000, timeout: 20000 }
    );

    if (!outcome.ok) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.httpStatus ?? 400 });
    }
    if (outcome.event) broadcastKdsEvent(outcome.event);
    appCache.delPrefix(`kds_${tenantId}`);

    if (isReprint || isSetPriority) {
      return NextResponse.json({ ok: true, ticket: outcome.ticket, message: outcome.message });
    }
    return NextResponse.json(outcome.ticket);
  } catch (err) {
    return authErrorResponse(err);
  }
}
