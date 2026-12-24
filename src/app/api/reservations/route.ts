import { getTimeZoneDateString, getTimeZoneDayBoundsUtc, parseFilterStart } from "@/lib/timezone";
import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import {
  requireStaffContext,
  getTenantOutletScope,
  requireOutletAccess,
  authErrorResponse,
  type AuthenticatedUser,
  type OrganizationMembership,
} from "@/lib/server-auth";
import { applyTransactionRlsContext, withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { appCache } from "@/lib/cache";
import { buildPaginationHeaders, parsePaginationParams } from "@/lib/pagination";

const SEATABLE_TABLE_STATUSES = ["AVAILABLE", "RESERVED"];
const RESERVATION_TRANSITIONS: Record<string, string[]> = {
  BOOKED: ["CANCELLED", "NO_SHOW"],
  SEATED: ["COMPLETED"],
  CANCELLED: [],
  NO_SHOW: [],
  COMPLETED: [],
};

function httpError(status: number, message: string): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

function baseRlsContext(user: AuthenticatedUser, membership: OrganizationMembership): RlsContextParams {
  return {
    userId: user.id,
    clerkUserId: user.clerkUserId ?? null,
    tenantId: membership.tenantId,
    accessMode: "tenant_member",
  };
}

async function loadReservationForWrite(
  tx: Prisma.TransactionClient,
  membership: OrganizationMembership,
  baseCtx: RlsContextParams,
  reservationId: string
) {
  const reservation = await tx.reservation.findFirst({
    where: { id: reservationId, tenantId: membership.tenantId },
  });
  if (!reservation) throw httpError(404, "Reservation not found");
  await requireOutletAccess(membership, reservation.outletId, tx);
  await applyTransactionRlsContext(tx, { ...baseCtx, outletId: reservation.outletId });
  return reservation;
}

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const outletId = req.nextUrl.searchParams.get("outletId");
    const reservationId = req.nextUrl.searchParams.get("reservationId");
    const dateParam = req.nextUrl.searchParams.get("date");
    const statusParam = req.nextUrl.searchParams.get("status");

    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "tables.view",
    });
    const tenantId = membership.tenantId;
    const allowedOutletIds = await getTenantOutletScope(membership, outletId);
    if (allowedOutletIds.length === 0) {
      return reservationId
        ? NextResponse.json({ error: "Reservation not found" }, { status: 404 })
        : NextResponse.json([]);
    }

    const rlsCtx: RlsContextParams = {
      ...baseRlsContext(user, membership),
      outletId: allowedOutletIds.length === 1 ? allowedOutletIds[0] : null,
    };

    if (reservationId) {
      const reservation = await withRlsTransaction(rlsCtx, (tx) =>
        tx.reservation.findFirst({
          where: { id: reservationId, tenantId, outletId: { in: allowedOutletIds } },
          include: { outlet: { select: { id: true, name: true, city: true } } },
        })
      );
      if (!reservation) return NextResponse.json({ error: "Reservation not found" }, { status: 404 });
      return NextResponse.json(reservation);
    }

    const where: Prisma.ReservationWhereInput = { tenantId, outletId: { in: allowedOutletIds } };
    if (statusParam && statusParam !== "ALL") where.status = statusParam;

    if (dateParam) {
      const timeZone = membership.tenant.timeZone;
      const day = getTimeZoneDateString(parseFilterStart(dateParam, timeZone), timeZone);
      const bounds = getTimeZoneDayBoundsUtc(day, timeZone);
      where.date = { gte: bounds.startOfDay, lte: bounds.endOfDay };
    }

    const { page, limit, skip } = parsePaginationParams(req.nextUrl.searchParams, {
      defaultLimit: 50,
      maxLimit: 100,
    });
    const { list, total } = await withRlsTransaction(rlsCtx, async (tx) => {
      const [rows, count] = await Promise.all([
        tx.reservation.findMany({
          where,
          include: { outlet: { select: { id: true, name: true, city: true } } },
          orderBy: [{ date: "asc" }, { id: "asc" }],
          skip,
          take: limit,
        }),
        tx.reservation.count({ where }),
      ]);
      return { list: rows, total: count };
    });

    return NextResponse.json(list, { headers: buildPaginationHeaders({ page, limit, total }) });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body.outletId) return NextResponse.json({ error: "Outlet required" }, { status: 400 });
    const outletId = String(body.outletId);

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      outletId,
      permission: "tables.manage",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    const scopedCtx: RlsContextParams = { ...baseRlsContext(user, membership), outletId };

    const partySize = parseInt(String(body.partySize || "2"), 10) || 2;
    const bookingDate = body.date ? new Date(body.date) : new Date();
    if (Number.isNaN(bookingDate.getTime())) {
      return NextResponse.json({ error: "Invalid reservation date" }, { status: 400 });
    }

    const reservation = await withRlsTransaction(scopedCtx, async (tx) => {
      await requireOutletAccess(membership, outletId, tx);

      let name = String(body.name || "Guest").trim();
      let phone = String(body.phone || "").trim();
      if (body.customerId) {
        const customer = await tx.customer.findFirst({
          where: { id: String(body.customerId), tenantId },
          select: { id: true, name: true, phone: true },
        });
        if (!customer) throw httpError(403, "Customer does not belong to this organization");
        name = body.name ? name : customer.name;
        phone = body.phone ? phone : customer.phone;
      }

      const created = await tx.reservation.create({
        data: { tenantId, outletId, name, phone, partySize, date: bookingDate, status: "BOOKED" },
        include: { outlet: { select: { id: true, name: true } } },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "RESERVATION_CREATED",
          entity: "Reservation",
          entityId: created.id,
          metadataJson: JSON.stringify({
            outletId,
            partySize,
            name,
            customerId: body.customerId || null,
            notes: body.notes || null,
            areaPreference: body.areaPreference || null,
          }),
        },
      });
      return created;
    });

    return NextResponse.json({ ok: true, reservation });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { reservationId, status, action, tableId, waiterName } = body;
    if (!reservationId) return NextResponse.json({ error: "reservationId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      permission: "tables.manage",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    const baseCtx = baseRlsContext(user, membership);

    if (action === "SEAT_RESERVATION") {
      if (!tableId) return NextResponse.json({ error: "tableId required" }, { status: 400 });
      const { updatedRes, tableNumber } = await withRlsTransaction(
        baseCtx,
        async (tx) => {
          const existing = await loadReservationForWrite(tx, membership, baseCtx, String(reservationId));
          if (existing.status !== "BOOKED") {
            throw httpError(409, `Reservation cannot be seated from status ${existing.status}`);
          }

          const table = await tx.table.findFirst({ where: { id: String(tableId), tenantId } });
          if (!table) throw httpError(404, "Table not found");
          if (table.outletId !== existing.outletId) {
            throw httpError(403, "Table does not belong to reservation outlet");
          }

          const seated = await tx.reservation.updateMany({
            where: { id: existing.id, tenantId, outletId: existing.outletId, status: "BOOKED" },
            data: { status: "SEATED" },
          });
          if (seated.count !== 1) throw httpError(409, "Reservation was already seated or changed");

          const claimed = await tx.table.updateMany({
            where: {
              id: table.id,
              tenantId,
              outletId: existing.outletId,
              status: { in: SEATABLE_TABLE_STATUSES },
              currentOrderId: null,
            },
            data: { status: "OCCUPIED", waiterName: waiterName || table.waiterName },
          });
          if (claimed.count !== 1) throw httpError(409, "Table is not available for seating");

          await tx.auditLog.create({
            data: {
              tenantId,
              userId,
              action: "RESERVATION_SEATED",
              entity: "Reservation",
              entityId: existing.id,
              metadataJson: JSON.stringify({ tableId: table.id, tableNumber: table.number, guestName: existing.name }),
            },
          });

          return {
            updatedRes: await tx.reservation.findFirst({ where: { id: existing.id, tenantId } }),
            tableNumber: table.number,
          };
        },
        { maxWait: 15000, timeout: 20000 }
      );

      appCache.delPrefix(`tables_${tenantId}`);
      return NextResponse.json({ ok: true, reservation: updatedRes, seatedTable: tableNumber });
    }

    if (action) {
      return NextResponse.json({ error: "Unsupported reservation action" }, { status: 400 });
    }

    const updated = await withRlsTransaction(baseCtx, async (tx) => {
      const existing = await loadReservationForWrite(tx, membership, baseCtx, String(reservationId));
      const data: Prisma.ReservationUpdateManyMutationInput = {};

      if (status && status !== existing.status) {
        const nextStatus = String(status);
        if (nextStatus === "SEATED") throw httpError(400, "Use SEAT_RESERVATION to seat a reservation");
        if (!(RESERVATION_TRANSITIONS[existing.status] ?? []).includes(nextStatus)) {
          throw httpError(409, `Invalid reservation transition ${existing.status} -> ${nextStatus}`);
        }
        data.status = nextStatus;
      }

      const editsDetails =
        body.name !== undefined || body.phone !== undefined || body.partySize !== undefined || body.date !== undefined;
      if (editsDetails) {
        if (existing.status !== "BOOKED") throw httpError(409, "Only booked reservations can be edited");
        if (body.name !== undefined) data.name = String(body.name).trim();
        if (body.phone !== undefined) data.phone = String(body.phone).trim();
        if (body.partySize !== undefined) data.partySize = parseInt(String(body.partySize), 10) || existing.partySize;
        if (body.date !== undefined) {
          const d = new Date(body.date);
          if (Number.isNaN(d.getTime())) throw httpError(400, "Invalid reservation date");
          data.date = d;
        }
      }

      if (Object.keys(data).length === 0) return existing;

      const result = await tx.reservation.updateMany({
        where: { id: existing.id, tenantId, outletId: existing.outletId, status: existing.status },
        data,
      });
      if (result.count !== 1) throw httpError(409, "Reservation changed concurrently");

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: data.status ? "RESERVATION_STATUS_UPDATED" : "RESERVATION_UPDATED",
          entity: "Reservation",
          entityId: existing.id,
          metadataJson: JSON.stringify({ from: existing.status, status: data.status ?? existing.status }),
        },
      });
      return tx.reservation.findFirst({ where: { id: existing.id, tenantId } });
    });

    return NextResponse.json({ ok: true, reservation: updated });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const reservationId = req.nextUrl.searchParams.get("reservationId");
    if (!reservationId) return NextResponse.json({ error: "reservationId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "tables.manage",
    });
    const tenantId = membership.tenantId;
    const baseCtx = baseRlsContext(user, membership);

    await withRlsTransaction(baseCtx, async (tx) => {
      const reservation = await loadReservationForWrite(tx, membership, baseCtx, reservationId);
      const deleted = await tx.reservation.deleteMany({
        where: { id: reservation.id, tenantId, outletId: reservation.outletId },
      });
      if (deleted.count !== 1) throw httpError(409, "Reservation changed concurrently");
      await tx.auditLog.create({
        data: {
          tenantId,
          userId: user.id,
          action: "RESERVATION_DELETED",
          entity: "Reservation",
          entityId: reservation.id,
          metadataJson: JSON.stringify({ status: reservation.status }),
        },
      });
    });

    return NextResponse.json({ ok: true, deleted: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
