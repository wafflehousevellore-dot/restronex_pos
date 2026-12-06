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
    const outletId = req.nextUrl.searchParams.get("outletId");
    const search = req.nextUrl.searchParams.get("search");
    const category = req.nextUrl.searchParams.get("category");

    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: outletId && outletId !== "ALL" ? outletId : null,
      accessMode: "tenant_member",
    };

    const { items, movements, pendingPos, bulkSalesSummary, purchasesSummary } = await withRlsTransaction(
      rlsCtx,
      async (tx) => {
        const allowedOutlets = await getTenantOutletScope(membership, outletId, tx);

        const itemWhere: any = { tenantId };
        if (outletId && outletId !== "ALL") {
          itemWhere.OR = [{ outletId: null }, { outletId }];
        } else if (membership.role !== "OWNER") {
          itemWhere.OR = [{ outletId: null }, { outletId: { in: allowedOutlets } }];
        }
        if (category && category !== "ALL") {
          itemWhere.category = category;
        }
        if (search) {
          itemWhere.AND = [
            ...(itemWhere.AND || []),
            {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { sku: { contains: search, mode: "insensitive" } },
                { barcode: { contains: search, mode: "insensitive" } },
              ],
            },
          ];
        }

        const movementWhere: any = {
          tenantId,
          ...(outletId && outletId !== "ALL"
            ? { outletId }
            : membership.role !== "OWNER"
            ? { OR: [{ outletId: null }, { outletId: { in: allowedOutlets } }] }
            : {}),
        };

        const itemRows = await tx.inventoryItem.findMany({
          where: itemWhere,
          orderBy: { name: "asc" },
          include: {
            supplier: { select: { id: true, name: true, phone: true } },
            outlet: { select: { id: true, name: true } },
            recipeIngredients: { select: { id: true } },
            supplierPrices: {
              include: { supplier: { select: { id: true, name: true } } },
              orderBy: { pricePaise: "asc" },
            },
          },
        });

        const movementRows = await tx.stockMovement.findMany({
          where: movementWhere,
          orderBy: { createdAt: "desc" },
          include: {
            outlet: { select: { id: true, name: true, city: true } },
          },
          take: 100,
        });

        const pendingPoCount = await tx.purchaseOrder.count({
          where: {
            tenantId,
            status: { in: ["DRAFT", "SUBMITTED"] },
          },
        });

        const bulkSummary = await tx.bulkSale.aggregate({
          where: {
            tenantId,
            status: "CONFIRMED",
            ...(outletId && outletId !== "ALL" ? { outletId } : {}),
          },
          _count: { id: true },
          _sum: { totalPaise: true },
        });

        const poSummary = await tx.purchaseOrder.aggregate({
          where: {
            tenantId,
            status: { in: ["RECEIVED", "PARTIALLY_RECEIVED", "SUBMITTED"] },
            ...(outletId && outletId !== "ALL" ? { outletId } : {}),
          },
          _count: { id: true },
          _sum: { totalPaise: true },
        });

        return {
          items: itemRows,
          movements: movementRows,
          pendingPos: pendingPoCount,
          bulkSalesSummary: bulkSummary,
          purchasesSummary: poSummary,
        };
      }
    );

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const thirtyDaysAhead = new Date();
    thirtyDaysAhead.setDate(thirtyDaysAhead.getDate() + 30);

    let totalAvailableStock = 0;
    let expiringProductsCount = 0;

    const enrichedItems = items.map((it) => {
      const costPaise = it.costPerUnitPaise || it.purchasePricePaise || it.averageCostPaise || 0;
      const stockValuePaise = Math.round(it.currentStock * costPaise);
      const isOutOfStock = it.currentStock <= 0;
      const isLowStock = it.currentStock > 0 && it.currentStock <= it.lowStockThreshold;
      const lowestSupplierPrice = it.supplierPrices.length > 0 ? it.supplierPrices[0] : null;

      totalAvailableStock += Math.max(0, it.currentStock);

      if (it.expiryDate && new Date(it.expiryDate) <= thirtyDaysAhead && new Date(it.expiryDate) >= todayStart) {
        expiringProductsCount++;
      }

      return {
        ...it,
        costPerUnitPaise: costPaise,
        stockValuePaise,
        isOutOfStock,
        isLowStock,
        recipesCount: it.recipeIngredients.length,
        lowestSupplierPrice,
      };
    });

    const totalStockValuePaise = enrichedItems.reduce((acc, it) => acc + it.stockValuePaise, 0);
    const lowStockCount = enrichedItems.filter((it) => it.isLowStock).length;
    const outOfStockCount = enrichedItems.filter((it) => it.isOutOfStock).length;

    let todayConsumptionPaise = 0;
    let todayWastagePaise = 0;
    let totalWastagePaiseAllTime = 0;
    const itemCostMap = new Map(items.map((it) => [it.id, it.costPerUnitPaise || it.purchasePricePaise || 0]));

    movements.forEach((m) => {
      const costPerUnit = itemCostMap.get(m.inventoryItemId) || m.costPaise || 0;
      const movementDate = new Date(m.createdAt);

      if (m.type === "WASTE" || m.type === "DAMAGE" || m.type === "EXPIRY") {
        totalWastagePaiseAllTime += Math.round(Math.abs(m.quantity) * costPerUnit);
      }

      if (movementDate >= todayStart) {
        if (m.type === "SALE_CONSUMPTION" || m.type === "RECIPE_CONSUMPTION") {
          todayConsumptionPaise += Math.round(Math.abs(m.quantity) * costPerUnit);
        } else if (m.type === "WASTE" || m.type === "DAMAGE" || m.type === "EXPIRY") {
          todayWastagePaise += Math.round(Math.abs(m.quantity) * costPerUnit);
        }
      }
    });

    const categoryMap = new Map<string, { count: number; valuePaise: number }>();
    enrichedItems.forEach((it) => {
      const cat = it.category || "General";
      const existing = categoryMap.get(cat) || { count: 0, valuePaise: 0 };
      categoryMap.set(cat, {
        count: existing.count + 1,
        valuePaise: existing.valuePaise + it.stockValuePaise,
      });
    });

    const categoryValuations = Array.from(categoryMap.entries()).map(([cat, data]) => ({
      category: cat,
      itemsCount: data.count,
      valuePaise: data.valuePaise,
    }));

    return NextResponse.json({
      items: enrichedItems,
      movements,
      metrics: {
        totalItems: enrichedItems.length,
        totalAvailableStock: Number(totalAvailableStock.toFixed(2)),
        totalStockValuePaise,
        lowStockCount,
        outOfStockCount,
        expiringCount: expiringProductsCount,
        pendingPurchaseOrders: pendingPos,
        totalPurchasesCount: purchasesSummary._count.id || 0,
        totalPurchasesValuePaise: purchasesSummary._sum.totalPaise || 0,
        totalBulkSalesCount: bulkSalesSummary._count.id || 0,
        totalBulkSalesValuePaise: bulkSalesSummary._sum.totalPaise || 0,
        inventoryWastagePaise: totalWastagePaiseAllTime,
        todayConsumptionPaise,
        todayWastagePaise,
      },
      charts: {
        categoryValuations,
      },
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      permission: "inventory.create",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

    if (!body.name || !body.name.trim()) {
      return NextResponse.json({ error: "Product/Ingredient name is required" }, { status: 400 });
    }

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: body.outletId ? String(body.outletId) : null,
      accessMode: "tenant_member",
    };

    const unit = (body.unit || "KG").toUpperCase();
    const baseUnit = body.baseUnit ? body.baseUnit.toUpperCase() : unit;
    const currentStock = Math.max(0, parseFloat(body.currentStock || body.openingStock || "0") || 0);
    const lowStockThreshold = Math.max(0, parseFloat(body.lowStockThreshold || "5") || 5);
    const costPerUnitPaise = Math.max(0, parseInt(body.costPerUnitPaise || body.purchasePricePaise || "0", 10) || 0);

    const item = await withRlsTransaction(rlsCtx, async (tx) => {
      if (body.outletId) {
        await assertOutletOwnedByTenant(String(body.outletId), tenantId, { tx });
        await requireOutletAccess(membership, String(body.outletId), tx);
      }

      if (body.supplierId) {
        const sup = await tx.supplier.findFirst({
          where: { id: String(body.supplierId), tenantId },
          select: { id: true },
        });
        if (!sup) {
          throw httpError(403, "Supplier does not belong to organization");
        }
      }

      const created = await tx.inventoryItem.create({
        data: {
          tenantId,
          name: body.name.trim(),
          unit,
          baseUnit,
          purchaseUnit: body.purchaseUnit ? body.purchaseUnit.toUpperCase() : null,
          sellingUnit: body.sellingUnit ? body.sellingUnit.toUpperCase() : null,
          conversionRatio: Math.max(0.000001, parseFloat(body.conversionRatio || "1") || 1),
          openingStock: 0,
          currentStock: 0,
          lowStockThreshold,
          reorderLevel: body.reorderLevel ? parseFloat(body.reorderLevel) : null,
          costPerUnitPaise,
          purchasePricePaise: costPerUnitPaise,
          averageCostPaise: costPerUnitPaise,
          sellingPricePaise: body.sellingPricePaise ? parseInt(body.sellingPricePaise, 10) : null,
          taxRateBps: body.taxRateBps ? parseInt(body.taxRateBps, 10) : 0,
          sku: body.sku?.trim() || null,
          barcode: body.barcode?.trim() || null,
          category: body.category?.trim() || "General",
          description: body.description?.trim() || null,
          imageUrl: body.imageUrl || null,
          supplierId: body.supplierId || null,
          outletId: body.outletId || null,
          expiryDate: body.expiryDate ? new Date(body.expiryDate) : null,
          batchNumber: body.batchNumber?.trim() || null,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
        },
      });

      if (currentStock > 0) {
        await recordStockMovement(tx, {
          tenantId,
          outletId: body.outletId || null,
          inventoryItemId: created.id,
          type: "OPENING_STOCK",
          quantity: currentStock,
          unit: created.unit,
          reference: body.notes || "Initial Opening Stock",
          userId,
          costPaise: costPerUnitPaise,
        });
        await tx.inventoryItem.updateMany({
          where: { id: created.id, tenantId },
          data: { openingStock: currentStock },
        });
      }

      if (body.supplierId && costPerUnitPaise > 0) {
        await tx.supplierPrice.upsert({
          where: {
            inventoryItemId_supplierId: {
              inventoryItemId: created.id,
              supplierId: body.supplierId,
            },
          },
          create: {
            tenantId,
            inventoryItemId: created.id,
            supplierId: body.supplierId,
            pricePaise: costPerUnitPaise,
          },
          update: {
            pricePaise: costPerUnitPaise,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "INVENTORY_ITEM_CREATED",
          entity: "InventoryItem",
          entityId: created.id,
          metadataJson: JSON.stringify({
            name: created.name,
            unit: created.unit,
            stock: currentStock,
            costPerUnitPaise: created.costPerUnitPaise,
            sku: created.sku,
            barcode: created.barcode,
          }),
        },
      });

      return await tx.inventoryItem.findFirst({ where: { id: created.id, tenantId } });
    });

    appCache.delPrefix(`report_${tenantId}`);
    return NextResponse.json({ ok: true, item });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      itemId,
      action,
      quantity,
      notes,
      costPerUnitPaise,
      purchasePricePaise,
      sellingPricePaise,
      lowStockThreshold,
      reorderLevel,
      unit,
      baseUnit,
      purchaseUnit,
      sellingUnit,
      conversionRatio,
      name,
      sku,
      barcode,
      category,
      description,
      supplierId,
      outletId,
      targetOutletId,
      expiryDate,
      batchNumber,
      isActive,
    } = body;

    if (!itemId) return NextResponse.json({ error: "itemId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      permission: action ? "inventory.adjust_stock" : "inventory.manage",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: targetOutletId ? null : outletId ? String(outletId) : null,
      accessMode: "tenant_member",
    };

    const updated = await withRlsTransaction(rlsCtx, async (tx) => {
      if (
        /^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || "") &&
        typeof (tx as any).$queryRawUnsafe === "function"
      ) {
        await (tx as any).$queryRawUnsafe(
          `SELECT id FROM public."InventoryItem" WHERE id = $1 AND "tenantId" = $2 FOR UPDATE`,
          String(itemId),
          tenantId
        );
      }

      const item = await tx.inventoryItem.findFirst({
        where: { id: String(itemId), tenantId },
      });
      if (!item) throw httpError(404, "Item not found");

      if (outletId) {
        await assertOutletOwnedByTenant(String(outletId), tenantId, { tx });
        await requireOutletAccess(membership, String(outletId), tx);
      } else if (item.outletId) {
        await requireOutletAccess(membership, item.outletId, tx);
      }

      if (targetOutletId) {
        await assertOutletOwnedByTenant(String(targetOutletId), tenantId, { tx });
        await requireOutletAccess(membership, String(targetOutletId), tx);
      }

      if (supplierId) {
        const sup = await tx.supplier.findFirst({
          where: { id: String(supplierId), tenantId },
          select: { id: true },
        });
        if (!sup) throw httpError(403, "Invalid supplier for organization");
      }

      const qtyNum = Math.abs(parseFloat(quantity || "0"));
      if (action && ["RESTOCK", "SUPPLIER_DELIVERY", "CUSTOMER_RETURN", "WASTE", "DAMAGE", "EXPIRY", "TRANSFER"].includes(action)) {
        if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
          throw httpError(400, "Quantity must be a positive number");
        }
      }

      if (action === "RESTOCK") {
        await recordStockMovement(tx, {
          tenantId,
          outletId: outletId || item.outletId,
          inventoryItemId: item.id,
          type: "PURCHASE",
          quantity: qtyNum,
          unit: unit || item.unit,
          reference: notes || "Restock inward receipt",
          userId,
        });
      } else if (action === "SUPPLIER_DELIVERY") {
        await recordStockMovement(tx, {
          tenantId,
          outletId: outletId || item.outletId,
          inventoryItemId: item.id,
          type: "SUPPLIER_DELIVERY",
          quantity: qtyNum,
          unit: unit || item.unit,
          reference: notes || "Supplier delivery inward receipt",
          userId,
        });
      } else if (action === "CUSTOMER_RETURN") {
        await recordStockMovement(tx, {
          tenantId,
          outletId: outletId || item.outletId,
          inventoryItemId: item.id,
          type: "CUSTOMER_RETURN",
          quantity: qtyNum,
          unit: unit || item.unit,
          reference: notes || "Customer return inward receipt",
          userId,
        });
      } else if (action === "WASTE") {
        await recordStockMovement(tx, {
          tenantId,
          outletId: outletId || item.outletId,
          inventoryItemId: item.id,
          type: "WASTE",
          quantity: -qtyNum,
          unit: unit || item.unit,
          reference: notes || "Spoilage / Wastage recorded",
          userId,
        });
      } else if (action === "DAMAGE") {
        await recordStockMovement(tx, {
          tenantId,
          outletId: outletId || item.outletId,
          inventoryItemId: item.id,
          type: "DAMAGE",
          quantity: -qtyNum,
          unit: unit || item.unit,
          reference: notes || "Damaged goods deduction",
          userId,
        });
      } else if (action === "EXPIRY") {
        await recordStockMovement(tx, {
          tenantId,
          outletId: outletId || item.outletId,
          inventoryItemId: item.id,
          type: "EXPIRY",
          quantity: -qtyNum,
          unit: unit || item.unit,
          reference: notes || "Expired raw materials discarded",
          userId,
        });
      } else if (action === "ADJUST") {
        const targetStock = parseFloat(quantity || "0");
        if (!Number.isFinite(targetStock) || targetStock < 0) {
          throw httpError(400, "Target stock cannot be negative");
        }
        const diff = targetStock - item.currentStock;
        await recordStockMovement(tx, {
          tenantId,
          outletId: outletId || item.outletId,
          inventoryItemId: item.id,
          type: "AUDIT_ADJUSTMENT",
          quantity: diff,
          unit: item.unit,
          reference: notes || `Audit Count Adjustment (${item.currentStock} -> ${targetStock})`,
          userId,
          allowNegativeStock: false,
        });
      } else if (action === "TRANSFER" && targetOutletId) {
        if (item.currentStock < qtyNum) {
          throw httpError(400, "Insufficient stock available for transfer");
        }
        await recordStockMovement(tx, {
          tenantId,
          outletId: outletId || item.outletId,
          inventoryItemId: item.id,
          type: "TRANSFER_OUT",
          quantity: -qtyNum,
          unit: item.unit,
          reference: notes || `Transfer OUT to branch ${targetOutletId}`,
          userId,
        });
        await recordStockMovement(tx, {
          tenantId,
          outletId: targetOutletId,
          inventoryItemId: item.id,
          type: "TRANSFER_IN",
          quantity: qtyNum,
          unit: item.unit,
          reference: notes || `Transfer IN from branch ${outletId || "Main"}`,
          userId,
        });
      }

      const updateData: any = {};
      if (name) updateData.name = name.trim();
      if (unit) updateData.unit = unit.toUpperCase();
      if (baseUnit) updateData.baseUnit = baseUnit.toUpperCase();
      if (purchaseUnit !== undefined) updateData.purchaseUnit = purchaseUnit ? purchaseUnit.toUpperCase() : null;
      if (sellingUnit !== undefined) updateData.sellingUnit = sellingUnit ? sellingUnit.toUpperCase() : null;
      if (conversionRatio !== undefined) updateData.conversionRatio = Math.max(0.000001, parseFloat(conversionRatio) || 1);
      if (costPerUnitPaise !== undefined || purchasePricePaise !== undefined) {
        const cost = parseInt(costPerUnitPaise || purchasePricePaise, 10);
        updateData.costPerUnitPaise = cost;
        updateData.purchasePricePaise = cost;
      }
      if (sellingPricePaise !== undefined) {
        updateData.sellingPricePaise = sellingPricePaise ? parseInt(sellingPricePaise, 10) : null;
      }
      if (lowStockThreshold !== undefined) updateData.lowStockThreshold = parseFloat(lowStockThreshold);
      if (reorderLevel !== undefined) updateData.reorderLevel = reorderLevel ? parseFloat(reorderLevel) : null;
      if (sku !== undefined) updateData.sku = sku?.trim() || null;
      if (barcode !== undefined) updateData.barcode = barcode?.trim() || null;
      if (category !== undefined) updateData.category = category?.trim() || "General";
      if (description !== undefined) updateData.description = description?.trim() || null;
      if (supplierId !== undefined) updateData.supplierId = supplierId || null;
      if (outletId !== undefined) updateData.outletId = outletId || null;
      if (expiryDate !== undefined) updateData.expiryDate = expiryDate ? new Date(expiryDate) : null;
      if (batchNumber !== undefined) updateData.batchNumber = batchNumber?.trim() || null;
      if (isActive !== undefined) updateData.isActive = Boolean(isActive);

      if (Object.keys(updateData).length > 0) {
        await tx.inventoryItem.updateMany({
          where: { id: item.id, tenantId },
          data: updateData,
        });
      }

      const refreshed = await tx.inventoryItem.findFirst({
        where: { id: item.id, tenantId },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: action ? `INVENTORY_${action}` : "INVENTORY_UPDATED",
          entity: "InventoryItem",
          entityId: item.id,
          metadataJson: JSON.stringify({
            action,
            previousStock: item.currentStock,
            newStock: refreshed?.currentStock ?? item.currentStock,
            notes,
          }),
        },
      });

      return refreshed;
    });

    appCache.delPrefix(`report_${tenantId}`);
    return NextResponse.json({ ok: true, item: updated });
  } catch (err: any) {
    if (err?.name === "InsufficientStockError" || err?.message?.includes("Insufficient stock")) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return authErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const itemId = req.nextUrl.searchParams.get("itemId");
    if (!itemId) return NextResponse.json({ error: "itemId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      roles: ["OWNER"],
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    await withRlsTransaction(rlsCtx, async (tx) => {
      const item = await tx.inventoryItem.findFirst({
        where: { id: itemId, tenantId },
        include: {
          recipeIngredients: {
            include: {
              recipe: {
                include: {
                  menuItem: { select: { name: true } },
                },
              },
            },
          },
        },
      });
      if (!item) throw httpError(404, "Item not found");

      if (item.recipeIngredients.length > 0) {
        const dishes = item.recipeIngredients.map((ri) => ri.recipe.menuItem?.name).filter(Boolean);
        throw httpError(
          400,
          `Cannot delete ingredient. It is actively used in recipes for: ${dishes.slice(0, 3).join(", ")}${
            dishes.length > 3 ? "..." : ""
          }. Please remove it from recipes first.`
        );
      }

      await tx.inventoryItem.deleteMany({ where: { id: item.id, tenantId } });
      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "INVENTORY_ITEM_DELETED",
          entity: "InventoryItem",
          entityId: item.id,
          metadataJson: JSON.stringify({ name: item.name }),
        },
      });
    });

    appCache.delPrefix(`report_${tenantId}`);
    return NextResponse.json({ ok: true, deleted: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
