/**
 * RestroNex Bulk Inventory Sales Service
 * Manages direct B2B and bulk inventory sales, unit conversions, atomic stock deduction,
 * unique invoice generation, and audit-compliant sales registers.
 */

import { getTimeZoneDateString, parseFilterEnd, parseFilterStart } from "@/lib/timezone";
import type { Prisma } from "@/generated/prisma/client";
import { withOptionalRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { appCache } from "@/lib/cache";
import { recordStockMovement, InsufficientStockError } from "./stock-ledger";
import { convertToBaseUnit } from "./unit-conversion";

export interface BulkSaleRlsOptions {
  tx?: Prisma.TransactionClient;
  rlsContext?: RlsContextParams;
}

export interface BulkSaleItemInput {
  inventoryItemId: string;
  quantity: number;
  sellingUnit: string;
  unitPricePaise: number;
  discountPaise?: number;
  taxRateBps?: number; // e.g. 500 for 5%, 1800 for 18%
}

export interface CreateBulkSaleInput {
  tenantId: string;
  outletId: string;
  invoiceNumber?: string;
  idempotencyKey?: string;
  customerName?: string;
  customerPhone?: string;
  customerGstin?: string;
  customerAddress?: string;
  items: BulkSaleItemInput[];
  paymentMethod?: "CASH" | "UPI" | "CARD" | "CREDIT" | "BANK_TRANSFER";
  paymentStatus?: "PAID" | "PENDING" | "PARTIAL";
  notes?: string;
  terms?: string;
  isDraft?: boolean;
  userId?: string;
}

export interface BulkSaleFilter {
  tenantId: string;
  outletId?: string;
  status?: string;
  startDate?: string;
  endDate?: string;
  timeZone?: string | null;
  search?: string;
  limit?: number;
  cursor?: string;
}

/**
 * Generate unique, tenant-scoped and outlet-aware invoice number for bulk sales.
 * Format: BS-YYYYMMDD-XXXX (e.g. BS-20261122-8F92)
 */
export function generateBulkSaleInvoiceNumber(timeZone?: string | null): string {
  const now = new Date();
  const dateStr = getTimeZoneDateString(now, timeZone).replace(/-/g, "");
  const randomSuffix =
    now.getTime().toString(36).slice(-2).toUpperCase() +
    Math.random().toString(36).slice(2, 6).toUpperCase();
  return `BS-${dateStr}-${randomSuffix}`;
}

export interface BulkSaleCalculationInput {
  items: Array<{
    inventoryItemId: string;
    quantity: number;
    unitPricePaise: number;
    taxRateBps?: number;
    discountPaise?: number;
  }>;
  overallDiscountPaise?: number;
  deliveryChargePaise?: number;
  packagingChargePaise?: number;
}

export function calculateBulkSaleTotals(input: BulkSaleCalculationInput) {
  let subtotalPaise = 0;
  let lineDiscountsPaise = 0;
  let taxPaise = 0;

  for (const item of input.items) {
    const qty = Math.max(0, item.quantity);
    const price = Math.max(0, item.unitPricePaise);
    const lineSubtotal = Math.round(qty * price);
    const lineDiscount = Math.min(lineSubtotal, Math.max(0, item.discountPaise || 0));
    const taxable = lineSubtotal - lineDiscount;
    const taxBps = Math.max(0, item.taxRateBps || 0);
    const itemTax = Math.round((taxable * taxBps) / 10000);

    subtotalPaise += lineSubtotal;
    lineDiscountsPaise += lineDiscount;
    taxPaise += itemTax;
  }

  const overallDiscount = Math.max(0, input.overallDiscountPaise || 0);
  const totalDiscountPaise = lineDiscountsPaise + overallDiscount;
  const deliveryChargePaise = Math.max(0, input.deliveryChargePaise || 0);
  const packagingChargePaise = Math.max(0, input.packagingChargePaise || 0);

  const netTaxable = Math.max(0, subtotalPaise - totalDiscountPaise);
  const grandTotalPaise = netTaxable + taxPaise + deliveryChargePaise + packagingChargePaise;
  const cgstPaise = Math.round(taxPaise / 2);
  const sgstPaise = taxPaise - cgstPaise;

  return {
    subtotalPaise,
    totalDiscountPaise,
    taxPaise,
    cgstPaise,
    sgstPaise,
    deliveryChargePaise,
    packagingChargePaise,
    grandTotalPaise,
  };
}

async function acquireBulkSaleLock(tx: Prisma.TransactionClient, tenantId: string, key: string): Promise<void> {
  if (!/^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || "")) return;
  await (tx as any).$executeRawUnsafe(
    `SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext($1))`,
    `bulk_sale:${tenantId}:${key}`
  );
}

export class BulkSalesService {
  /**
   * Create and record a new bulk sale with atomic stock deduction & idempotency protection.
   */
  static async createBulkSale(input: CreateBulkSaleInput, options?: BulkSaleRlsOptions) {
    const {
      tenantId,
      outletId,
      invoiceNumber: requestedInvoiceNumber,
      idempotencyKey,
      customerName,
      customerPhone,
      customerGstin,
      customerAddress,
      items,
      paymentMethod = "CASH",
      paymentStatus = "PAID",
      notes,
      terms,
      isDraft = false,
      userId,
    } = input;

    if (!items || items.length === 0) {
      throw new Error("Bulk sale must contain at least one inventory product.");
    }

    const rlsCtx: RlsContextParams = options?.rlsContext ?? {
      userId: userId || null,
      tenantId,
      outletId,
      accessMode: "tenant_member",
    };

    const result = await withOptionalRlsTransaction(
      rlsCtx,
      async (tx) => {
        const deterministicInvoice = requestedInvoiceNumber?.trim()
          ? requestedInvoiceNumber.trim()
          : idempotencyKey?.trim()
          ? `BS-KEY-${idempotencyKey.trim().slice(0, 48)}`
          : null;

        if (deterministicInvoice) {
          await acquireBulkSaleLock(tx, tenantId, deterministicInvoice);
          const existingSale = await tx.bulkSale.findFirst({
            where: { tenantId, invoiceNumber: deterministicInvoice },
            include: { items: true },
          });
          if (existingSale) {
            return existingSale;
          }
        }

        // Verify outlet belongs to tenant
        const outlet = await tx.outlet.findFirst({
          where: { id: outletId, tenantId },
          include: { tenant: { select: { timeZone: true } } },
        });
        if (!outlet) {
          throw new Error("Invalid outlet specified for tenant.");
        }

        // Load and validate all inventory items strictly scoped to tenantId
        const itemIds = Array.from(new Set(items.map((i) => String(i.inventoryItemId))));
        const dbItems = await tx.inventoryItem.findMany({
          where: { id: { in: itemIds }, tenantId },
        });
        const dbItemMap = new Map(dbItems.map((it) => [it.id, it]));

        if (dbItems.length !== itemIds.length) {
          throw new Error("One or more inventory items were not found or belong to another tenant.");
        }

        // Calculate line totals and verify stock availability
        let subtotalPaise = 0;
        let totalDiscountPaise = 0;
        let totalTaxPaise = 0;

        const preparedLineItems = items.map((line) => {
          const dbItem = dbItemMap.get(String(line.inventoryItemId))!;
          const unit = line.sellingUnit || dbItem.sellingUnit || dbItem.unit;
          const rawQty = Number(line.quantity);
          if (!Number.isFinite(rawQty) || rawQty <= 0) {
            throw new Error(`Invalid quantity for ${dbItem.name}: must be positive`);
          }
          const qty = rawQty;

          const baseQtyDeducted = convertToBaseUnit(qty, unit, {
            ...dbItem,
            baseUnit: dbItem.unit,
          });

          if (!isDraft && dbItem.currentStock < baseQtyDeducted) {
            throw new InsufficientStockError(
              dbItem.name,
              dbItem.currentStock,
              baseQtyDeducted,
              dbItem.unit,
              dbItem.id
            );
          }

          const rawUnitPrice = Number(line.unitPricePaise);
          if (!Number.isFinite(rawUnitPrice) || rawUnitPrice < 0) {
            throw new Error(`Invalid unitPricePaise for ${dbItem.name}`);
          }
          const unitPrice = Math.round(rawUnitPrice);
          const lineSubtotal = Math.round(qty * unitPrice);
          const discount = Math.min(lineSubtotal, Math.max(0, Number(line.discountPaise || 0)));
          const taxable = lineSubtotal - discount;
          const rawTaxRate = line.taxRateBps !== undefined ? Number(line.taxRateBps) : dbItem.taxRateBps || 0;
          if (!Number.isFinite(rawTaxRate) || rawTaxRate < 0 || rawTaxRate > 10000) {
            throw new Error(`Invalid taxRateBps for ${dbItem.name}`);
          }
          const taxRateBps = rawTaxRate;
          const taxAmount = Math.round((taxable * taxRateBps) / 10000);
          const lineTotal = taxable + taxAmount;

          subtotalPaise += lineSubtotal;
          totalDiscountPaise += discount;
          totalTaxPaise += taxAmount;

          return {
            inventoryItemId: dbItem.id,
            productName: dbItem.name,
            sku: dbItem.sku || null,
            quantity: qty,
            sellingUnit: unit,
            baseQuantityDeducted: baseQtyDeducted,
            unitPricePaise: unitPrice,
            discountPaise: discount,
            taxRateBps,
            taxPaise: taxAmount,
            totalPaise: lineTotal,
          };
        });

        const grandTotalPaise = subtotalPaise - totalDiscountPaise + totalTaxPaise;
        const invoiceNumber = deterministicInvoice || generateBulkSaleInvoiceNumber(outlet.tenant?.timeZone);
        const status = isDraft ? "DRAFT" : "CONFIRMED";

        // 1. Create BulkSale header
        const bulkSale = await tx.bulkSale.create({
          data: {
            tenantId,
            outletId,
            invoiceNumber,
            customerName: customerName?.trim() || "Walk-in Customer",
            customerPhone: customerPhone?.trim() || null,
            customerGstin: customerGstin?.trim() || null,
            customerAddress: customerAddress?.trim() || null,
            status,
            subtotalPaise,
            discountPaise: totalDiscountPaise,
            taxPaise: totalTaxPaise,
            totalPaise: grandTotalPaise,
            paymentMethod,
            paymentStatus,
            notes: notes?.trim() || null,
            terms: terms?.trim() || null,
            createdById: userId || null,
          },
        });

        // 2. Create BulkSale line items & deduct stock atomically
        for (const line of preparedLineItems) {
          await tx.bulkSaleItem.create({
            data: {
              bulkSaleId: bulkSale.id,
              ...line,
            },
          });

          if (!isDraft) {
            await recordStockMovement(tx, {
              tenantId,
              outletId,
              inventoryItemId: line.inventoryItemId,
              type: "BULK_SALE",
              quantity: -line.baseQuantityDeducted,
              reference: `Bulk Sale Invoice #${invoiceNumber}`,
              notes: `Customer: ${bulkSale.customerName}`,
              userId,
            });
          }
        }

        // 3. Audit Log
        await tx.auditLog.create({
          data: {
            tenantId,
            userId: userId || null,
            action: isDraft ? "BULK_SALE_DRAFT_CREATED" : "BULK_SALE_CONFIRMED",
            entity: "BulkSale",
            entityId: bulkSale.id,
            metadataJson: JSON.stringify({
              invoiceNumber,
              totalPaise: grandTotalPaise,
              customerName: bulkSale.customerName,
              itemCount: preparedLineItems.length,
            }),
          },
        });

        return bulkSale;
      },
      { tx: options?.tx }
    );

    appCache.delPrefix(`report_${tenantId}`);
    return result;
  }

  /**
   * Confirm an existing DRAFT bulk sale atomically and deduct stock without retry double-deduction.
   */
  static async confirmDraftSale(
    tenantId: string,
    bulkSaleId: string,
    userId?: string,
    options?: BulkSaleRlsOptions
  ) {
    const rlsCtx: RlsContextParams = options?.rlsContext ?? {
      userId: userId || null,
      tenantId,
      accessMode: "tenant_member",
    };

    const res = await withOptionalRlsTransaction(
      rlsCtx,
      async (tx) => {
        const sale = await tx.bulkSale.findFirst({
          where: { id: bulkSaleId, tenantId },
          include: { items: true },
        });
        if (!sale) throw new Error("Bulk sale not found.");

        const claimed = await tx.bulkSale.updateMany({
          where: { id: sale.id, tenantId, status: "DRAFT" },
          data: { status: "CONFIRMED" },
        });
        if (claimed.count === 0) {
          throw Object.assign(
            new Error(`Cannot confirm sale with status '${sale.status}'.`),
            { status: 409 }
          );
        }

        for (const item of sale.items) {
          await recordStockMovement(tx, {
            tenantId,
            outletId: sale.outletId,
            inventoryItemId: item.inventoryItemId,
            type: "BULK_SALE",
            quantity: -item.baseQuantityDeducted,
            reference: `Bulk Sale Invoice #${sale.invoiceNumber}`,
            notes: `Confirmed Draft: ${sale.customerName}`,
            userId,
          });
        }

        await tx.auditLog.create({
          data: {
            tenantId,
            userId: userId || null,
            action: "BULK_SALE_DRAFT_CONFIRMED",
            entity: "BulkSale",
            entityId: sale.id,
            metadataJson: JSON.stringify({ invoiceNumber: sale.invoiceNumber }),
          },
        });

        return await tx.bulkSale.findFirst({
          where: { id: sale.id, tenantId },
          include: { items: true },
        });
      },
      { tx: options?.tx }
    );

    appCache.delPrefix(`report_${tenantId}`);
    return res;
  }

  /**
   * Cancel or refund a bulk sale atomically, preventing duplicate reversal on retries.
   */
  static async cancelOrRefundSale(
    tenantId: string,
    bulkSaleId: string,
    action: "CANCELLED" | "REFUNDED",
    reason: string,
    userId?: string,
    options?: BulkSaleRlsOptions
  ) {
    const rlsCtx: RlsContextParams = options?.rlsContext ?? {
      userId: userId || null,
      tenantId,
      accessMode: "tenant_member",
    };

    const res = await withOptionalRlsTransaction(
      rlsCtx,
      async (tx) => {
        const sale = await tx.bulkSale.findFirst({
          where: { id: bulkSaleId, tenantId },
          include: { items: true },
        });
        if (!sale) throw new Error("Bulk sale not found.");
        if (sale.status === "CANCELLED" || sale.status === "REFUNDED") {
          throw Object.assign(
            new Error(`Sale is already marked as ${sale.status}.`),
            { status: 409 }
          );
        }

        const claimed = await tx.bulkSale.updateMany({
          where: {
            id: sale.id,
            tenantId,
            status: { in: ["DRAFT", "CONFIRMED"] },
          },
          data: {
            status: action,
            notes: sale.notes ? `${sale.notes}\n[${action}]: ${reason}` : `[${action}]: ${reason}`,
          },
        });
        if (claimed.count === 0) {
          throw Object.assign(new Error("Sale has already been cancelled or refunded."), { status: 409 });
        }

        const wasConfirmed = sale.status === "CONFIRMED";
        if (wasConfirmed) {
          for (const item of sale.items) {
            await recordStockMovement(tx, {
              tenantId,
              outletId: sale.outletId,
              inventoryItemId: item.inventoryItemId,
              type: "BULK_SALE_REFUND",
              quantity: item.baseQuantityDeducted,
              reference: `Reversal for #${sale.invoiceNumber}: ${reason}`,
              userId,
            });
          }
        }

        await tx.auditLog.create({
          data: {
            tenantId,
            userId: userId || null,
            action: `BULK_SALE_${action}`,
            entity: "BulkSale",
            entityId: sale.id,
            metadataJson: JSON.stringify({
              invoiceNumber: sale.invoiceNumber,
              reason,
              reversalCount: wasConfirmed ? sale.items.length : 0,
            }),
          },
        });

        return await tx.bulkSale.findFirst({
          where: { id: sale.id, tenantId },
          include: { items: true },
        });
      },
      { tx: options?.tx }
    );

    appCache.delPrefix(`report_${tenantId}`);
    return res;
  }

  /**
   * Query bulk sales history with pagination, filters, and outlet context.
   */
  static async listBulkSales(filter: BulkSaleFilter, options?: BulkSaleRlsOptions) {
    const { tenantId, outletId, status, startDate, endDate, timeZone, search, limit = 50, cursor } = filter;

    const where: any = { tenantId };
    if (outletId && outletId !== "ALL") where.outletId = outletId;
    if (status && status !== "ALL") where.status = status;

    if (startDate || endDate) {
      where.saleDate = {};
      if (startDate) where.saleDate.gte = parseFilterStart(startDate, timeZone);
      if (endDate) where.saleDate.lte = parseFilterEnd(endDate, timeZone);
    }

    if (search && search.trim()) {
      const q = search.trim();
      where.OR = [
        { invoiceNumber: { contains: q, mode: "insensitive" } },
        { customerName: { contains: q, mode: "insensitive" } },
        { customerPhone: { contains: q, mode: "insensitive" } },
      ];
    }

    return await withOptionalRlsTransaction(
      options?.rlsContext ?? { tenantId, outletId: outletId && outletId !== "ALL" ? outletId : null, accessMode: "tenant_member" },
      async (tx) => {
        return await tx.bulkSale.findMany({
          where,
          take: Math.min(limit, 100),
          ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
          include: {
            tenant: { select: { name: true, phone: true, address: true, settings: { select: { gstNumber: true } } } },
            outlet: { select: { id: true, name: true, address: true, city: true, phone: true } },
            items: {
              include: {
                inventoryItem: { select: { id: true, name: true, unit: true, sku: true } },
              },
            },
          },
          orderBy: { saleDate: "desc" },
        });
      },
      { tx: options?.tx }
    );
  }

  /**
   * Retrieve single bulk sale by ID or invoice number for rendering invoice.
   */
  static async getBulkSaleDetail(
    tenantId: string,
    identifier: string,
    options?: BulkSaleRlsOptions
  ) {
    return await withOptionalRlsTransaction(
      options?.rlsContext ?? { tenantId, accessMode: "tenant_member" },
      async (tx) => {
        return await tx.bulkSale.findFirst({
          where: {
            tenantId,
            OR: [{ id: identifier }, { invoiceNumber: identifier }],
          },
          include: {
            tenant: {
              select: {
                id: true,
                name: true,
                phone: true,
                email: true,
                address: true,
                city: true,
                state: true,
                pincode: true,
                settings: { select: { gstNumber: true } },
              },
            },
            outlet: {
              select: {
                id: true,
                name: true,
                address: true,
                city: true,
                phone: true,
              },
            },
            items: {
              include: {
                inventoryItem: true,
              },
            },
          },
        });
      },
      { tx: options?.tx }
    );
  }
}
