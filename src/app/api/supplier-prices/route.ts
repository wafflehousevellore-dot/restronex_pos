import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { authErrorResponse, requireStaffContext } from "@/lib/server-auth";

export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "inventory.view",
    });
    const tenantId = membership.tenantId;
    const itemId = req.nextUrl.searchParams.get("itemId");
    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const list = await withRlsTransaction(rlsCtx, async (tx) => {
      const where: any = { tenantId };
      if (itemId) where.inventoryItemId = itemId;
      return await tx.supplierPrice.findMany({
        where,
        include: { supplier: true, inventoryItem: true },
        orderBy: { pricePaise: "asc" },
      });
    });
    return NextResponse.json(list);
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
    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const sp = await withRlsTransaction(rlsCtx, async (tx) => {
      const inv = await tx.inventoryItem.findFirst({
        where: { id: String(body.inventoryItemId), tenantId },
        select: { id: true },
      });
      const sup = await tx.supplier.findFirst({
        where: { id: String(body.supplierId), tenantId },
        select: { id: true },
      });
      if (!inv || !sup) {
        return null;
      }

      const parsedPrice = Number(body.pricePaise);
      if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
        throw Object.assign(new Error("pricePaise must be a non-negative number"), { status: 400 });
      }
      const pricePaise = Math.round(parsedPrice);

      return await tx.supplierPrice.upsert({
        where: { inventoryItemId_supplierId: { inventoryItemId: inv.id, supplierId: sup.id } },
        create: { tenantId, inventoryItemId: inv.id, supplierId: sup.id, pricePaise },
        update: { pricePaise },
      });
    });

    if (!sp) {
      return NextResponse.json(
        { error: "Inventory item or supplier does not belong to organization" },
        { status: 403 }
      );
    }
    return NextResponse.json(sp);
  } catch (err) {
    return authErrorResponse(err);
  }
}
