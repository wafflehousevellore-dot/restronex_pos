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
  | "BULK_SALE_REFUND"
  | "RETURN";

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
 * Deducts recipe ingredients for all items in a POS order, through the shared ledger
 * rules (see `recordStockMovement`): row-locked, with before/after snapshots and cost.
 *
 * - Runs in the CALLER's transaction. Any failure propagates, so the order, its payment
 *   and its stock movements commit or roll back together.
 * - Order-level idempotency is the caller's job (a replayed order returns before this runs).
 * - Negative-stock rule (existing, explicit): recipe consumption may go below zero so the
 *   kitchen keeps firing. Manual OUT movements still reject negative stock.
 * - Tenant scoped; an ingredient is only touched if it is tenant-wide (outletId null) or
 *   belongs to the order's outlet.
 * - Movements are written in inventoryItemId order to avoid lock-order deadlocks between
 *   concurrent orders.
 * - Reference format `Order #<n>: <name> ×<qty>` is relied on by
 *   `reverseOrderStockConsumption`.
 */
export async function deductRecipeStockForOrder(
  tx: any,
  params: {
    tenantId: string;
    outletId: string;
    orderId: string;
    orderNumber: string | number;
    userId?: string | null;
    items: Array<{ menuItemId: string; quantity: number; name: string }>;
  }
): Promise<{ deductedCount: number; movements: any[] }> {
  const { tenantId, outletId, orderNumber, userId, items } = params;
  const lines = (items || []).filter((i) => i.menuItemId && i.quantity > 0);
  if (lines.length === 0) return { deductedCount: 0, movements: [] };

  const menuItemIds = Array.from(new Set(lines.map((i) => i.menuItemId)));
  const recipes = await tx.recipe.findMany({
    where: { menuItemId: { in: menuItemIds }, menuItem: { tenantId } },
    include: { ingredients: true },
  });
  if (recipes.length === 0) return { deductedCount: 0, movements: [] };
  const recipeMap = new Map<string, any>(recipes.map((r: any) => [r.menuItemId, r]));

  // Only ingredients this outlet may consume (tenant-wide, or this outlet's own).
  const ingredientIds = Array.from(
    new Set(recipes.flatMap((r: any) => r.ingredients.map((g: any) => g.inventoryItemId as string)))
  ) as string[];
  if (ingredientIds.length === 0) return { deductedCount: 0, movements: [] };
  // Locked in id order in one statement, then read: concurrent orders queue here instead of deadlocking.
  if (/^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || "") && typeof tx.$queryRawUnsafe === "function") {
    await tx.$queryRawUnsafe(
      `SELECT id FROM public."InventoryItem"
        WHERE id = ANY($1::text[]) AND "tenantId" = $2 AND ("outletId" IS NULL OR "outletId" = $3)
        ORDER BY id COLLATE "C" FOR UPDATE`,
      ingredientIds,
      tenantId,
      outletId
    );
  }
  const eligible = await tx.inventoryItem.findMany({
    where: { id: { in: ingredientIds }, tenantId, OR: [{ outletId: null }, { outletId }] },
  });
  const itemById = new Map<string, any>(eligible.map((e: any) => [e.id, e]));

  const work: Array<{ inventoryItemId: string; qty: number; reference: string }> = [];
  for (const it of lines) {
    const recipe = recipeMap.get(it.menuItemId);
    if (!recipe || !recipe.ingredients?.length) continue;
    const yieldQty = recipe.yieldQty > 0 ? recipe.yieldQty : 1;
    for (const ing of recipe.ingredients) {
      if (!itemById.has(ing.inventoryItemId)) continue;
      work.push({
        inventoryItemId: ing.inventoryItemId,
        qty: (ing.quantity * it.quantity) / yieldQty,
        reference: `Order #${orderNumber}: ${it.name} ×${it.quantity}`,
      });
    }
  }
  work.sort((a, b) => (a.inventoryItemId < b.inventoryItemId ? -1 : a.inventoryItemId > b.inventoryItemId ? 1 : 0));

  if (work.length === 0) return { deductedCount: 0, movements: [] };

  // Same arithmetic and ledger rows as recordStockMovement, written in two statements for the whole
  // order instead of four per ingredient. An ingredient used twice carries its running balance.
  const balance = new Map<string, number>();
  const rows = work.map((w) => {
    const item = itemById.get(w.inventoryItemId);
    const previousStock = balance.get(item.id) ?? Number(item.currentStock || 0);
    const newStock = Number((previousStock - w.qty).toFixed(4));
    balance.set(item.id, newStock);
    return {
      tenantId,
      outletId: outletId || item.outletId || null,
      inventoryItemId: item.id as string,
      type: "SALE_CONSUMPTION" as const,
      quantity: -w.qty,
      previousStock,
      newStock,
      unit: item.unit,
      costPaise: item.costPerUnitPaise,
      userId: userId || null,
      reference: w.reference,
    };
  });

  const updated: number = await tx.$executeRawUnsafe(
    `UPDATE public."InventoryItem" AS i SET "currentStock" = v.stock
       FROM unnest($1::text[], $2::float8[]) AS v(id, stock)
      WHERE i.id = v.id AND i."tenantId" = $3`,
    Array.from(balance.keys()),
    Array.from(balance.values()),
    tenantId
  );
  if (updated !== balance.size) {
    throw new Error(`Stock update for order #${orderNumber} changed ${updated} of ${balance.size} ingredients`);
  }
  const created = await tx.stockMovement.createManyAndReturn({ data: rows, select: { id: true } });
  appCache.delPrefix(`report_${tenantId}`);

  const movements = rows.map((r, i) => ({
    success: true,
    inventoryItemId: r.inventoryItemId,
    previousStock: r.previousStock,
    newStock: r.newStock,
    movementId: created[i].id as string,
  }));
  return { deductedCount: movements.length, movements };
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

/** Reference prefix linking a reversal row to the exact SALE_CONSUMPTION movement it undoes. */
export const REVERSAL_REF_PREFIX = "REVERSAL-OF:";

/**
 * Reverses the stock a POS order consumed, one reversal per ORIGINAL movement, through the
 * shared ledger (`recordStockMovement`, so each RETURN row has before/after snapshots).
 *
 * - Linkage: every reversal row has `reference = "REVERSAL-OF:<original movement id>"`; the
 *   original SALE_CONSUMPTION rows are never modified, so their references and snapshots
 *   are preserved. An original that already has a reversal is skipped (retry-safe).
 * - Concurrency: a transaction-scoped advisory lock keyed by tenant+order serializes
 *   concurrent cancel/retry requests, so the second one sees the first one's rows.
 * - Legacy: pre-Phase-7 cancellations wrote `CANCELLED-<orderNumber>` RETURN rows without a
 *   link; they are counted per inventory item as credit so such orders are never double-restored.
 * - Tenant scoped; uses the actual movements, not the current recipe.
 *
 * Callers decide WHEN stock may be reversed (cancel before preparation only). This function
 * must never be called for refunds: a refund does not mean the goods came back.
 */
export async function reverseOrderStockConsumption(
  tx: any,
  params: { tenantId: string; outletId: string; orderNumber: string | number; userId?: string | null }
): Promise<{ restoredItems: number }> {
  const { tenantId, outletId, orderNumber, userId } = params;
  const consumedRef = `Order #${orderNumber}:`;
  const legacyRef = `CANCELLED-${orderNumber}`;

  if (
    /^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || "") &&
    typeof tx.$executeRaw === "function"
  ) {
    await tx.$executeRaw`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(${`stock_rev:${tenantId}:${orderNumber}`}))`;
  }

  const consumed = await tx.stockMovement.findMany({
    where: { tenantId, type: "SALE_CONSUMPTION", reference: { startsWith: consumedRef } },
    select: { id: true, inventoryItemId: true, quantity: true },
    orderBy: [{ inventoryItemId: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
  if (!consumed.length) return { restoredItems: 0 };

  const linkedRefs = consumed.map((m: any) => `${REVERSAL_REF_PREFIX}${m.id}`);
  const existing = await tx.stockMovement.findMany({
    where: { tenantId, type: "RETURN", reference: { in: [...linkedRefs, legacyRef] } },
    select: { inventoryItemId: true, quantity: true, reference: true },
  });
  const done = new Set<string>(existing.map((e: any) => e.reference));
  const legacyCredit = new Map<string, number>();
  for (const e of existing) {
    if (e.reference === legacyRef) {
      legacyCredit.set(e.inventoryItemId, (legacyCredit.get(e.inventoryItemId) ?? 0) + Number(e.quantity));
    }
  }

  let restoredItems = 0;
  for (const m of consumed) {
    const ref = `${REVERSAL_REF_PREFIX}${m.id}`;
    if (done.has(ref)) continue;
    let qty = Math.abs(Number(m.quantity));
    const credit = legacyCredit.get(m.inventoryItemId) ?? 0;
    if (credit > 0) {
      const used = Math.min(credit, qty);
      legacyCredit.set(m.inventoryItemId, credit - used);
      qty -= used;
    }
    if (!(qty > 1e-9)) continue;
    await recordStockMovement(tx, {
      tenantId,
      outletId,
      inventoryItemId: m.inventoryItemId,
      type: "RETURN",
      quantity: qty,
      reference: ref,
      userId: userId ?? null,
      allowNegativeStock: true,
    });
    restoredItems += 1;
  }
  return { restoredItems };
}
