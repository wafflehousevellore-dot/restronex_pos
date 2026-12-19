/**
 * RestroNex Authoritative Stock Ledger Engine
 * Enforces atomic stock deductions, prevents overselling, and guarantees an immutable audit trail.
 */

import type { Prisma } from "@/generated/prisma/client";
import { withOptionalRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { appCache } from "@/lib/cache";
import { convertToBaseUnit, normalizeUnit } from "./unit-conversion";

export type StockMovementType =
  | "OPENING_STOCK"
  | "PURCHASE"
  | "SUPPLIER_DELIVERY"
  | "SUPPLIER_RETURN"
  | "CUSTOMER_RETURN"
  | "SALE_CONSUMPTION"
  | "RECIPE_CONSUMPTION"
  | "BULK_SALE"
  | "WASTE"
  | "DAMAGE"
  | "EXPIRY"
  | "AUDIT_ADJUSTMENT"
  | "TRANSFER_OUT"
  | "TRANSFER_IN"
  | "BULK_SALE_REFUND";

export interface StockMovementInput {
  tenantId: string;
  outletId?: string | null;
  inventoryItemId: string;
  type: StockMovementType;
  quantity: number; // Positive to add stock, negative to deduct stock
  unit?: string | null;
  reference?: string | null;
  notes?: string | null;
  userId?: string | null;
  costPaise?: number | null;
  allowNegativeStock?: boolean;
}

export class InsufficientStockError extends Error {
  public itemId: string;
  public itemName: string;
  public availableStock: number;
  public requestedDeduction: number;
  public unit: string;

  constructor(
    itemName: string,
    availableStock: number,
    requestedDeduction: number,
    unit: string,
    itemId: string
  ) {
    super(
      `Insufficient stock for '${itemName}'. Available: ${availableStock} ${unit}, Required: ${requestedDeduction} ${unit}.`
    );
    this.name = "InsufficientStockError";
    this.itemName = itemName;
    this.availableStock = availableStock;
    this.requestedDeduction = requestedDeduction;
    this.unit = unit;
    this.itemId = itemId;
  }
}

export class InventoryItemNotFoundError extends Error {
  constructor(itemId: string) {
    super(`Inventory item '${itemId}' not found or belongs to another tenant.`);
    this.name = "InventoryItemNotFoundError";
  }
}

/**
 * Atomically records a stock movement against an inventory item.
 * Must be called inside a Prisma transaction context (or default prisma instance).
 */
export async function recordStockMovement(
  tx: any,
  input: StockMovementInput
): Promise<{
  success: boolean;
  inventoryItemId: string;
  previousStock: number;
  newStock: number;
  movementId: string;
}> {
  const {
    tenantId,
    outletId,
    inventoryItemId,
    type,
    quantity,
    unit,
    reference,
    notes,
    userId,
    costPaise,
    allowNegativeStock = false,
    idempotencyKey,
  } = input as StockMovementInput & { idempotencyKey?: string };

  const idempRef = idempotencyKey?.trim() ? `[IDEMP:${idempotencyKey.trim().slice(0, 64)}]` : null;
  if (idempRef) {
    if (
      /^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || "") &&
      typeof tx.$executeRaw === "function"
    ) {
      await tx.$executeRaw`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(${`stock_mov:${tenantId}:${idempRef}`}))`;
    }
    const existingMov = await tx.stockMovement.findFirst({
      where: { tenantId, inventoryItemId, reference: idempRef },
    });
    if (existingMov) {
      return {
        success: true,
        inventoryItemId,
        previousStock: Number(existingMov.previousStock ?? 0),
        newStock: Number(existingMov.newStock ?? 0),
        movementId: existingMov.id,
      };
    }
  }

  // 1. Serialize concurrent stock updates on PostgreSQL row and fetch current item state with tenant isolation
  if (
    /^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || "") &&
    typeof tx.$queryRawUnsafe === "function"
  ) {
    await tx.$queryRawUnsafe(
      `SELECT id FROM public."InventoryItem" WHERE id = $1 AND "tenantId" = $2 FOR UPDATE`,
      inventoryItemId,
      tenantId
    );
  }

  const item = await tx.inventoryItem.findFirst({
    where: { id: inventoryItemId, tenantId },
  });

  if (!item) {
    throw new InventoryItemNotFoundError(inventoryItemId);
  }

  // 2. Unit conversion to item's stored stock unit if necessary (fail loud on incompatible units)
  let baseQuantityChange = quantity;
  if (unit && normalizeUnit(unit) !== normalizeUnit(item.unit)) {
    const absQty = Math.abs(quantity);
    const convertedAbs = convertToBaseUnit(absQty, unit, {
      ...item,
      baseUnit: item.unit,
    });
    baseQuantityChange = quantity < 0 ? -convertedAbs : convertedAbs;
  }

  const previousStock = Number(item.currentStock || 0);
  const newStock = Number((previousStock + baseQuantityChange).toFixed(4));

  // 3. Strict guard against overselling / negative stock
  if (newStock < 0 && !allowNegativeStock) {
    throw new InsufficientStockError(
      item.name,
      previousStock,
      Math.abs(baseQuantityChange),
      item.unit,
      item.id
    );
  }

  // 4. Update current stock on inventory item
  await tx.inventoryItem.update({
    where: { id: inventoryItemId },
    data: { currentStock: newStock },
  });

  // 5. Append immutable entry to StockMovement ledger
  const movement = await tx.stockMovement.create({
    data: {
      tenantId,
      outletId: outletId || item.outletId || null,
      inventoryItemId: item.id,
      type,
      quantity: baseQuantityChange,
      previousStock,
      newStock,
      unit: item.unit,
      costPaise: costPaise !== undefined && costPaise !== null ? costPaise : item.costPerUnitPaise,
      userId: userId || null,
      reference: idempRef || reference || notes || `${type} Movement`,
    },
  });

  // Invalidate cache
  try {
    appCache.delPrefix(`report_${tenantId}`);
  } catch {}

  return {
    success: true,
    inventoryItemId: item.id,
    previousStock,
    newStock,
    movementId: movement.id,
  };
}

/**
 * Deducts recipe ingredients for all items in a POS order.
 * Called automatically upon order placement / payment.
 */
export async function deductRecipeStockForOrder(
  tx: any,
  params: {
    tenantId: string;
    outletId: string;
    orderId: string;
    orderNumber: string;
    userId?: string | null;
    items: Array<{ menuItemId: string; quantity: number; name: string }>;
  }
): Promise<{ deductedCount: number; movements: any[] }> {
  const { tenantId, outletId, orderId, orderNumber, userId, items } = params;

  if (!items || items.length === 0) {
    return { deductedCount: 0, movements: [] };
  }

  // Get distinct menuItemIds
  const menuItemIds = Array.from(new Set(items.map((i) => i.menuItemId)));

  // Load recipes for these menu items
  const recipes = await tx.recipe.findMany({
    where: {
      menuItemId: { in: menuItemIds },
    },
    include: {
      ingredients: {
        include: {
          inventoryItem: true,
        },
      },
    },
  });

  if (recipes.length === 0) {
    return { deductedCount: 0, movements: [] };
  }

  const recipeMap = new Map<string, any>(recipes.map((r: any) => [r.menuItemId, r]));
  const results: any[] = [];

  for (const item of items) {
    const recipe = recipeMap.get(item.menuItemId);
    if (!recipe || !recipe.ingredients || recipe.ingredients.length === 0) {
      continue;
    }

    const yieldQty = recipe.yieldQty > 0 ? recipe.yieldQty : 1;
    const orderQty = item.quantity;

    for (const ing of recipe.ingredients) {
      if (!ing.inventoryItem) continue;

      // Calculate total ingredient quantity required
      const deductionPerYield = ing.quantity;
      const totalDeduction = (deductionPerYield * orderQty) / yieldQty;

      try {
        const movementResult = await recordStockMovement(tx, {
          tenantId,
          outletId,
          inventoryItemId: ing.inventoryItemId,
          type: "RECIPE_CONSUMPTION",
          quantity: -totalDeduction,
          unit: ing.inventoryItem.unit,
          reference: `POS Order #${orderNumber}: ${item.name} ×${orderQty} (${ing.inventoryItem.name} ${totalDeduction}${ing.inventoryItem.unit})`,
          userId,
          allowNegativeStock: true, // Allow kitchen to fire even if ingredient inventory is slightly below zero
        });
        results.push(movementResult);
      } catch (err) {
        console.warn(`[Recipe Stock Deduct Warning] Failed for item ${ing.inventoryItemId}:`, err);
      }
    }
  }

  return { deductedCount: results.length, movements: results };
}

/**
 * Validates available stock for a batch of inventory items before taking payment.
 */
export async function checkStockAvailability(
  tenantId: string,
  items: Array<{ inventoryItemId: string; requiredQuantity: number; unit?: string }>,
  options?: { tx?: Prisma.TransactionClient; rlsContext?: RlsContextParams }
): Promise<{
  allAvailable: boolean;
  shortages: Array<{
    inventoryItemId: string;
    itemName: string;
    available: number;
    required: number;
    unit: string;
  }>;
}> {
  return await withOptionalRlsTransaction(
    options?.rlsContext ?? { tenantId, accessMode: "tenant_member" },
    async (dbTx) => {
      const shortages: Array<{
        inventoryItemId: string;
        itemName: string;
        available: number;
        required: number;
        unit: string;
      }> = [];

      const requiredByItem = new Map<string, number>();
      const uniqueIds = Array.from(new Set(items.map((r) => r.inventoryItemId)));
      const dbItems = uniqueIds.length > 0
        ? await dbTx.inventoryItem.findMany({
            where: { id: { in: uniqueIds }, tenantId },
          })
        : [];
      const itemMap = new Map(dbItems.map((it) => [it.id, it]));

      for (const req of items) {
        const item = itemMap.get(req.inventoryItemId);

        if (!item) {
          shortages.push({
            inventoryItemId: req.inventoryItemId,
            itemName: "Unknown Item",
            available: 0,
            required: req.requiredQuantity,
            unit: req.unit || "PCS",
          });
          continue;
        }

        let reqInBase = req.requiredQuantity;
        if (req.unit && normalizeUnit(req.unit) !== normalizeUnit(item.unit)) {
          reqInBase = convertToBaseUnit(req.requiredQuantity, req.unit, {
            ...item,
            baseUnit: item.unit,
          });
        }
        requiredByItem.set(item.id, (requiredByItem.get(item.id) || 0) + reqInBase);
      }

      for (const [itemId, totalReq] of requiredByItem.entries()) {
        const item = itemMap.get(itemId);
        if (item && item.currentStock < totalReq) {
          shortages.push({
            inventoryItemId: item.id,
            itemName: item.name,
            available: item.currentStock,
            required: totalReq,
            unit: item.unit,
          });
        }
      }

      return {
        allAvailable: shortages.length === 0,
        shortages,
      };
    },
    { tx: options?.tx }
  );
}

/**
 * Exactly reverses the stock a POS order consumed (SALE_CONSUMPTION movements
 * written at order creation), idempotently. Safe to call more than once for the
 * same order (e.g. an OWNER re-opens and re-cancels): only the not-yet-returned
 * remainder per inventory item is restored. Tenant-scoped; runs in the caller's tx.
 *
 * Uses the actual movements, not the current recipe, so editing a recipe after
 * the sale cannot change what is restored.
 */
export async function reverseOrderStockConsumption(
  tx: any,
  params: { tenantId: string; outletId: string; orderNumber: string | number }
): Promise<{ restoredItems: number }> {
  const { tenantId, outletId, orderNumber } = params;
  const consumedRef = `Order #${orderNumber}:`;
  const returnRef = `CANCELLED-${orderNumber}`;

  const consumed = await tx.stockMovement.findMany({
    where: { tenantId, type: "SALE_CONSUMPTION", reference: { startsWith: consumedRef } },
    select: { inventoryItemId: true, quantity: true },
  });
  if (!consumed.length) return { restoredItems: 0 };

  const returned = await tx.stockMovement.findMany({
    where: { tenantId, type: "RETURN", reference: returnRef },
    select: { inventoryItemId: true, quantity: true },
  });

  const net = new Map<string, number>();
  for (const m of consumed) {
    net.set(m.inventoryItemId, (net.get(m.inventoryItemId) ?? 0) + Math.abs(Number(m.quantity)));
  }
  for (const m of returned) {
    net.set(m.inventoryItemId, (net.get(m.inventoryItemId) ?? 0) - Number(m.quantity));
  }

  let restoredItems = 0;
  for (const [inventoryItemId, remaining] of net) {
    if (!(remaining > 1e-9)) continue;
    const upd = await tx.inventoryItem.updateMany({
      where: { id: inventoryItemId, tenantId, OR: [{ outletId: null }, { outletId }] },
      data: { currentStock: { increment: remaining } },
    });
    if (upd.count > 0) {
      await tx.stockMovement.create({
        data: { tenantId, outletId, inventoryItemId, type: "RETURN", quantity: remaining, reference: returnRef },
      });
      restoredItems += 1;
    }
  }
  return { restoredItems };
}
