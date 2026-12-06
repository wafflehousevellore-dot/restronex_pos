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
    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const code = req.nextUrl.searchParams.get("code")?.trim();
    if (!code) {
      return NextResponse.json({ error: "Barcode or SKU query required" }, { status: 400 });
    }

    const item = await withRlsTransaction(rlsCtx, async (tx) => {
      // 1. Exact match on barcode or sku
      let found = await tx.inventoryItem.findFirst({
        where: {
          tenantId,
          OR: [{ barcode: code }, { sku: code }],
        },
        include: {
          supplier: { select: { id: true, name: true } },
        },
      });

      // 2. Fallback to name search if no exact barcode match
      if (!found) {
        found = await tx.inventoryItem.findFirst({
          where: {
            tenantId,
            name: { equals: code, mode: "insensitive" },
          },
          include: {
            supplier: { select: { id: true, name: true } },
          },
        });
      }
      return found;
    });

    if (!item) {
      return NextResponse.json({ found: false, code }, { status: 404 });
    }

    return NextResponse.json({
      found: true,
      item,
    });
  } catch (err: any) {
    if (err?.statusCode === 401 || err?.statusCode === 403 || typeof err?.status === "number") {
      return authErrorResponse(err);
    }
    return NextResponse.json({ error: err.message || "Lookup failed" }, { status: 500 });
  }
}
