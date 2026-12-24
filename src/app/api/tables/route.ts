import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import {
  requireStaffContext,
  getTenantOutletScope,
  assertOutletOwnedByTenant,
  requireOutletAccess,
  hasPermission,
  requirePermission,
  authErrorResponse,
  type AuthenticatedUser,
  type OrganizationMembership,
} from "@/lib/server-auth";
import { applyTransactionRlsContext, withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { appCache, getOrSetCache } from "@/lib/cache";
import crypto from "crypto";

// IN_PROGRESS: older kitchen updates saved this instead of PREPARING
const ACTIVE_ORDER_STATUSES = [
  "OPEN",
  "PLACED",
  "ACCEPTED",
  "IN_PROGRESS",
  "PREPARING",
  "READY",
  "SERVED",
  "BILL_REQUESTED",
  "BILLED",
];
// A paid bill keeps the status BILLED, so it is no longer the table's open order
const OPEN_ORDER = {
  status: { in: ACTIVE_ORDER_STATUSES },
  NOT: { status: "BILLED", isPaid: true },
} satisfies Prisma.OrderWhereInput;
const OCCUPIED_TABLE_STATUSES = ["OCCUPIED", "BILLING", "BILLED"];
const ALLOWED_TABLE_STATUSES = ["AVAILABLE", "OCCUPIED", "RESERVED", "BILLING", "BILLED", "CLEANING"];

function httpError(status: number, message: string): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

function generateQrToken(): string {
  return `tbl_${crypto.randomBytes(16).toString("hex")}`;
}

function baseRlsContext(user: AuthenticatedUser, membership: OrganizationMembership): RlsContextParams {
  return {
    userId: user.id,
    clerkUserId: user.clerkUserId ?? null,
    tenantId: membership.tenantId,
    accessMode: "tenant_member",
  };
}

async function loadTableForWrite(
  tx: Prisma.TransactionClient,
  membership: OrganizationMembership,
  baseCtx: RlsContextParams,
  tableId: string
) {
  const table = await tx.table.findFirst({ where: { id: tableId, tenantId: membership.tenantId } });
  if (!table) throw httpError(404, "Table not found");
  await requireOutletAccess(membership, table.outletId, tx);
  await applyTransactionRlsContext(tx, { ...baseCtx, outletId: table.outletId });
  return table;
}

async function findSameOutletTable(
  tx: Prisma.TransactionClient,
  tenantId: string,
  outletId: string,
  targetTableId: string
) {
  const target = await tx.table.findFirst({ where: { id: String(targetTableId), tenantId } });
  if (!target) throw httpError(404, "Target table not found");
  if (target.outletId !== outletId) {
    throw httpError(403, "Target table does not belong to the same outlet");
  }
  return target;
}

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const requestedOutletId = req.nextUrl.searchParams.get("outletId");
    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "tables.view",
    });
    const tenantId = membership.tenantId;
    const allowedOutletIds = await getTenantOutletScope(membership, requestedOutletId);
    if (allowedOutletIds.length === 0) {
      return NextResponse.json([]);
    }
    const canManageQr = hasPermission(membership, "tables.manage");
    const cacheKey = `tables_${tenantId}_${allowedOutletIds.join(",")}_${canManageQr ? "m" : "v"}`;
    const rlsCtx: RlsContextParams = {
      ...baseRlsContext(user, membership),
      outletId: allowedOutletIds.length === 1 ? allowedOutletIds[0] : null,
    };

    // After a live signal the screen wants what was just saved, also when another server saved it
    const readShared: typeof getOrSetCache = req.nextUrl.searchParams.has("fresh") ? (_key, read) => read() : getOrSetCache;
    const enriched = await readShared(
      cacheKey,
      () =>
        withRlsTransaction(rlsCtx, async (tx) => {
          const tables = await tx.table.findMany({
            where: { tenantId, outletId: { in: allowedOutletIds } },
            include: {
              outlet: { select: { id: true, name: true, slug: true } },
              tenant: { select: { id: true, name: true } },
              orders: {
                where: OPEN_ORDER,
                include: {
                  items: { include: { addons: true } },
                  payments: {
                    select: {
                      id: true,
                      method: true,
                      amountPaise: true,
                      status: true,
                      refundedPaise: true,
                      createdAt: true,
                    },
                  },
                },
                orderBy: { createdAt: "desc" },
                take: 1,
              },
            },
            orderBy: { number: "asc" },
          });

          const result = [];
          for (const t of tables) {
            let token = t.qrToken;
            if (!token && canManageQr) {
              const candidate = generateQrToken();
              const assigned = await tx.table.updateMany({
                where: { id: t.id, tenantId, outletId: t.outletId, qrToken: null },
                data: { qrToken: candidate },
              });
              if (assigned.count === 1) token = candidate;
            }

            const activeOrder = t.orders && t.orders.length > 0 ? t.orders[0] : null;
            const liveTotalPaise = activeOrder ? activeOrder.totalPaise : t.orderTotalPaise;

            result.push({
              ...t,
              qrToken: token ?? null,
              activeOrder,
              orderTotalPaise: liveTotalPaise,
            });
          }
          return result;
        }),
      8
    );

    const res = NextResponse.json(enriched);
    // No browser caching: with stale-while-revalidate the browser served the pre-change list after a
    // create/edit/delete/transfer, so staff saw deleted tables or old statuses for up to 15 s.
    // The short server-side cache above (invalidated on every write) still absorbs polling load.
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      permission: "tables.manage",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    const baseCtx = baseRlsContext(user, membership);

    const number = String(body.number || `T${Date.now().toString().slice(-2)}`).trim();
    const area = String(body.area || "Main Hall").trim();
    const capacity = parseInt(body.capacity || "4", 10) || 4;

    const table = await withRlsTransaction(baseCtx, async (tx) => {
      let outletId = body.outletId ? String(body.outletId) : "";
      if (!outletId) {
        const allowedOutlets = await getTenantOutletScope(membership, null, tx);
        if (allowedOutlets.length === 0) throw httpError(400, "Create an outlet first");
        outletId = allowedOutlets[0];
      }
      await assertOutletOwnedByTenant(outletId, tenantId, { tx, userId, clerkUserId: user.clerkUserId });
      await requireOutletAccess(membership, outletId, tx);
      await applyTransactionRlsContext(tx, { ...baseCtx, outletId });

      const existing = await tx.table.findFirst({ where: { tenantId, outletId, number } });
      if (existing) throw httpError(400, `Table ${number} already exists in this outlet`);

      const created = await tx.table.create({
        data: {
          tenantId,
          outletId,
          number,
          area,
          capacity,
          status: "AVAILABLE",
          qrToken: generateQrToken(),
          qrOrderingEnabled: body.qrOrderingEnabled !== false,
          waiterName: body.waiterName || null,
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "TABLE_CREATED",
          entity: "Table",
          entityId: created.id,
          metadataJson: JSON.stringify({ number, area, capacity, outletId }),
        },
      });
      return created;
    });

    appCache.delPrefix(`tables_${tenantId}`);
    return NextResponse.json({ ok: true, table });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { tableId, status, waiterName, area, capacity, number, qrOrderingEnabled, action, targetTableId, orderId } = body;
    if (!tableId) return NextResponse.json({ error: "tableId required" }, { status: 400 });

    const isTransfer = action === "MOVE_ORDER" || action === "MERGE_TABLES";
    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      permission: isTransfer ? "tables.transfer" : "tables.manage",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    const baseCtx = baseRlsContext(user, membership);
    const txOpts = { maxWait: 15000, timeout: 20000 };

    // Move the active order(s) from one table to another free table in the same outlet
    if (action === "MOVE_ORDER") {
      if (!targetTableId) return NextResponse.json({ error: "targetTableId required" }, { status: 400 });
      const result = await withRlsTransaction(
        baseCtx,
        async (tx) => {
          const table = await loadTableForWrite(tx, membership, baseCtx, String(tableId));
          if (String(targetTableId) === table.id) throw httpError(400, "Source and target tables must differ");
          const targetTable = await findSameOutletTable(tx, tenantId, table.outletId, targetTableId);

          if (table.currentOrderId) {
            const currentOrder = await tx.order.findFirst({
              where: { id: table.currentOrderId, tenantId, outletId: table.outletId },
              select: { id: true },
            });
            if (!currentOrder) throw httpError(403, "Current order does not belong to this outlet");
          }
          if (OCCUPIED_TABLE_STATUSES.includes(targetTable.status) || targetTable.currentOrderId) {
            throw httpError(409, "Target table is already occupied");
          }

          const targetClaim = await tx.table.updateMany({
            where: {
              id: targetTable.id,
              tenantId,
              outletId: table.outletId,
              status: targetTable.status,
              currentOrderId: null,
            },
            data: {
              status: "OCCUPIED",
              currentOrderId: table.currentOrderId,
              orderTotalPaise: table.orderTotalPaise,
              waiterName: table.waiterName || targetTable.waiterName,
            },
          });
          if (targetClaim.count !== 1) throw httpError(409, "Target table changed concurrently");

          const sourceRelease = await tx.table.updateMany({
            where: {
              id: table.id,
              tenantId,
              outletId: table.outletId,
              status: table.status,
              currentOrderId: table.currentOrderId,
            },
            data: { status: "AVAILABLE", currentOrderId: null, orderTotalPaise: 0 },
          });
          if (sourceRelease.count !== 1) throw httpError(409, "Source table changed concurrently");

          await tx.order.updateMany({
            where: {
              tableId: table.id,
              tenantId,
              outletId: table.outletId,
              ...OPEN_ORDER,
            },
            data: { tableId: targetTable.id },
          });

          await tx.auditLog.create({
            data: {
              tenantId,
              userId,
              action: "TABLE_ORDER_MOVED",
              entity: "Table",
              entityId: table.id,
              metadataJson: JSON.stringify({ from: table.number, to: targetTable.number }),
            },
          });
          return { from: table.number, to: targetTable.number };
        },
        txOpts
      );

      appCache.delPrefix(`tables_${tenantId}`);
      return NextResponse.json({ ok: true, moved: true, ...result });
    }

    // Merge source table orders into a target table in the same outlet
    if (action === "MERGE_TABLES") {
      if (!targetTableId) return NextResponse.json({ error: "targetTableId required" }, { status: 400 });
      const result = await withRlsTransaction(
        baseCtx,
        async (tx) => {
          const table = await loadTableForWrite(tx, membership, baseCtx, String(tableId));
          if (String(targetTableId) === table.id) throw httpError(400, "Source and target tables must differ");
          const targetTable = await findSameOutletTable(tx, tenantId, table.outletId, targetTableId);

          const combinedTotalPaise = (targetTable.orderTotalPaise || 0) + (table.orderTotalPaise || 0);

          const targetUpdate = await tx.table.updateMany({
            where: { id: targetTable.id, tenantId, outletId: table.outletId, status: targetTable.status },
            data: {
              status: "OCCUPIED",
              orderTotalPaise: combinedTotalPaise,
              currentOrderId: targetTable.currentOrderId ?? table.currentOrderId,
            },
          });
          if (targetUpdate.count !== 1) throw httpError(409, "Target table changed concurrently");

          const sourceRelease = await tx.table.updateMany({
            where: {
              id: table.id,
              tenantId,
              outletId: table.outletId,
              status: table.status,
              currentOrderId: table.currentOrderId,
            },
            data: { status: "AVAILABLE", currentOrderId: null, orderTotalPaise: 0 },
          });
          if (sourceRelease.count !== 1) throw httpError(409, "Source table changed concurrently");

          await tx.order.updateMany({
            where: {
              tableId: table.id,
              tenantId,
              outletId: table.outletId,
              ...OPEN_ORDER,
            },
            data: { tableId: targetTable.id },
          });

          await tx.auditLog.create({
            data: {
              tenantId,
              userId,
              action: "TABLES_MERGED",
              entity: "Table",
              entityId: targetTable.id,
              metadataJson: JSON.stringify({ source: table.number, target: targetTable.number }),
            },
          });
          return { source: table.number, target: targetTable.number };
        },
        txOpts
      );

      appCache.delPrefix(`tables_${tenantId}`);
      return NextResponse.json({ ok: true, merged: true, ...result });
    }

    // Assign an existing active order of the same outlet to a free table
    if (action === "ASSIGN_ORDER") {
      if (!orderId) return NextResponse.json({ error: "orderId required" }, { status: 400 });
      const updated = await withRlsTransaction(
        baseCtx,
        async (tx) => {
          const table = await loadTableForWrite(tx, membership, baseCtx, String(tableId));
          const order = await tx.order.findFirst({
            where: { id: String(orderId), tenantId },
            select: { id: true, outletId: true, status: true, totalPaise: true, tableId: true },
          });
          if (!order) throw httpError(404, "Order not found");
          if (order.outletId !== table.outletId) throw httpError(403, "Order does not belong to the table outlet");
          if (!ACTIVE_ORDER_STATUSES.includes(order.status)) throw httpError(400, "Only active orders can be assigned");
          if (order.tableId && order.tableId !== table.id) {
            throw httpError(409, "Order is already assigned to another table; use MOVE_ORDER");
          }

          const claim = await tx.table.updateMany({
            where: {
              id: table.id,
              tenantId,
              outletId: table.outletId,
              status: { notIn: OCCUPIED_TABLE_STATUSES },
              currentOrderId: null,
            },
            data: { status: "OCCUPIED", currentOrderId: order.id, orderTotalPaise: order.totalPaise },
          });
          if (claim.count !== 1) throw httpError(409, "Table is already occupied");

          await tx.order.updateMany({
            where: { id: order.id, tenantId, outletId: table.outletId },
            data: { tableId: table.id },
          });

          await tx.auditLog.create({
            data: {
              tenantId,
              userId,
              action: "TABLE_ORDER_ASSIGNED",
              entity: "Table",
              entityId: table.id,
              metadataJson: JSON.stringify({ number: table.number, orderId: order.id }),
            },
          });
          return tx.table.findFirst({ where: { id: table.id, tenantId } });
        },
        txOpts
      );

      appCache.delPrefix(`tables_${tenantId}`);
      return NextResponse.json({ ok: true, table: updated });
    }

    // Close / clean table (removes the order assignment)
    if (action === "CLOSE_TABLE") {
      const updated = await withRlsTransaction(baseCtx, async (tx) => {
        const table = await loadTableForWrite(tx, membership, baseCtx, String(tableId));
        await tx.table.updateMany({
          where: { id: table.id, tenantId, outletId: table.outletId },
          data: { status: "AVAILABLE", currentOrderId: null, orderTotalPaise: 0, waiterName: null },
        });
        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "TABLE_CLOSED",
            entity: "Table",
            entityId: table.id,
            metadataJson: JSON.stringify({ number: table.number }),
          },
        });
        return tx.table.findFirst({ where: { id: table.id, tenantId } });
      });

      appCache.delPrefix(`tables_${tenantId}`);
      return NextResponse.json({ ok: true, table: updated });
    }

    // Rotate the table QR token; invalidates previously printed QR codes and open QR sessions
    if (action === "ROTATE_QR") {
      const { updated, previousToken } = await withRlsTransaction(baseCtx, async (tx) => {
        const table = await loadTableForWrite(tx, membership, baseCtx, String(tableId));
        const nextToken = generateQrToken();
        const rotated = await tx.table.updateMany({
          where: { id: table.id, tenantId, outletId: table.outletId, qrToken: table.qrToken },
          data: { qrToken: nextToken },
        });
        if (rotated.count !== 1) throw httpError(409, "Table QR token changed concurrently");

        await tx.qrOrderingSession.updateMany({
          where: { tableId: table.id, tenantId, outletId: table.outletId, status: "ACTIVE" },
          data: { status: "CLOSED" },
        });

        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "TABLE_QR_ROTATED",
            entity: "Table",
            entityId: table.id,
            metadataJson: JSON.stringify({ number: table.number }),
          },
        });
        return {
          updated: await tx.table.findFirst({ where: { id: table.id, tenantId } }),
          previousToken: table.qrToken,
        };
      });

      if (previousToken) appCache.del(`qr_table_${previousToken}`);
      appCache.delPrefix(`tables_${tenantId}`);
      return NextResponse.json({ ok: true, table: updated });
    }

    if (action) {
      return NextResponse.json({ error: "Unsupported table action" }, { status: 400 });
    }

    // General update / edit
    if (status && !ALLOWED_TABLE_STATUSES.includes(String(status))) {
      return NextResponse.json({ error: "Invalid table status" }, { status: 400 });
    }
    const data: Prisma.TableUpdateManyMutationInput = {};
    if (status) data.status = String(status);
    if (waiterName !== undefined) data.waiterName = waiterName;
    if (area) data.area = String(area).trim();
    if (number) data.number = String(number).trim();
    if (capacity) data.capacity = parseInt(String(capacity), 10);
    if (qrOrderingEnabled !== undefined) data.qrOrderingEnabled = Boolean(qrOrderingEnabled);

    const updated = await withRlsTransaction(baseCtx, async (tx) => {
      const table = await loadTableForWrite(tx, membership, baseCtx, String(tableId));
      if (data.number && data.number !== table.number) {
        const clash = await tx.table.findFirst({
          where: { tenantId, outletId: table.outletId, number: String(data.number), NOT: { id: table.id } },
          select: { id: true },
        });
        if (clash) throw httpError(400, `Table ${data.number} already exists in this outlet`);
      }
      await tx.table.updateMany({
        where: { id: table.id, tenantId, outletId: table.outletId },
        data,
      });
      return tx.table.findFirst({ where: { id: table.id, tenantId } });
    });

    if (updated?.qrToken) appCache.del(`qr_table_${updated.qrToken}`); // reflect edits (e.g. QR disabled) on the guest menu
    appCache.delPrefix(`tables_${tenantId}`);
    return NextResponse.json({ ok: true, table: updated });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const tableId = req.nextUrl.searchParams.get("tableId");
    if (!tableId) return NextResponse.json({ error: "tableId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      roles: ["OWNER"],
    });
    requirePermission(membership, "tables.manage");
    const tenantId = membership.tenantId;
    const baseCtx = baseRlsContext(user, membership);

    const deletedToken = await withRlsTransaction(baseCtx, async (tx) => {
      const table = await loadTableForWrite(tx, membership, baseCtx, tableId);
      if (OCCUPIED_TABLE_STATUSES.includes(table.status) || table.currentOrderId) {
        throw httpError(400, "Cannot delete an occupied or billed table");
      }
      const deleted = await tx.table.deleteMany({
        where: {
          id: table.id,
          tenantId,
          outletId: table.outletId,
          status: { notIn: OCCUPIED_TABLE_STATUSES },
          currentOrderId: null,
        },
      });
      if (deleted.count !== 1) throw httpError(409, "Table changed concurrently");

      await tx.auditLog.create({
        data: {
          tenantId,
          userId: user.id,
          action: "TABLE_DELETED",
          entity: "Table",
          entityId: table.id,
          metadataJson: JSON.stringify({ number: table.number }),
        },
      });
      return table.qrToken;
    });

    if (deletedToken) appCache.del(`qr_table_${deletedToken}`); // guest menu stops showing it on this instance
    appCache.delPrefix(`tables_${tenantId}`);
    return NextResponse.json({ ok: true, deleted: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
