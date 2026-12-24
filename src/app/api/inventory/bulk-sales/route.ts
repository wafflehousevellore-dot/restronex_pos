import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { BulkSalesService } from "@/lib/inventory/bulk-sales-service";
import {
  authErrorResponse,
  getTenantOutletScope,
  requireOutletAccess,
  requireStaffContext,
} from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "inventory.view",
    });
    const tenantId = membership.tenantId;
    const reqOutletId = req.nextUrl.searchParams.get("outletId");
    const id = req.nextUrl.searchParams.get("id");
    const invoiceNumber = req.nextUrl.searchParams.get("invoiceNumber");

    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: reqOutletId && reqOutletId !== "ALL" ? reqOutletId : null,
      accessMode: "tenant_member",
    };

    if (id || invoiceNumber) {
      const sale = await withRlsTransaction(rlsCtx, async (tx) => {
        const found = await BulkSalesService.getBulkSaleDetail(tenantId, (id || invoiceNumber)!, { tx });
        if (!found) return null;
        if (found.outletId) {
          await requireOutletAccess(membership, found.outletId, tx);
        }
        return found;
      });
      if (!sale) {
        return NextResponse.json({ error: "Bulk sale record not found" }, { status: 404 });
      }
      return NextResponse.json(sale);
    }

    const status = req.nextUrl.searchParams.get("status") || undefined;
    const search = req.nextUrl.searchParams.get("search") || undefined;
    const startDate = req.nextUrl.searchParams.get("startDate") || undefined;
    const endDate = req.nextUrl.searchParams.get("endDate") || undefined;
    const rawLimit = parseInt(req.nextUrl.searchParams.get("limit") || "50", 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 50;
    const cursor = req.nextUrl.searchParams.get("cursor") || undefined;

    const filteredSales = await withRlsTransaction(rlsCtx, async (tx) => {
      const allowedOutlets = await getTenantOutletScope(membership, reqOutletId, tx);
      const sales = await BulkSalesService.listBulkSales(
        {
          tenantId,
          outletId:
            reqOutletId && reqOutletId !== "ALL"
              ? reqOutletId
              : allowedOutlets.length === 1
              ? allowedOutlets[0]
              : undefined,
          status,
          search,
          startDate,
          endDate,
          timeZone: membership.tenant.timeZone,
          limit,
          cursor,
        },
        { tx }
      );
      const allowedSet = new Set(allowedOutlets);
      return Array.isArray(sales)
        ? sales.filter((s: any) => !s.outletId || allowedSet.has(s.outletId))
        : sales;
    });

    return NextResponse.json(filteredSales);
  } catch (err: any) {
    if (typeof err?.status === "number") return authErrorResponse(err);
    console.error("[BulkSales GET Error]:", err);
    return NextResponse.json({ error: err.message || "Failed to load bulk sales" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rawOutletId = typeof body.outletId === "string" ? body.outletId.trim() : "";
    if (!rawOutletId || rawOutletId === "ALL") {
      return NextResponse.json(
        { error: "Please select a valid outlet for this bulk sale." },
        { status: 400 }
      );
    }
    // FRD-SUB-01: a wholesale sale is a sale; it needs an active subscription like POS orders.
    const { user, membership } = await requireStaffContext({
      tenantId: body.tenantId || undefined,
      outletId: rawOutletId,
      permission: "inventory.manage",
      requireSubscription: true,
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    const rlsContext: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: body.outletId ? String(body.outletId) : null,
      accessMode: "tenant_member",
    };

    const sale = await BulkSalesService.createBulkSale(
      {
        tenantId,
        outletId: body.outletId,
        invoiceNumber: body.invoiceNumber,
        idempotencyKey: body.idempotencyKey,
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        customerGstin: body.customerGstin,
        customerAddress: body.customerAddress,
        items: body.items,
        paymentMethod: body.paymentMethod,
        paymentStatus: body.paymentStatus,
        notes: body.notes,
        terms: body.terms,
        isDraft: Boolean(body.isDraft),
        userId,
      },
      { rlsContext }
    );

    return NextResponse.json({
      ok: true,
      bulkSale: sale,
      invoiceNumber: sale.invoiceNumber,
    });
  } catch (err: any) {
    if (typeof err?.status === "number") return authErrorResponse(err);
    console.error("[BulkSales POST Error]:", err);
    const isClientError =
      err.name === "InsufficientStockError" ||
      err.message?.includes("Insufficient") ||
      err.message?.includes("not found");
    return NextResponse.json(
      { error: err.message || "Failed to create bulk sale" },
      { status: isClientError ? 400 : 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { bulkSaleId, action, reason } = body;

    if (!bulkSaleId) {
      return NextResponse.json({ error: "bulkSaleId is required" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      permission: action === "CANCEL" || action === "REFUND" ? "pos.refund" : "inventory.manage",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const result = await withRlsTransaction(rlsCtx, async (tx) => {
      const existing = await tx.bulkSale.findFirst({
        where: { id: String(bulkSaleId), tenantId },
      });
      if (!existing) {
        throw Object.assign(new Error("Bulk sale not found"), { status: 404 });
      }
      if (existing.outletId) {
        await requireOutletAccess(membership, existing.outletId, tx);
      }

      if (action === "CONFIRM_DRAFT") {
        const updated = await BulkSalesService.confirmDraftSale(tenantId, existing.id, userId, { tx });
        return { ok: true, bulkSale: updated };
      }

      if (action === "CANCEL" || action === "REFUND") {
        const statusTarget = action === "CANCEL" ? "CANCELLED" : "REFUNDED";
        const updated = await BulkSalesService.cancelOrRefundSale(
          tenantId,
          existing.id,
          statusTarget,
          reason || "Reversal requested by cashier",
          userId,
          { tx }
        );
        return { ok: true, bulkSale: updated };
      }

      if (action === "UPDATE_PAYMENT") {
        if (existing.status === "CANCELLED" || existing.status === "REFUNDED") {
          throw Object.assign(new Error("Cannot update payment on a cancelled or refunded bulk sale"), { status: 409 });
        }
        await tx.bulkSale.updateMany({
          where: { id: existing.id, tenantId },
          data: {
            paymentStatus: body.paymentStatus || existing.paymentStatus,
            paymentMethod: body.paymentMethod || existing.paymentMethod,
          },
        });
        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "BULK_SALE_PAYMENT_UPDATED",
            entity: "BulkSale",
            entityId: existing.id,
            metadataJson: JSON.stringify({
              invoiceNumber: existing.invoiceNumber,
              paymentStatus: body.paymentStatus || existing.paymentStatus,
              paymentMethod: body.paymentMethod || existing.paymentMethod,
            }),
          },
        });
        const refreshed = await tx.bulkSale.findFirst({
          where: { id: existing.id, tenantId },
        });
        return { ok: true, bulkSale: refreshed };
      }

      throw Object.assign(new Error("Unknown action"), { status: 400 });
    });

    return NextResponse.json(result);
  } catch (err: any) {
    if (typeof err?.status === "number") return authErrorResponse(err);
    console.error("[BulkSales PATCH Error]:", err);
    return NextResponse.json(
      { error: err.message || "Failed to update bulk sale" },
      { status: err?.status || 500 }
    );
  }
}
