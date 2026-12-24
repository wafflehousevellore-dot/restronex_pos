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
const isPostgreSqlBackend = /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL || "");
import { appCache } from "@/lib/cache";

const SEATABLE_TOKEN_STATUSES = ["WAITING", "CALLED"];
const SEATABLE_TABLE_STATUSES = ["AVAILABLE", "RESERVED"];
const TOKEN_TRANSITIONS: Record<string, string[]> = {
  WAITING: ["CALLED", "COMPLETED", "CANCELLED"],
  CALLED: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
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

async function loadTokenForWrite(
  tx: Prisma.TransactionClient,
  membership: OrganizationMembership,
  baseCtx: RlsContextParams,
  tokenId: string
) {
  const token = await tx.token.findFirst({ where: { id: tokenId, tenantId: membership.tenantId } });
  if (!token) throw httpError(404, "Token not found");
  await requireOutletAccess(membership, token.outletId, tx);
  await applyTransactionRlsContext(tx, { ...baseCtx, outletId: token.outletId });
  return token;
}

export async function GET(req: NextRequest) {
  try {
    const requestedTenantId = req.nextUrl.searchParams.get("tenantId") || undefined;
    const outletId = req.nextUrl.searchParams.get("outletId");
    const tokenId = req.nextUrl.searchParams.get("tokenId");
    const { user, membership } = await requireStaffContext({
      tenantId: requestedTenantId,
      permission: "tables.view",
    });
    const tenantId = membership.tenantId;
    const allowedOutletIds = await getTenantOutletScope(membership, outletId);
    if (allowedOutletIds.length === 0) {
      return tokenId ? NextResponse.json({ error: "Token not found" }, { status: 404 }) : NextResponse.json([]);
    }
    const rlsCtx: RlsContextParams = {
      ...baseRlsContext(user, membership),
      outletId: allowedOutletIds.length === 1 ? allowedOutletIds[0] : null,
    };

    if (tokenId) {
      const token = await withRlsTransaction(rlsCtx, (tx) =>
        tx.token.findFirst({ where: { id: tokenId, tenantId, outletId: { in: allowedOutletIds } } })
      );
      if (!token) return NextResponse.json({ error: "Token not found" }, { status: 404 });
      return NextResponse.json(token);
    }

    const tokens = await withRlsTransaction(rlsCtx, (tx) =>
      tx.token.findMany({
        where: { tenantId, outletId: { in: allowedOutletIds } },
        orderBy: { createdAt: "desc" },
        take: 100,
      })
    );

    return NextResponse.json(tokens);
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body.outletId) return NextResponse.json({ error: "outlet required" }, { status: 400 });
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

    const t = await withRlsTransaction(scopedCtx, async (tx) => {
      await requireOutletAccess(membership, outletId, tx);
      if (isPostgreSqlBackend) {
        // Serialises token numbering per outlet; released automatically at COMMIT/ROLLBACK.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`token:${outletId}`}))`;
      }
      const last = await tx.token.findFirst({
        where: { tenantId, outletId },
        orderBy: { tokenNo: "desc" },
        select: { tokenNo: true },
      });
      const next = (last?.tokenNo ?? 0) + 1;
      const created = await tx.token.create({
        data: { tenantId, outletId, tokenNo: next, queuePos: next, status: "WAITING" },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "TOKEN_ISSUED",
          entity: "Token",
          entityId: created.id,
          metadataJson: JSON.stringify({
            outletId,
            tokenNo: created.tokenNo,
            customerName: body.customerName || `Guest #${created.tokenNo}`,
            partySize: body.partySize || 2,
            phone: body.phone || null,
          }),
        },
      });
      return created;
    });

    return NextResponse.json({ ok: true, token: t });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { tokenId, status, action, tableId, waiterName } = body;
    if (!tokenId) return NextResponse.json({ error: "tokenId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      permission: "tables.manage",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    const baseCtx = baseRlsContext(user, membership);

    if (action === "SEAT_TOKEN") {
      if (!tableId) return NextResponse.json({ error: "tableId required" }, { status: 400 });
      const { updatedToken, tableNumber } = await withRlsTransaction(
        baseCtx,
        async (tx) => {
          const token = await loadTokenForWrite(tx, membership, baseCtx, String(tokenId));
          if (!SEATABLE_TOKEN_STATUSES.includes(token.status)) {
            throw httpError(409, `Token cannot be seated from status ${token.status}`);
          }
          const table = await tx.table.findFirst({ where: { id: String(tableId), tenantId } });
          if (!table) throw httpError(404, "Table not found");
          if (table.outletId !== token.outletId) throw httpError(403, "Table does not belong to token outlet");

          const seated = await tx.token.updateMany({
            where: { id: token.id, tenantId, outletId: token.outletId, status: { in: SEATABLE_TOKEN_STATUSES } },
            data: { status: "COMPLETED" },
          });
          if (seated.count !== 1) throw httpError(409, "Token was already seated or changed");

          const claimed = await tx.table.updateMany({
            where: {
              id: table.id,
              tenantId,
              outletId: token.outletId,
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
              action: "TOKEN_SEATED",
              entity: "Token",
              entityId: token.id,
              metadataJson: JSON.stringify({ tableId: table.id, tableNumber: table.number, tokenNo: token.tokenNo }),
            },
          });
          return {
            updatedToken: await tx.token.findFirst({ where: { id: token.id, tenantId } }),
            tableNumber: table.number,
          };
        },
        { maxWait: 15000, timeout: 20000 }
      );

      appCache.delPrefix(`tables_${tenantId}`);
      return NextResponse.json({ ok: true, token: updatedToken, seatedTable: tableNumber });
    }

    if (action) {
      return NextResponse.json({ error: "Unsupported token action" }, { status: 400 });
    }

    const t = await withRlsTransaction(baseCtx, async (tx) => {
      const token = await loadTokenForWrite(tx, membership, baseCtx, String(tokenId));
      if (!status || status === token.status) {
        if (status && !TOKEN_TRANSITIONS[token.status]?.length) {
          throw httpError(409, `Token is already ${token.status}`);
        }
        return token;
      }
      const nextStatus = String(status);
      if (!(TOKEN_TRANSITIONS[token.status] ?? []).includes(nextStatus)) {
        throw httpError(409, `Invalid token transition ${token.status} -> ${nextStatus}`);
      }
      const updated = await tx.token.updateMany({
        where: { id: token.id, tenantId, outletId: token.outletId, status: token.status },
        data: { status: nextStatus },
      });
      if (updated.count !== 1) throw httpError(409, "Token changed concurrently");

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: nextStatus === "CANCELLED" ? "TOKEN_CANCELLED" : "TOKEN_STATUS_UPDATED",
          entity: "Token",
          entityId: token.id,
          metadataJson: JSON.stringify({ from: token.status, status: nextStatus, tokenNo: token.tokenNo }),
        },
      });
      return tx.token.findFirst({ where: { id: token.id, tenantId } });
    });

    return NextResponse.json({ ok: true, token: t });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const tokenId = req.nextUrl.searchParams.get("tokenId");
    if (!tokenId) return NextResponse.json({ error: "tokenId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "tables.manage",
    });
    const tenantId = membership.tenantId;
    const baseCtx = baseRlsContext(user, membership);

    await withRlsTransaction(baseCtx, async (tx) => {
      const token = await loadTokenForWrite(tx, membership, baseCtx, tokenId);
      const deleted = await tx.token.deleteMany({ where: { id: token.id, tenantId, outletId: token.outletId } });
      if (deleted.count !== 1) throw httpError(409, "Token changed concurrently");
      await tx.auditLog.create({
        data: {
          tenantId,
          userId: user.id,
          action: "TOKEN_DELETED",
          entity: "Token",
          entityId: token.id,
          metadataJson: JSON.stringify({ tokenNo: token.tokenNo, status: token.status }),
        },
      });
    });

    return NextResponse.json({ ok: true, deleted: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
