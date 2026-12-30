import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { authErrorResponse, requireStaffContext } from "@/lib/server-auth";
import { buildPaginationHeaders, parsePaginationParams } from "@/lib/pagination";

export const dynamic = "force-dynamic";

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
    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const { page, limit, skip } = parsePaginationParams(req.nextUrl.searchParams, {
      defaultLimit: 50,
      maxLimit: 100,
    });

    const { list, total } = await withRlsTransaction(rlsCtx, async (tx) => {
      const [rows, count] = await Promise.all([
        tx.supplier.findMany({
          where: { tenantId },
          include: {
            purchaseOrders: {
              select: { id: true, status: true, totalPaise: true, poNumber: true, createdAt: true },
              orderBy: { createdAt: "desc" },
              take: 10,
            },
            supplierPrices: {
              include: {
                inventoryItem: { select: { id: true, name: true, unit: true } },
              },
            },
          },
          orderBy: [{ name: "asc" }, { id: "asc" }],
          skip,
          take: limit,
        }),
        tx.supplier.count({ where: { tenantId } }),
      ]);
      return { list: rows, total: count };
    });

    return NextResponse.json(list, {
      headers: {
        ...buildPaginationHeaders({ page, limit, total }),
        "Cache-Control": "private, no-store",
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
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      permission: "inventory.manage",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;

    if (!body.name || !body.name.trim()) {
      return NextResponse.json({ error: "Supplier name is required" }, { status: 400 });
    }

    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const s = await withRlsTransaction(rlsCtx, async (tx) => {
      const created = await tx.supplier.create({
        data: {
          tenantId,
          name: body.name.trim(),
          phone: body.phone?.trim() || null,
          email: body.email?.trim() || null,
          address: body.address?.trim() || null,
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "SUPPLIER_CREATED",
          entity: "Supplier",
          entityId: created.id,
          metadataJson: JSON.stringify({ name: created.name, phone: created.phone, email: created.email }),
        },
      });

      return created;
    });

    return NextResponse.json({ ok: true, supplier: s });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { supplierId, name, phone, email, address } = body;

    if (!supplierId) return NextResponse.json({ error: "supplierId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      permission: "inventory.manage",
    });
    const tenantId = membership.tenantId;
    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const refreshed = await withRlsTransaction(rlsCtx, async (tx) => {
      const supplier = await tx.supplier.findFirst({
        where: { id: String(supplierId), tenantId },
      });
      if (!supplier) return null;

      const data: any = {};
      if (name) data.name = name.trim();
      if (phone !== undefined) data.phone = phone?.trim() || null;
      if (email !== undefined) data.email = email?.trim() || null;
      if (address !== undefined) data.address = address?.trim() || null;

      if (Object.keys(data).length > 0) {
        await tx.supplier.updateMany({
          where: { id: supplier.id, tenantId },
          data,
        });
      }

      return await tx.supplier.findFirst({ where: { id: supplier.id, tenantId } });
    });

    if (!refreshed) return NextResponse.json({ error: "Supplier not found" }, { status: 404 });
    return NextResponse.json({ ok: true, supplier: refreshed });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const supplierId = req.nextUrl.searchParams.get("supplierId");
    if (!supplierId) return NextResponse.json({ error: "supplierId required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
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
      const supplier = await tx.supplier.findFirst({
        where: { id: supplierId, tenantId },
        include: {
          purchaseOrders: {
            select: { id: true, status: true },
          },
          _count: {
            select: { inventoryItems: true, supplierPrices: true },
          },
        },
      });
      if (!supplier) throw httpError(404, "Supplier not found");

      const hasPendingPo = supplier.purchaseOrders.some((po) =>
        ["DRAFT", "SUBMITTED", "PARTIALLY_RECEIVED"].includes(po.status)
      );
      if (hasPendingPo) {
        throw httpError(400, "Cannot delete supplier with pending purchase orders.");
      }

      if (supplier.purchaseOrders.length > 0) {
        throw httpError(409, "Cannot delete supplier because historical purchase orders depend on it.");
      }

      if (supplier._count.inventoryItems > 0) {
        await tx.inventoryItem.updateMany({
          where: { supplierId: supplier.id, tenantId },
          data: { supplierId: null },
        });
      }

      await tx.supplier.deleteMany({ where: { id: supplier.id, tenantId } });
    });

    return NextResponse.json({ ok: true, deleted: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
