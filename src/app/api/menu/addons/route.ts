import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { appCache } from "@/lib/cache";
import {
  authErrorResponse,
  assertOutletOwnedByTenant,
  requireOutletAccess,
  requireStaffContext,
} from "@/lib/server-auth";

export const dynamic = "force-dynamic";

function httpError(status: number, message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const { user, membership } = await requireStaffContext({
      tenantId: searchParams.get("tenantId") || undefined,
      permission: "orders.view",
    });
    const tenantId = membership.tenantId;
    const menuItemId = searchParams.get("menuItemId");
    const outletId = searchParams.get("outletId");

    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: outletId || null,
      accessMode: "tenant_member",
    };

    const data = await withRlsTransaction(rlsCtx, async (tx) => {
      if (outletId) {
        await assertOutletOwnedByTenant(outletId, tenantId, { tx });
        await requireOutletAccess(membership, outletId, tx);
      }

      const groups = await tx.addonGroup.findMany({
        where: { tenantId, isActive: true },
        include: {
          options: {
            where: { isActive: true },
            orderBy: { sortOrder: "asc" },
          },
        },
        orderBy: { sortOrder: "asc" },
      });

      let assignedGroupIds: string[] = [];
      let productLinks: any[] = [];

      if (menuItemId) {
        productLinks = await tx.productAddonGroup.findMany({
          where: {
            tenantId,
            menuItemId,
            isActive: true,
            OR: [{ outletId: null }, ...(outletId ? [{ outletId }] : [])],
          },
          include: {
            addonGroup: {
              include: {
                options: {
                  where: { isActive: true },
                  orderBy: { sortOrder: "asc" },
                },
              },
            },
          },
          orderBy: { sortOrder: "asc" },
        });
        assignedGroupIds = productLinks.map((l) => l.addonGroupId);
      }

      return { groups, assignedGroupIds, productLinks };
    });

    return NextResponse.json(
      {
        ok: true,
        ...data,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err: any) {
    if (typeof err?.status === "number") return authErrorResponse(err);
    return NextResponse.json({ error: err?.message || "Failed to fetch addons" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const action = body.action || "create_group";
    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: body.outletId ? String(body.outletId) : null,
      accessMode: "tenant_member",
    };

    const verifyMenuItem = async (tx: any, mid: string) => {
      const mi = await tx.menuItem.findFirst({ where: { id: mid, tenantId }, select: { id: true } });
      if (!mi) throw httpError(403, "Forbidden: menuItem does not belong to organization");
    };
    const verifyGroups = async (tx: any, gids: string[]) => {
      if (gids.length === 0) return;
      const owned = await tx.addonGroup.findMany({
        where: { id: { in: gids }, tenantId },
        select: { id: true },
      });
      if (owned.length !== new Set(gids).size) {
        throw httpError(403, "Forbidden: addonGroup does not belong to organization");
      }
    };

    // 1. Sync all assigned groups for a product
    if (action === "set_product_groups") {
      const { menuItemId, addonGroupIds, outletId } = body;
      if (!menuItemId || !Array.isArray(addonGroupIds)) {
        return NextResponse.json({ error: "menuItemId and addonGroupIds array required" }, { status: 400 });
      }

      await withRlsTransaction(rlsCtx, async (tx) => {
        await verifyMenuItem(tx, String(menuItemId));
        await verifyGroups(tx, addonGroupIds.map(String));
        if (outletId) {
          await assertOutletOwnedByTenant(String(outletId), tenantId, { tx });
          await requireOutletAccess(membership, String(outletId), tx);
        }

        await tx.productAddonGroup.deleteMany({
          where: {
            tenantId,
            menuItemId: String(menuItemId),
            outletId: outletId ? String(outletId) : null,
          },
        });

        if (addonGroupIds.length > 0) {
          await tx.productAddonGroup.createMany({
            data: addonGroupIds.map((groupId: string, idx: number) => ({
              tenantId,
              menuItemId: String(menuItemId),
              addonGroupId: String(groupId),
              outletId: outletId ? String(outletId) : null,
              sortOrder: idx,
              isActive: true,
            })),
            skipDuplicates: true,
          });
        }
      });

      appCache.delPrefix(`menu_api_${tenantId}`);
      appCache.delPrefix(`qr_menu_${tenantId}`);
      return NextResponse.json({ ok: true, message: "Product add-on groups updated successfully" });
    }

    // 2. Link a single group to a product
    if (action === "link_product") {
      const { menuItemId, addonGroupId, outletId } = body;
      if (!menuItemId || !addonGroupId) {
        return NextResponse.json({ error: "menuItemId and addonGroupId required" }, { status: 400 });
      }

      const link = await withRlsTransaction(rlsCtx, async (tx) => {
        await verifyMenuItem(tx, String(menuItemId));
        await verifyGroups(tx, [String(addonGroupId)]);
        if (outletId) {
          await assertOutletOwnedByTenant(String(outletId), tenantId, { tx });
          await requireOutletAccess(membership, String(outletId), tx);
        }

        const existingLink = await tx.productAddonGroup.findFirst({
          where: {
            tenantId,
            menuItemId: String(menuItemId),
            addonGroupId: String(addonGroupId),
            outletId: outletId ? String(outletId) : null,
          },
        });
        return existingLink
          ? await tx.productAddonGroup.update({
              where: { id: existingLink.id },
              data: { isActive: true },
            })
          : await tx.productAddonGroup.create({
              data: {
                tenantId,
                menuItemId: String(menuItemId),
                addonGroupId: String(addonGroupId),
                outletId: outletId ? String(outletId) : null,
                isActive: true,
              },
            });
      });

      appCache.delPrefix(`menu_api_${tenantId}`);
      appCache.delPrefix(`qr_menu_${tenantId}`);
      return NextResponse.json({ ok: true, link });
    }

    // 3. Unlink a group from a product
    if (action === "unlink_product") {
      const { menuItemId, addonGroupId, outletId } = body;
      if (!menuItemId || !addonGroupId) {
        return NextResponse.json({ error: "menuItemId and addonGroupId required" }, { status: 400 });
      }

      await withRlsTransaction(rlsCtx, async (tx) => {
        if (outletId) {
          await assertOutletOwnedByTenant(String(outletId), tenantId, { tx });
          await requireOutletAccess(membership, String(outletId), tx);
        }
        await tx.productAddonGroup.deleteMany({
          where: {
            tenantId,
            menuItemId: String(menuItemId),
            addonGroupId: String(addonGroupId),
            outletId: outletId ? String(outletId) : null,
          },
        });
      });

      appCache.delPrefix(`menu_api_${tenantId}`);
      appCache.delPrefix(`qr_menu_${tenantId}`);
      return NextResponse.json({ ok: true });
    }

    // 4. Create a new AddonGroup with optional nested options and optional product link
    if (action === "create_group") {
      const {
        name,
        description,
        selectionType = "MULTIPLE",
        minSelections = 0,
        maxSelections = null,
        isRequired = false,
        options = [],
        menuItemId,
        outletId,
      } = body;

      if (!name?.trim()) {
        return NextResponse.json({ error: "Add-on group name is required" }, { status: 400 });
      }

      const group = await withRlsTransaction(rlsCtx, async (tx) => {
        if (menuItemId) await verifyMenuItem(tx, String(menuItemId));
        if (outletId) {
          await assertOutletOwnedByTenant(String(outletId), tenantId, { tx });
          await requireOutletAccess(membership, String(outletId), tx);
        }

        const createdGroup = await tx.addonGroup.create({
          data: {
            tenantId,
            name: name.trim(),
            description: description?.trim() || null,
            selectionType: selectionType === "SINGLE" ? "SINGLE" : "MULTIPLE",
            minSelections: Number(minSelections) || 0,
            maxSelections: maxSelections ? Number(maxSelections) : null,
            isRequired: Boolean(isRequired),
            isActive: true,
            options: {
              create: (options || []).map((opt: any, idx: number) => ({
                tenantId,
                name: opt.name.trim(),
                pricePaise: Math.max(0, Math.round(Number(opt.pricePaise ?? opt.price * 100) || 0)),
                isDefault: Boolean(opt.isDefault),
                isActive: opt.isActive !== false,
                sortOrder: idx,
              })),
            },
          },
          include: {
            options: true,
          },
        });

        if (menuItemId) {
          await tx.productAddonGroup.create({
            data: {
              tenantId,
              menuItemId: String(menuItemId),
              addonGroupId: createdGroup.id,
              outletId: outletId ? String(outletId) : null,
              isActive: true,
            },
          });
        }

        return createdGroup;
      });

      appCache.delPrefix(`menu_api_${tenantId}`);
      appCache.delPrefix(`qr_menu_${tenantId}`);
      return NextResponse.json({ ok: true, group });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err: any) {
    if (typeof err?.status === "number") return authErrorResponse(err);
    return NextResponse.json({ error: err?.message || "Operation failed" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json();
    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const { id, name, description, selectionType, minSelections, maxSelections, isRequired, isActive, options } = body;
    if (!id) return NextResponse.json({ error: "Group ID required" }, { status: 400 });

    const updated = await withRlsTransaction(rlsCtx, async (tx) => {
      const existingGroup = await tx.addonGroup.findFirst({
        where: { id: String(id), tenantId },
        include: { options: true },
      });
      if (!existingGroup) return null;

      await tx.addonGroup.updateMany({
        where: { id: existingGroup.id, tenantId },
        data: {
          name: name !== undefined ? name.trim() : existingGroup.name,
          description: description !== undefined ? description?.trim() || null : existingGroup.description,
          selectionType: selectionType !== undefined ? selectionType : existingGroup.selectionType,
          minSelections: minSelections !== undefined ? Number(minSelections) : existingGroup.minSelections,
          maxSelections: maxSelections !== undefined ? (maxSelections ? Number(maxSelections) : null) : existingGroup.maxSelections,
          isRequired: isRequired !== undefined ? Boolean(isRequired) : existingGroup.isRequired,
          isActive: isActive !== undefined ? Boolean(isActive) : existingGroup.isActive,
        },
      });

      if (Array.isArray(options)) {
        for (let idx = 0; idx < options.length; idx++) {
          const opt = options[idx];
          if (opt.delete && opt.id) {
            await tx.addonOption.deleteMany({
              where: { id: opt.id, addonGroupId: existingGroup.id, tenantId },
            });
          } else if (opt.id) {
            await tx.addonOption.updateMany({
              where: { id: opt.id, addonGroupId: existingGroup.id, tenantId },
              data: {
                name: opt.name?.trim() || undefined,
                pricePaise:
                  opt.pricePaise !== undefined
                    ? Math.max(0, Math.round(Number(opt.pricePaise)))
                    : opt.price !== undefined
                    ? Math.max(0, Math.round(Number(opt.price * 100)))
                    : undefined,
                isDefault: opt.isDefault !== undefined ? Boolean(opt.isDefault) : undefined,
                isActive: opt.isActive !== undefined ? Boolean(opt.isActive) : undefined,
                sortOrder: idx,
              },
            });
          } else if (opt.name?.trim()) {
            await tx.addonOption.create({
              data: {
                tenantId,
                addonGroupId: existingGroup.id,
                name: opt.name.trim(),
                pricePaise: Math.max(0, Math.round(Number(opt.pricePaise ?? opt.price * 100) || 0)),
                isDefault: Boolean(opt.isDefault),
                isActive: opt.isActive !== false,
                sortOrder: idx,
              },
            });
          }
        }
      }

      return tx.addonGroup.findFirst({
        where: { id: existingGroup.id, tenantId },
        include: { options: { orderBy: { sortOrder: "asc" } } },
      });
    });

    if (!updated) return NextResponse.json({ error: "Add-on group not found" }, { status: 404 });

    appCache.delPrefix(`menu_api_${tenantId}`);
    appCache.delPrefix(`qr_menu_${tenantId}`);

    return NextResponse.json({ ok: true, group: updated });
  } catch (err: any) {
    if (typeof err?.status === "number") return authErrorResponse(err);
    return NextResponse.json({ error: err?.message || "Update failed" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: searchParams.get("tenantId") || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const archived = await withRlsTransaction(rlsCtx, async (tx) => {
      return await tx.addonGroup.updateMany({
        where: { id, tenantId },
        data: { isActive: false },
      });
    });

    if (archived.count === 0) {
      return NextResponse.json({ error: "Add-on group not found" }, { status: 404 });
    }

    appCache.delPrefix(`menu_api_${tenantId}`);
    appCache.delPrefix(`qr_menu_${tenantId}`);

    return NextResponse.json({ ok: true, message: "Add-on group archived safely" });
  } catch (err: any) {
    if (typeof err?.status === "number") return authErrorResponse(err);
    return NextResponse.json({ error: err?.message || "Delete failed" }, { status: 500 });
  }
}
