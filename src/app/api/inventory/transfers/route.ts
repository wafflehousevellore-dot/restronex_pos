import { getTimeZoneDateString } from "@/lib/timezone";
import crypto from "node:crypto";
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

function generateTransferNumber(timeZone?: string | null): string {
  const now = new Date();
  const dateStr = getTimeZoneDateString(now, timeZone).replace(/-/g, "");
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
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
      requireSubscription: true,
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

    const transferNumber = generateTransferNumber(membership.tenant.timeZone);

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
    const { transferId, action, reason, receivedItems } = body;

    if (!transferId) {
      return NextResponse.json({ error: "transferId required" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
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
            idempotencyKey: `tr_disp_${transfer.id}_${it.id}`,
          } as any);
        }

        return await tx.stockTransfer.findFirst({ where: { id: transfer.id, tenantId } });
      }

      if (action === "RECEIVE") {
        const claimed = await tx.stockTransfer.updateMany({
          where: { id: transfer.id, tenantId, status: { in: ["DISPATCHED", "PARTIALLY_RECEIVED"] } },
          data: { status: "RECEIVED", receivedAt: now, receivedById: userId },
        });
        if (claimed.count === 0) {
          throw httpError(409, `Cannot receive transfer in status '${transfer.status}'`);
        }

        const receiveMap = new Map<string, number>();
        if (Array.isArray(receivedItems) && receivedItems.length > 0) {
          for (const ri of receivedItems) {
            const key = String(ri?.id || ri?.inventoryItemId || "");
            const qty = Number(ri?.receivedQty ?? ri?.quantity ?? 0);
            if (!key || !Number.isFinite(qty) || qty < 0) {
              throw httpError(400, "Invalid receivedQty in receivedItems");
            }
            receiveMap.set(key, qty);
          }
        }

        let allFullyReceived = true;
        for (const it of transfer.items) {
          const alreadyReceived = Number(it.receivedQty || 0);
          const remaining = Math.max(0, Number((it.quantity - alreadyReceived).toFixed(4)));
          const requestedQty = receiveMap.has(it.id)
            ? receiveMap.get(it.id)!
            : receiveMap.has(it.inventoryItemId)
            ? receiveMap.get(it.inventoryItemId)!
            : remaining;

          if (requestedQty > remaining + 1e-6) {
            throw httpError(
              400,
              `Cannot receive ${requestedQty} for item ${it.inventoryItem.name}; only ${remaining} remaining`
            );
          }

          const newReceivedTotal = Number((alreadyReceived + requestedQty).toFixed(4));
          if (newReceivedTotal + 1e-6 < it.quantity) {
            allFullyReceived = false;
          }

          if (requestedQty <= 0) continue;

          await tx.stockTransferItem.update({
            where: { id: it.id },
            data: { receivedQty: newReceivedTotal },
          });

          // Find or create destination outlet InventoryItem so stock credits toOutletId.
          // Lock ordering: StockTransfer row -> destination item key advisory lock (1959059) -> InventoryItem FOR UPDATE.
          const src = it.inventoryItem;
          const destMatchKey = src.sku
            ? `sku:${src.sku.trim().toUpperCase()}`
            : src.barcode
            ? `bar:${src.barcode.trim().toUpperCase()}`
            : `name:${src.name.trim().toLowerCase()}:${src.unit.trim().toUpperCase()}`;
          if (
            src.outletId !== transfer.toOutletId &&
            /^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || "") &&
            typeof (tx as any).$executeRaw === "function"
          ) {
            await (tx as any).$executeRaw`SELECT pg_catalog.pg_advisory_xact_lock(1959059, pg_catalog.hashtext(${`inv_dest:${tenantId}:${transfer.toOutletId}:${destMatchKey}`}))`;
          }

          let destItem =
            src.outletId === transfer.toOutletId
              ? src
              : await tx.inventoryItem.findFirst({
                  where: {
                    tenantId,
                    outletId: transfer.toOutletId,
                    ...(src.sku
                      ? { sku: src.sku }
                      : src.barcode
                      ? { barcode: src.barcode }
                      : { name: src.name, unit: src.unit }),
                  },
                });

          if (!destItem) {
            destItem = await tx.inventoryItem.create({
              data: {
                tenantId,
                outletId: transfer.toOutletId,
                name: src.name,
                unit: src.unit,
                baseUnit: src.baseUnit,
                purchaseUnit: src.purchaseUnit,
                sellingUnit: src.sellingUnit,
                conversionRatio: src.conversionRatio,
                sku: src.sku,
                barcode: src.barcode,
                category: src.category,
                description: src.description,
                openingStock: 0,
                currentStock: 0,
                lowStockThreshold: src.lowStockThreshold,
                reorderLevel: src.reorderLevel,
                costPerUnitPaise: src.costPerUnitPaise,
                purchasePricePaise: src.purchasePricePaise,
                averageCostPaise: src.averageCostPaise,
                sellingPricePaise: src.sellingPricePaise,
                taxRateBps: src.taxRateBps,
                supplierId: src.supplierId,
                isActive: true,
              },
            });
          }

          await recordStockMovement(tx, {
            tenantId,
            outletId: transfer.toOutletId,
            inventoryItemId: destItem.id,
            type: "TRANSFER_IN",
            quantity: requestedQty,
            unit: it.unit,
            reference: `Transfer #${transfer.transferNumber} RECEIVED at outlet`,
            userId,
            costPaise: src.costPerUnitPaise,
            idempotencyKey: `tr_recv_${transfer.id}_${it.id}_${newReceivedTotal}`,
          } as any);
        }

        if (!allFullyReceived) {
          await tx.stockTransfer.updateMany({
            where: { id: transfer.id, tenantId },
            data: { status: "PARTIALLY_RECEIVED", receivedAt: null },
          });
        }

        return await tx.stockTransfer.findFirst({
          where: { id: transfer.id, tenantId },
          include: {
            fromOutlet: { select: { id: true, name: true } },
            toOutlet: { select: { id: true, name: true } },
            items: { include: { inventoryItem: { select: { id: true, name: true, unit: true, sku: true } } } },
          },
        });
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
