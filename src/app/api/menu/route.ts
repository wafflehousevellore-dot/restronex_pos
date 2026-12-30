import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { appCache } from "@/lib/cache";
import { deleteTenantFile, STORAGE_BUCKETS } from "@/lib/supabase-storage";
import {
  assertOutletOwnedByTenant,
  authErrorResponse,
  requireOutletAccess,
  requireStaffContext,
} from "@/lib/server-auth";

export const dynamic = "force-dynamic";

function httpError(status: number, message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

export async function GET(req: NextRequest) {
  try {
    const { user, membership } = await requireStaffContext({
      tenantId: req.nextUrl.searchParams.get("tenantId") || undefined,
      permission: "orders.view",
    });
    const tenantId = membership.tenantId;
    const outletId = req.nextUrl.searchParams.get("outletId");
    const compact = req.nextUrl.searchParams.get("compact") === "1";
    const activeOnly = req.nextUrl.searchParams.get("activeOnly") === "1" || compact;
    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      outletId: outletId || null,
      accessMode: "tenant_member",
    };

    const { categories, items } = await withRlsTransaction(rlsCtx, async (tx) => {
      if (outletId) {
        await assertOutletOwnedByTenant(outletId, tenantId, { tx });
        await requireOutletAccess(membership, outletId, tx);
      }

      const catRows = await tx.menuCategory.findMany({
        where: { tenantId },
        include: {
          items: {
            ...(activeOnly ? { where: { isActive: true } } : {}),
            select: { id: true, name: true, pricePaise: true, isSoldOut: true, isActive: true },
          },
        },
        orderBy: { sortOrder: "asc" },
      });
      const itemRows = await tx.menuItem.findMany({
        where: { tenantId, ...(activeOnly ? { isActive: true } : {}) },
        include: {
          variants: {
            ...(compact ? { where: { isActive: true } } : {}),
            orderBy: { pricePaise: "asc" },
          },
          ...(!compact ? { modifiers: true } : {}),
          category: compact ? { select: { id: true, name: true } } : true,
          addonLinks: {
            where: {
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
          },
          ...(!compact
            ? {
                recipe: {
                  include: {
                    ingredients: {
                      include: { inventoryItem: true },
                    },
                  },
                },
              }
            : {}),
        },
        orderBy: { name: "asc" },
      });
      return { categories: catRows, items: itemRows };
    });

    const enrichedItems = items.map((it: any) => ({
      ...it,
      isAvailable: Boolean(it.isActive && !it.isSoldOut),
    }));

    const totalProducts = enrichedItems.length;
    let activeProducts = 0;
    let inactiveProducts = 0;
    let outOfStockProducts = 0;
    let productsWithModifiers = 0;
    let vegCount = 0;
    let nonVegCount = 0;

    enrichedItems.forEach((it: any) => {
      if (it.isActive) activeProducts++;
      else inactiveProducts++;

      if (it.isSoldOut) outOfStockProducts++;

      if ((it.addonLinks && it.addonLinks.length > 0) || (it.modifiers && it.modifiers.length > 0)) {
        productsWithModifiers++;
      }

      if (it.isVeg) vegCount++;
      else nonVegCount++;
    });

    const metrics = {
      totalProducts,
      activeProducts,
      inactiveProducts,
      outOfStockProducts,
      productsWithModifiers,
      categoriesCount: categories.length,
      vegCount,
      nonVegCount,
    };

    const menuData = {
      categories,
      items: enrichedItems,
      cats: categories,
      metrics,
    };

    return NextResponse.json(menuData, { headers: { "Cache-Control": "private, no-store" } });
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
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    // 1. Create Category
    if (body.type === "category") {
      if (!body.name?.trim()) {
        return NextResponse.json({ error: "Category name is required" }, { status: 400 });
      }

      const slug =
        body.slug?.trim() ||
        body.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + Math.random().toString(36).slice(2, 5);

      const cat = await withRlsTransaction(rlsCtx, async (tx) => {
        const created = await tx.menuCategory.create({
          data: {
            tenantId,
            name: body.name.trim(),
            slug,
            sortOrder: Number(body.sortOrder) || 0,
            isActive: body.isActive ?? true,
            imageUrl: body.imageUrl || null,
          },
        });

        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "MENU_CATEGORY_CREATED",
            entity: "MenuCategory",
            entityId: created.id,
            metadataJson: JSON.stringify({ name: created.name }),
          },
        });

        return created;
      });

      appCache.delPrefix(`menu_api_${tenantId}`);
      appCache.delPrefix(`qr_menu_${tenantId}`);
      return NextResponse.json(cat);
    }

    // 2. Create Menu Item
    if (body.type === "item") {
      if (!body.name?.trim()) {
        return NextResponse.json({ error: "Product name is required" }, { status: 400 });
      }
      if (!body.categoryId) {
        return NextResponse.json({ error: "Category selection is required" }, { status: 400 });
      }
      if (typeof body.pricePaise !== "number" || body.pricePaise < 0) {
        return NextResponse.json({ error: "Valid price is required" }, { status: 400 });
      }
      if (Array.isArray(body.variants)) {
        for (const v of body.variants) {
          if (Number(v.pricePaise) < 0) {
            return NextResponse.json({ error: "Variant price cannot be negative" }, { status: 400 });
          }
        }
      }

      const item = await withRlsTransaction(rlsCtx, async (tx) => {
        const ownedCat = await tx.menuCategory.findFirst({
          where: { id: String(body.categoryId), tenantId },
          select: { id: true },
        });
        if (!ownedCat) {
          throw httpError(403, "Category does not belong to organization");
        }

        if (body.taxConfigId) {
          const ownedTax = await tx.taxConfig.findFirst({
            where: { id: String(body.taxConfigId), tenantId },
            select: { id: true },
          });
          if (!ownedTax) {
            throw httpError(403, "Tax config does not belong to organization");
          }
        }

        const uniqueAddonGroupIds: string[] = Array.isArray(body.addonGroupIds)
          ? Array.from(new Set<string>(body.addonGroupIds.map(String)))
          : [];
        if (uniqueAddonGroupIds.length > 0) {
          const ownedGroups = await tx.addonGroup.findMany({
            where: { id: { in: uniqueAddonGroupIds }, tenantId },
            select: { id: true },
          });
          if (ownedGroups.length !== uniqueAddonGroupIds.length) {
            throw httpError(403, "Addon group does not belong to organization");
          }
        }

        if (body.sku && body.sku.trim()) {
          const existingSku = await tx.menuItem.findFirst({
            where: { tenantId, sku: body.sku.trim() },
          });
          if (existingSku) {
            throw httpError(400, `SKU '${body.sku.trim()}' is already in use by '${existingSku.name}'`);
          }
        }

        const created = await tx.menuItem.create({
          data: {
            tenantId,
            categoryId: ownedCat.id,
            name: body.name.trim(),
            pricePaise: body.pricePaise,
            isVeg: body.isVeg ?? true,
            description: body.description?.trim() || null,
            imageUrl: body.imageUrl || null,
            isSoldOut: body.isSoldOut ?? false,
            isActive: body.isActive ?? true,
            sku: body.sku?.trim() || null,
            prepTimeMin: Number(body.prepTimeMin) || 10,
            taxConfigId: body.taxConfigId ? String(body.taxConfigId) : null,
            ...(Array.isArray(body.variants) && body.variants.length > 0
              ? {
                  variants: {
                    create: body.variants.map((v: any) => ({
                      name: String(v.name).trim(),
                      pricePaise: Math.max(0, Number(v.pricePaise) || 0),
                      isActive: v.isActive ?? true,
                    })),
                  },
                }
              : {}),
            ...(uniqueAddonGroupIds.length > 0
              ? {
                  addonLinks: {
                    create: uniqueAddonGroupIds.map((gId: string, idx: number) => ({
                      tenantId,
                      addonGroupId: gId,
                      sortOrder: idx,
                      isActive: true,
                    })),
                  },
                }
              : {}),
          },
          include: {
            category: true,
            variants: true,
            modifiers: true,
            addonLinks: {
              include: {
                addonGroup: {
                  include: {
                    options: { where: { isActive: true }, orderBy: { sortOrder: "asc" } },
                  },
                },
              },
            },
          },
        });

        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "MENU_ITEM_CREATED",
            entity: "MenuItem",
            entityId: created.id,
            metadataJson: JSON.stringify({ name: created.name, pricePaise: created.pricePaise }),
          },
        });

        return created;
      });

      appCache.delPrefix(`menu_api_${tenantId}`);
      appCache.delPrefix(`qr_menu_${tenantId}`);
      return NextResponse.json(item);
    }

    return NextResponse.json({ error: "Invalid type" }, { status: 400 });
  } catch (err) {
    return authErrorResponse(err);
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
    const userId = user.id;
    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    // 1. Update Category
    if (body.type === "category") {
      if (!body.id) return NextResponse.json({ error: "Category ID required" }, { status: 400 });

      const updatedCat = await withRlsTransaction(rlsCtx, async (tx) => {
        const existingCat = await tx.menuCategory.findFirst({
          where: { id: String(body.id), tenantId },
        });
        if (!existingCat) return null;

        const updated = await tx.menuCategory.update({
          where: { id: existingCat.id },
          data: {
            name: body.name !== undefined ? body.name.trim() : existingCat.name,
            sortOrder: body.sortOrder !== undefined ? Number(body.sortOrder) : existingCat.sortOrder,
            isActive: body.isActive !== undefined ? Boolean(body.isActive) : existingCat.isActive,
            imageUrl: body.imageUrl !== undefined ? body.imageUrl : existingCat.imageUrl,
          },
        });

        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "MENU_CATEGORY_UPDATED",
            entity: "MenuCategory",
            entityId: updated.id,
            metadataJson: JSON.stringify({ name: updated.name }),
          },
        });

        return updated;
      });

      if (!updatedCat) return NextResponse.json({ error: "Category not found" }, { status: 404 });

      appCache.delPrefix(`menu_api_${tenantId}`);
      appCache.delPrefix(`qr_menu_${tenantId}`);
      return NextResponse.json(updatedCat);
    }

    // 2. Update Menu Item
    if (!body.id) {
      return NextResponse.json({ error: "Item ID required" }, { status: 400 });
    }

    if (Array.isArray(body.variants)) {
      for (const v of body.variants) {
        if (Number(v.pricePaise) < 0) {
          return NextResponse.json({ error: "Variant price cannot be negative" }, { status: 400 });
        }
      }
    }

    const { updatedItem, oldImageToDelete } = await withRlsTransaction(rlsCtx, async (tx) => {
      const existingItem = await tx.menuItem.findFirst({
        where: { id: String(body.id), tenantId },
      });
      if (!existingItem) {
        throw httpError(404, "Menu item not found");
      }

      if (body.sku && body.sku.trim() !== existingItem.sku) {
        const existingSku = await tx.menuItem.findFirst({
          where: { tenantId, sku: body.sku.trim(), id: { not: existingItem.id } },
        });
        if (existingSku) {
          throw httpError(400, `SKU '${body.sku.trim()}' is already in use by '${existingSku.name}'`);
        }
      }

      if (body.categoryId !== undefined && body.categoryId !== existingItem.categoryId) {
        const validCat = await tx.menuCategory.findFirst({
          where: { id: String(body.categoryId), tenantId },
          select: { id: true },
        });
        if (!validCat) {
          throw httpError(403, "Category does not belong to organization");
        }
      }

      if (
        body.taxConfigId !== undefined &&
        body.taxConfigId !== null &&
        body.taxConfigId !== existingItem.taxConfigId
      ) {
        const validTax = await tx.taxConfig.findFirst({
          where: { id: String(body.taxConfigId), tenantId },
          select: { id: true },
        });
        if (!validTax) {
          throw httpError(403, "Tax configuration does not belong to organization");
        }
      }

      if (Array.isArray(body.addonGroupIds)) {
        const uniqueGroupIds: string[] = Array.from(new Set<string>(body.addonGroupIds.map(String)));
        const validGroups =
          uniqueGroupIds.length > 0
            ? await tx.addonGroup.findMany({
                where: { tenantId, id: { in: uniqueGroupIds } },
                select: { id: true },
              })
            : [];
        if (validGroups.length !== uniqueGroupIds.length) {
          throw httpError(403, "Addon group does not belong to organization");
        }

        await tx.productAddonGroup.deleteMany({
          where: { tenantId, menuItemId: existingItem.id },
        });
        if (uniqueGroupIds.length > 0) {
          await tx.productAddonGroup.createMany({
            data: uniqueGroupIds.map((gId: string, idx: number) => ({
              tenantId,
              menuItemId: existingItem.id,
              addonGroupId: gId,
              sortOrder: idx,
              isActive: true,
            })),
            skipDuplicates: true,
          });
        }
      }

      if (Array.isArray(body.variants)) {
        await tx.menuVariant.deleteMany({ where: { itemId: existingItem.id } });
        if (body.variants.length > 0) {
          await tx.menuVariant.createMany({
            data: body.variants.map((v: any) => ({
              itemId: existingItem.id,
              name: String(v.name).trim(),
              pricePaise: Math.max(0, Number(v.pricePaise) || 0),
              isActive: v.isActive ?? true,
            })),
          });
        }
      }

      const saved = await tx.menuItem.update({
        where: { id: existingItem.id },
        data: {
          name: body.name !== undefined ? body.name.trim() : existingItem.name,
          pricePaise: body.pricePaise !== undefined ? Number(body.pricePaise) : existingItem.pricePaise,
          categoryId: body.categoryId !== undefined ? body.categoryId : existingItem.categoryId,
          isVeg: body.isVeg !== undefined ? Boolean(body.isVeg) : existingItem.isVeg,
          description: body.description !== undefined ? body.description?.trim() || null : existingItem.description,
          imageUrl: body.imageUrl !== undefined ? body.imageUrl : existingItem.imageUrl,
          isSoldOut: body.isSoldOut !== undefined ? Boolean(body.isSoldOut) : existingItem.isSoldOut,
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : existingItem.isActive,
          sku: body.sku !== undefined ? body.sku?.trim() || null : existingItem.sku,
          prepTimeMin: body.prepTimeMin !== undefined ? Number(body.prepTimeMin) : existingItem.prepTimeMin,
          taxConfigId: body.taxConfigId !== undefined ? body.taxConfigId : existingItem.taxConfigId,
        },
        include: {
          category: true,
          variants: true,
          modifiers: true,
          addonLinks: {
            include: {
              addonGroup: {
                include: {
                  options: { where: { isActive: true }, orderBy: { sortOrder: "asc" } },
                },
              },
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "MENU_ITEM_UPDATED",
          entity: "MenuItem",
          entityId: saved.id,
          metadataJson: JSON.stringify({ name: saved.name, pricePaise: saved.pricePaise }),
        },
      });

      const oldImg =
        existingItem.imageUrl &&
        body.imageUrl !== undefined &&
        existingItem.imageUrl !== body.imageUrl
          ? existingItem.imageUrl
          : null;

      return { updatedItem: saved, oldImageToDelete: oldImg };
    });

    // External storage cleanup outside transaction
    if (oldImageToDelete) {
      try {
        await deleteTenantFile(tenantId, oldImageToDelete, STORAGE_BUCKETS.PUBLIC_ASSETS);
      } catch (err: any) {
        console.warn("Notice: Old image cleanup during item update:", err?.message);
      }
    }

    appCache.delPrefix(`menu_api_${tenantId}`);
    appCache.delPrefix(`qr_menu_${tenantId}`);
    return NextResponse.json(updatedItem);
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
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

    const { action, itemIds, itemId } = body;

    if (
      action === "toggle_stock" ||
      (!action && (itemId || body.id) && (body.isSoldOut !== undefined || body.isAvailable !== undefined))
    ) {
      const targetId = String(itemId || body.id);
      const nextIsSoldOut =
        body.isSoldOut !== undefined ? Boolean(body.isSoldOut) : !Boolean(body.isAvailable);

      const updatedItem = await withRlsTransaction(rlsCtx, async (tx) => {
        const existing = await tx.menuItem.findFirst({
          where: { id: targetId, tenantId },
          select: { id: true, isActive: true },
        });
        if (!existing) return null;
        await tx.menuItem.updateMany({
          where: { id: existing.id, tenantId },
          data: { isSoldOut: nextIsSoldOut },
        });
        return {
          id: existing.id,
          isActive: existing.isActive,
          isSoldOut: nextIsSoldOut,
          isAvailable: Boolean(existing.isActive && !nextIsSoldOut),
        };
      });

      if (!updatedItem) {
        return NextResponse.json({ error: "Menu item not found" }, { status: 404 });
      }
      appCache.delPrefix(`menu_api_${tenantId}`);
      appCache.delPrefix(`qr_menu_${tenantId}`);
      return NextResponse.json({ success: true, item: updatedItem });
    }

    if (action === "bulk_stock") {
      if (!Array.isArray(itemIds) || itemIds.length === 0) {
        return NextResponse.json({ error: "itemIds array required" }, { status: 400 });
      }
      const isSoldOut = Boolean(body.isSoldOut);
      const count = await withRlsTransaction(rlsCtx, async (tx) => {
        const res = await tx.menuItem.updateMany({
          where: { id: { in: itemIds.map(String) }, tenantId },
          data: { isSoldOut },
        });
        return res.count;
      });
      appCache.delPrefix(`menu_api_${tenantId}`);
      appCache.delPrefix(`qr_menu_${tenantId}`);
      return NextResponse.json({ success: true, count });
    }

    if (action === "bulk_active") {
      if (!Array.isArray(itemIds) || itemIds.length === 0) {
        return NextResponse.json({ error: "itemIds array required" }, { status: 400 });
      }
      const isActive = Boolean(body.isActive);
      const count = await withRlsTransaction(rlsCtx, async (tx) => {
        const res = await tx.menuItem.updateMany({
          where: { id: { in: itemIds.map(String) }, tenantId },
          data: { isActive },
        });
        return res.count;
      });
      appCache.delPrefix(`menu_api_${tenantId}`);
      appCache.delPrefix(`qr_menu_${tenantId}`);
      return NextResponse.json({ success: true, count });
    }

    if (action === "bulk_category") {
      if (!Array.isArray(itemIds) || itemIds.length === 0 || !body.categoryId) {
        return NextResponse.json({ error: "itemIds and categoryId required" }, { status: 400 });
      }
      const count = await withRlsTransaction(rlsCtx, async (tx) => {
        const targetCat = await tx.menuCategory.findFirst({
          where: { id: String(body.categoryId), tenantId },
          select: { id: true },
        });
        if (!targetCat) {
          throw httpError(403, "Target category does not belong to organization");
        }
        const res = await tx.menuItem.updateMany({
          where: { id: { in: itemIds.map(String) }, tenantId },
          data: { categoryId: targetCat.id },
        });
        return res.count;
      });
      appCache.delPrefix(`menu_api_${tenantId}`);
      appCache.delPrefix(`qr_menu_${tenantId}`);
      return NextResponse.json({ success: true, count });
    }

    if (action === "bulk_price") {
      if (!Array.isArray(itemIds) || itemIds.length === 0) {
        return NextResponse.json({ error: "itemIds array required" }, { status: 400 });
      }
      const pct = Number(body.percentageChange) || 0;
      const flatPaise = Number(body.flatAmountPaise) || 0;

      const updatedCount = await withRlsTransaction(rlsCtx, async (tx) => {
        const items = await tx.menuItem.findMany({
          where: { id: { in: itemIds.map(String) }, tenantId },
        });

        for (const it of items) {
          let newPrice = it.pricePaise;
          if (pct !== 0) {
            newPrice = Math.max(0, Math.round(newPrice * (1 + pct / 100)));
          }
          if (flatPaise !== 0) {
            newPrice = Math.max(0, newPrice + flatPaise);
          }
          await tx.menuItem.updateMany({
            where: { id: it.id, tenantId },
            data: { pricePaise: newPrice },
          });
        }
        return items.length;
      });

      appCache.delPrefix(`menu_api_${tenantId}`);
      appCache.delPrefix(`qr_menu_${tenantId}`);
      return NextResponse.json({ success: true, count: updatedCount });
    }

    if (action === "duplicate_item") {
      if (!itemId) return NextResponse.json({ error: "itemId required" }, { status: 400 });

      const duplicate = await withRlsTransaction(rlsCtx, async (tx) => {
        const original = await tx.menuItem.findFirst({
          where: { id: String(itemId), tenantId },
          include: {
            variants: true,
            addonLinks: true,
          },
        });
        if (!original) {
          throw httpError(404, "Original item not found");
        }

        const linkGroupIds = Array.from(new Set(original.addonLinks.map((al) => al.addonGroupId)));
        const validGroups =
          linkGroupIds.length > 0
            ? await tx.addonGroup.findMany({
                where: { id: { in: linkGroupIds }, tenantId },
                select: { id: true },
              })
            : [];
        const validGroupSet = new Set(validGroups.map((g) => g.id));

        return await tx.menuItem.create({
          data: {
            tenantId,
            categoryId: original.categoryId,
            name: `${original.name} (Copy)`,
            pricePaise: original.pricePaise,
            isVeg: original.isVeg,
            description: original.description,
            imageUrl: original.imageUrl,
            isSoldOut: false,
            isActive: true,
            prepTimeMin: original.prepTimeMin,
            taxConfigId: original.taxConfigId,
            sku: original.sku ? `${original.sku}-COPY-${Math.random().toString(36).slice(2, 5)}` : null,
            variants: {
              create: original.variants.map((v) => ({
                name: v.name,
                pricePaise: v.pricePaise,
                isActive: v.isActive,
              })),
            },
            addonLinks: {
              create: original.addonLinks
                .filter((al) => validGroupSet.has(al.addonGroupId))
                .map((al) => ({
                  tenantId,
                  addonGroupId: al.addonGroupId,
                  sortOrder: al.sortOrder,
                  isActive: true,
                })),
            },
          },
          include: {
            category: true,
            variants: true,
            addonLinks: {
              include: {
                addonGroup: {
                  include: {
                    options: { where: { isActive: true }, orderBy: { sortOrder: "asc" } },
                  },
                },
              },
            },
          },
        });
      });

      appCache.delPrefix(`menu_api_${tenantId}`);
      appCache.delPrefix(`qr_menu_${tenantId}`);
      return NextResponse.json({ success: true, item: duplicate });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    const type = searchParams.get("type") || "item";
    if (!id) {
      return NextResponse.json({ error: "ID required" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: searchParams.get("tenantId") || undefined,
      roles: ["OWNER", "MANAGER", "HEAD_OFFICE"],
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    if (type === "category") {
      const reassignToCategoryId = searchParams.get("reassignToCategoryId");
      const imageUrlToDelete = await withRlsTransaction(rlsCtx, async (tx) => {
        const cat = await tx.menuCategory.findFirst({ where: { id, tenantId } });
        if (!cat) {
          throw httpError(404, "Category not found");
        }

        const productCount = await tx.menuItem.count({
          where: { categoryId: id, tenantId },
        });

        if (productCount > 0) {
          if (reassignToCategoryId) {
            const targetCat = await tx.menuCategory.findFirst({
              where: { id: reassignToCategoryId, tenantId },
              select: { id: true },
            });
            if (!targetCat) {
              throw httpError(403, "Target category does not belong to organization");
            }
            await tx.menuItem.updateMany({
              where: { categoryId: id, tenantId },
              data: { categoryId: targetCat.id },
            });
          } else {
            throw Object.assign(
              new Error(
                `Cannot delete category: ${productCount} products are assigned to it. Reassign or delete the products first.`
              ),
              { status: 409 }
            );
          }
        }

        await tx.menuCategory.deleteMany({ where: { id, tenantId } });
        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "MENU_CATEGORY_DELETED",
            entity: "MenuCategory",
            entityId: id,
          },
        });
        return cat.imageUrl;
      });

      if (imageUrlToDelete) {
        try {
          await deleteTenantFile(tenantId, imageUrlToDelete, STORAGE_BUCKETS.PUBLIC_ASSETS);
        } catch {}
      }

      appCache.delPrefix(`menu_api_${tenantId}`);
      appCache.delPrefix(`qr_menu_${tenantId}`);
      return NextResponse.json({ success: true });
    }

    const deleteResult = await withRlsTransaction(rlsCtx, async (tx) => {
      const existingItem = await tx.menuItem.findFirst({
        where: { id, tenantId },
      });
      if (!existingItem) {
        throw httpError(404, "Item not found");
      }

      const orderItemCount = await tx.orderItem.count({
        where: { menuItemId: id, order: { tenantId } },
      });

      if (orderItemCount > 0) {
        await tx.menuItem.updateMany({
          where: { id, tenantId },
          data: { isActive: false, isSoldOut: true },
        });
        await tx.productAddonGroup.updateMany({
          where: { menuItemId: id, tenantId },
          data: { isActive: false },
        });
        await tx.auditLog.create({
          data: {
            tenantId,
            userId,
            action: "MENU_ITEM_ARCHIVED",
            entity: "MenuItem",
            entityId: id,
            metadataJson: JSON.stringify({ name: existingItem.name, orderItemCount }),
          },
        });
        return { archived: true as const, imageUrlToDelete: null };
      }

      await tx.menuItem.deleteMany({ where: { id, tenantId } });
      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "MENU_ITEM_DELETED",
          entity: "MenuItem",
          entityId: id,
          metadataJson: JSON.stringify({ name: existingItem.name }),
        },
      });
      return { archived: false as const, imageUrlToDelete: existingItem.imageUrl };
    });

    if (deleteResult.imageUrlToDelete) {
      try {
        await deleteTenantFile(tenantId, deleteResult.imageUrlToDelete, STORAGE_BUCKETS.PUBLIC_ASSETS);
      } catch (err: any) {
        console.warn("Notice: Old image cleanup during item deletion:", err?.message);
      }
    }

    appCache.delPrefix(`menu_api_${tenantId}`);
    appCache.delPrefix(`qr_menu_${tenantId}`);
    return NextResponse.json({
      success: true,
      archived: deleteResult.archived,
      ...(deleteResult.archived
        ? { message: "Item had past orders, so it was archived and removed from active menus." }
        : {}),
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
