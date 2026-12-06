import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { appCache } from "@/lib/cache";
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

export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "inventory.view",
    });
    const tenantId = membership.tenantId;
    const supplierId = req.nextUrl.searchParams.get("supplierId");
    const status = req.nextUrl.searchParams.get("status");
    const outletId = req.nextUrl.searchParams.get("outletId");

    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: outletId && outletId !== "ALL" ? outletId : null,
      accessMode: "tenant_member",
    };

    const { orders, auditLogs } = await withRlsTransaction(rlsCtx, async (tx) => {
      const allowedOutlets = await getTenantOutletScope(membership, outletId, tx);

      const where: any = { tenantId };
      if (supplierId && supplierId !== "ALL") where.supplierId = supplierId;
      if (status && status !== "ALL") where.status = status;
      if (outletId && outletId !== "ALL") {
        where.outletId = outletId;
      } else if (membership.role !== "OWNER") {
        where.OR = [{ outletId: null }, { outletId: { in: allowedOutlets } }];
      }

      const poRows = await tx.purchaseOrder.findMany({
        where,
        include: {
          supplier: {
            select: { id: true, name: true, phone: true, email: true },
          },
          outlet: {
            select: { id: true, name: true, city: true },
          },
          items: {
            include: {
              inventoryItem: { select: { id: true, name: true, unit: true, sku: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      });

      const logRows = await tx.auditLog.findMany({
        where: {
          tenantId,
          entity: "PurchaseOrder",
          action: "PURCHASE_ORDER_CREATED",
        },
        orderBy: { createdAt: "desc" },
        take: 150,
      });

      return { orders: poRows, auditLogs: logRows };
    });

    const metaMap = new Map<string, any>();
    auditLogs.forEach((log) => {
      if (log.entityId && log.metadataJson) {
        try {
          metaMap.set(log.entityId, JSON.parse(log.metadataJson));
        } catch {}
      }
    });

    const enrichedOrders = orders.map((o) => {
      const meta = metaMap.get(o.id) || {};
      const items = o.items.length > 0 ? o.items : meta.items || [];
      return {
        ...o,
        items,
        notes: o.notes || meta.notes || null,
        expectedDeliveryDate: meta.expectedDeliveryDate || null,
        outletId: o.outletId || meta.outletId || null,
      };
    });

    return NextResponse.json(enrichedOrders);
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      permission: "inventory.purchase",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

    if (!body.supplierId) {
      return NextResponse.json({ error: "Supplier is required" }, { status: 400 });
    }

    const outletId = body.outletId || null;
    const items = Array.isArray(body.items) ? body.items : [];
    const status = body.status || "SUBMITTED";
    const totalPaise = parseInt(String(body.totalPaise || "0"), 10) || 0;
    const taxPaise = parseInt(String(body.taxPaise || "0"), 10) || 0;
    const discountPaise = parseInt(String(body.discountPaise || "0"), 10) || 0;
    const freightPaise = parseInt(String(body.freightPaise || "0"), 10) || 0;

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: outletId ? String(outletId) : null,
      accessMode: "tenant_member",
    };

    const po = await withRlsTransaction(rlsCtx, async (tx) => {
      const supplier = await tx.supplier.findFirst({
        where: { id: String(body.supplierId), tenantId },
      });
      if (!supplier) {
        throw httpError(404, "Invalid supplier");
      }

      if (outletId) {
        await assertOutletOwnedByTenant(String(outletId), tenantId, { tx });
        await requireOutletAccess(membership, String(outletId), tx);
      }

      const requestedInvIds: string[] = Array.from(
        new Set<string>(items.map((i: any) => i?.inventoryItemId).filter(Boolean).map(String))
      );
      if (requestedInvIds.length > 0) {
        const ownedItems = await tx.inventoryItem.findMany({
          where: { id: { in: requestedInvIds }, tenantId },
          select: { id: true },
        });
        if (ownedItems.length !== requestedInvIds.length) {
          throw httpError(403, "One or more inventory items do not belong to organization");
        }
      }

      const count = await tx.purchaseOrder.count({ where: { tenantId } });
      const poNumber =
        body.poNumber?.trim() ||
        `PO-${new Date().getFullYear()}-${String(count + 1).padStart(4, "0")}`;

      const created = await tx.purchaseOrder.create({
        data: {
          tenantId,
          supplierId: supplier.id,
          outletId,
          poNumber,
          supplierInvoiceNumber: body.supplierInvoiceNumber?.trim() || null,
          invoiceDate: body.invoiceDate ? new Date(body.invoiceDate) : null,
          status,
          totalPaise,
          taxPaise,
          discountPaise,
          freightPaise,
          paymentStatus: body.paymentStatus || "UNPAID",
          paymentMethod: body.paymentMethod || null,
          attachmentUrl: body.attachmentUrl || null,
          notes: body.notes?.trim() || null,
          receivedAt: status === "RECEIVED" ? new Date() : null,
          receivedById: status === "RECEIVED" ? userId : null,
        },
        include: {
          supplier: { select: { id: true, name: true } },
        },
      });

      for (const item of items) {
        if (item.inventoryItemId) {
          const qty = parseFloat(item.quantity || "0") || 0;
          const unitCost = parseInt(String(item.unitCostPaise || "0"), 10) || 0;
          const lineTax = parseInt(String(item.taxPaise || "0"), 10) || 0;
          const lineDiscount = parseInt(String(item.discountPaise || "0"), 10) || 0;
          const lineTotal = parseInt(String(item.totalPaise || qty * unitCost), 10) || 0;

          await tx.purchaseOrderItem.create({
            data: {
              purchaseOrderId: created.id,
              inventoryItemId: item.inventoryItemId,
              productName: item.name || "Item",
              quantity: qty,
              unit: item.unit || "PCS",
              unitCostPaise: unitCost,
              taxPaise: lineTax,
              discountPaise: lineDiscount,
              totalPaise: lineTotal,
              receivedQty: status === "RECEIVED" ? qty : 0,
            },
          });

          if (status === "RECEIVED" && qty > 0) {
            await recordStockMovement(tx, {
              tenantId,
              outletId,
              inventoryItemId: item.inventoryItemId,
              type: "PURCHASE",
              quantity: qty,
              unit: item.unit,
              reference: `PO #${poNumber} Received Inward`,
              userId,
              costPaise: unitCost,
            });
          }
        }
      }

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "PURCHASE_ORDER_CREATED",
          entity: "PurchaseOrder",
          entityId: created.id,
          metadataJson: JSON.stringify({
            poNumber: created.poNumber,
            items,
            notes: body.notes || null,
            outletId,
            status,
          }),
        },
      });

      return created;
    });

    appCache.delPrefix(`report_${tenantId}`);
    return NextResponse.json({ ok: true, purchaseOrder: po });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { poId, status, action, receivedItems, outletId } = body;

    if (!poId) return NextResponse.json({ error: "poId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      permission: action === "RECEIVE_PO" ? "inventory.approve" : "inventory.purchase",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: outletId ? String(outletId) : null,
      accessMode: "tenant_member",
    };

    const result = await withRlsTransaction(rlsCtx, async (tx) => {
      const po = await tx.purchaseOrder.findFirst({
        where: { id: String(poId), tenantId },
        include: { supplier: true, items: true },
      });
      if (!po) throw httpError(404, "Purchase Order not found");

      if (action === "RECEIVE_PO") {
        const targetOutlet = outletId || po.outletId;
        if (targetOutlet) {
          await assertOutletOwnedByTenant(String(targetOutlet), tenantId, { tx });
          await requireOutletAccess(membership, String(targetOutlet), tx);
        }

        const claimed = await tx.purchaseOrder.updateMany({
          where: { id: po.id, tenantId, status: { not: "RECEIVED" } },
          data: {
            status: "RECEIVED",
            outletId: targetOutlet,
            receivedAt: new Date(),
            receivedById: userId,
          },
        });
        if (claimed.count === 0) {
          throw httpError(400, "Purchase Order is already marked as received");
        }

        const itemsToReceive =
          Array.isArray(receivedItems) && receivedItems.length > 0 ? receivedItems : po.items;
        const receivedInvIds = Array.from(
          new Set(itemsToReceive.map((i: any) => i?.inventoryItemId).filter(Boolean).map(String))
        );
        if (receivedInvIds.length > 0) {
          const ownedItems = await tx.inventoryItem.findMany({
            where: { id: { in: receivedInvIds }, tenantId },
            select: { id: true },
          });
          if (ownedItems.length !== receivedInvIds.length) {
            throw httpError(403, "One or more inventory items do not belong to organization");
          }
        }

        for (const item of itemsToReceive) {
          const qty = parseFloat(item.quantity || item.receivedQty || "0");
          const invId = item.inventoryItemId;

          if (qty > 0 && invId) {
            await recordStockMovement(tx, {
              tenantId,
              outletId: targetOutlet,
              inventoryItemId: invId,
              type: "PURCHASE",
              quantity: qty,
              unit: item.unit,
              reference: `PO #${po.poNumber} Goods Received: ${item.productName || item.name || "Item"} ×${qty}`,
              userId,
              costPaise: item.unitCostPaise,
            });

            if (item.id) {
              await tx.purchaseOrderItem.updateMany({
                where: { id: item.id, purchaseOrderId: po.id },
                data: { receivedQty: qty },
              });
            }
          }
        }

        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "PURCHASE_ORDER_RECEIVED",
            entity: "PurchaseOrder",
            entityId: po.id,
            metadataJson: JSON.stringify({
              poNumber: po.poNumber,
              itemsToReceive,
              outletId: targetOutlet,
            }),
          },
        });

        return { kind: "received" as const, poNumber: po.poNumber };
      }

      if (po.outletId) {
        await requireOutletAccess(membership, po.outletId, tx);
      }

      const updateData: any = {};
      if (status) updateData.status = status;
      if (body.paymentStatus) updateData.paymentStatus = body.paymentStatus;
      if (body.paymentMethod) updateData.paymentMethod = body.paymentMethod;
      if (body.supplierInvoiceNumber) updateData.supplierInvoiceNumber = body.supplierInvoiceNumber;
      if (body.notes !== undefined) updateData.notes = body.notes;

      await tx.purchaseOrder.updateMany({
        where: { id: po.id, tenantId },
        data: updateData,
      });
      const updated = await tx.purchaseOrder.findFirst({
        where: { id: po.id, tenantId },
      });

      return { kind: "updated" as const, purchaseOrder: updated };
    });

    if (result.kind === "received") {
      appCache.delPrefix(`report_${tenantId}`);
      return NextResponse.json({ ok: true, received: true, poNumber: result.poNumber });
    }

    return NextResponse.json({ ok: true, purchaseOrder: result.purchaseOrder });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const poId = req.nextUrl.searchParams.get("poId");
    if (!poId) return NextResponse.json({ error: "poId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      roles: ["OWNER"],
    });
    const tenantId = membership.tenantId;
    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    await withRlsTransaction(rlsCtx, async (tx) => {
      const po = await tx.purchaseOrder.findFirst({
        where: { id: poId, tenantId },
      });
      if (!po) throw httpError(404, "PO not found");

      if (po.status === "RECEIVED") {
        throw httpError(400, "Cannot delete a received purchase order");
      }

      await tx.purchaseOrder.deleteMany({ where: { id: po.id, tenantId } });
    });

    return NextResponse.json({ ok: true, deleted: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
