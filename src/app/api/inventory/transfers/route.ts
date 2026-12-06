import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { recordStockMovement } from "@/lib/inventory/stock-ledger";
import {
  authErrorResponse,
  assertOutletOwnedByTenant,
  getTenantOutletScope,
  requireOutletAccess,
  requireStaffContext,
} from "@/lib/server-auth";

function httpError(status: number, message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

function generateTransferNumber(): string {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, "");
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `TR-${dateStr}-${rand}`;
}

export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "inventory.view",
    });
    const tenantId = membership.tenantId;
    const outletId = req.nextUrl.searchParams.get("outletId");
    const status = req.nextUrl.searchParams.get("status");

    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: outletId && outletId !== "ALL" ? outletId : null,
      accessMode: "tenant_member",
    };

    const transfers = await withRlsTransaction(rlsCtx, async (tx) => {
      const allowedOutlets = await getTenantOutletScope(membership, outletId, tx);

      const where: any = { tenantId };
      if (status && status !== "ALL") where.status = status;
      if (outletId && outletId !== "ALL") {
        where.OR = [{ fromOutletId: outletId }, { toOutletId: outletId }];
      } else {
        where.OR = [{ fromOutletId: { in: allowedOutlets } }, { toOutletId: { in: allowedOutlets } }];
      }

      return await tx.stockTransfer.findMany({
        where,
        include: {
          fromOutlet: { select: { id: true, name: true, city: true } },
          toOutlet: { select: { id: true, name: true, city: true } },
          items: {
            include: {
              inventoryItem: { select: { id: true, name: true, unit: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      });
    });

    return NextResponse.json(transfers);
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { fromOutletId, toOutletId, items, notes } = body;

    if (!fromOutletId || !toOutletId) {
      return NextResponse.json({ error: "Source and destination outlets are required" }, { status: 400 });
    }
    if (fromOutletId === toOutletId) {
      return NextResponse.json({ error: "Cannot transfer stock to the same outlet" }, { status: 400 });
    }
    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: "Transfer must contain at least one item" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      outletId: String(fromOutletId),
      permission: "inventory.manage",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      // Cross-outlet transfer spans both fromOutletId and toOutletId
      outletId: null,
      accessMode: "tenant_member",
    };

    const transferNumber = generateTransferNumber();

    const transfer = await withRlsTransaction(rlsCtx, async (tx) => {
      await assertOutletOwnedByTenant(String(fromOutletId), tenantId, { tx });
      await assertOutletOwnedByTenant(String(toOutletId), tenantId, { tx });

      const itemIds = Array.from(new Set(items.map((it: any) => String(it.inventoryItemId)).filter(Boolean)));
      const ownedItems = await tx.inventoryItem.findMany({
        where: { id: { in: itemIds }, tenantId },
        select: { id: true },
      });
      if (ownedItems.length !== itemIds.length) {
        throw httpError(403, "One or more inventory items do not belong to organization");
      }

      const created = await tx.stockTransfer.create({
        data: {
          tenantId,
          transferNumber,
          fromOutletId: String(fromOutletId),
          toOutletId: String(toOutletId),
          status: "PENDING",
          notes: notes?.trim() || null,
          createdById: userId,
        },
      });

      for (const it of items) {
        const qty = Math.abs(parseFloat(it.quantity || "0"));
        if (!Number.isFinite(qty) || qty <= 0) {
          throw httpError(400, "Transfer item quantity must be positive");
        }
        await tx.stockTransferItem.create({
          data: {
            transferId: created.id,
            inventoryItemId: String(it.inventoryItemId),
            quantity: qty,
            unit: it.unit || "PCS",
          },
        });
      }

      return created;
    });

    return NextResponse.json({ ok: true, transfer });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { transferId, action, reason } = body;

    if (!transferId) {
      return NextResponse.json({ error: "transferId required" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      permission: "inventory.manage",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const updated = await withRlsTransaction(rlsCtx, async (tx) => {
      const transfer = await tx.stockTransfer.findFirst({
        where: { id: String(transferId), tenantId },
        include: {
          items: {
            include: { inventoryItem: true },
          },
        },
      });

      if (!transfer) throw httpError(404, "Transfer not found");

      if (action === "RECEIVE") {
        await requireOutletAccess(membership, transfer.toOutletId, tx);
      } else {
        await requireOutletAccess(membership, transfer.fromOutletId, tx);
      }

      const now = new Date();

      if (action === "DISPATCH") {
        const claimed = await tx.stockTransfer.updateMany({
          where: { id: transfer.id, tenantId, status: "PENDING" },
          data: { status: "DISPATCHED", dispatchedAt: now },
        });
        if (claimed.count === 0) {
          throw httpError(409, `Cannot dispatch transfer in status '${transfer.status}'`);
        }

        for (const it of transfer.items) {
          await recordStockMovement(tx, {
            tenantId,
            outletId: transfer.fromOutletId,
            inventoryItemId: it.inventoryItemId,
            type: "TRANSFER_OUT",
            quantity: -it.quantity,
            unit: it.unit,
            reference: `Transfer #${transfer.transferNumber} DISPATCH to outlet`,
            userId,
          });
        }

        return await tx.stockTransfer.findFirst({ where: { id: transfer.id, tenantId } });
      }

      if (action === "RECEIVE") {
        const claimed = await tx.stockTransfer.updateMany({
          where: { id: transfer.id, tenantId, status: "DISPATCHED" },
          data: { status: "RECEIVED", receivedAt: now, receivedById: userId },
        });
        if (claimed.count === 0) {
          throw httpError(409, `Cannot receive transfer in status '${transfer.status}'`);
        }

        for (const it of transfer.items) {
          await recordStockMovement(tx, {
            tenantId,
            outletId: transfer.toOutletId,
            inventoryItemId: it.inventoryItemId,
            type: "TRANSFER_IN",
            quantity: it.quantity,
            unit: it.unit,
            reference: `Transfer #${transfer.transferNumber} RECEIVED from outlet`,
            userId,
          });
        }

        return await tx.stockTransfer.findFirst({ where: { id: transfer.id, tenantId } });
      }

      if (action === "REJECT" || action === "CANCEL") {
        const targetStatus = action === "REJECT" ? "REJECTED" : "CANCELLED";
        const claimed = await tx.stockTransfer.updateMany({
          where: { id: transfer.id, tenantId, status: "PENDING" },
          data: {
            status: targetStatus,
            notes: transfer.notes
              ? `${transfer.notes}\n[${action}]: ${reason || ""}`
              : `[${action}]: ${reason || ""}`,
          },
        });
        if (claimed.count === 0) {
          throw httpError(409, `Cannot ${action.toLowerCase()} transfer in status '${transfer.status}'`);
        }

        return await tx.stockTransfer.findFirst({ where: { id: transfer.id, tenantId } });
      }

      throw httpError(400, "Invalid transfer action");
    });

    return NextResponse.json({ ok: true, transfer: updated });
  } catch (err: any) {
    if (typeof err?.status === "number") return authErrorResponse(err);
    if (err?.name === "InsufficientStockError" || err?.message?.includes("Insufficient stock")) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error("[StockTransfer PATCH Error]:", err);
    return NextResponse.json({ error: err.message || "Failed to update transfer" }, { status: 500 });
  }
}
