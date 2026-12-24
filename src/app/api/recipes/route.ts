import { NextRequest, NextResponse } from "next/server";
import { withRlsTransaction, type RlsContextParams } from "@/lib/rls-context";
import { authErrorResponse, requireStaffContext } from "@/lib/server-auth";

function httpError(status: number, message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const menuItemId = url.searchParams.get("menuItemId");
    const { user, membership } = await requireStaffContext({
      tenantId: url.searchParams.get("tenantId") || undefined,
      permission: "inventory.view",
    });
    const tenantId = membership.tenantId;
    const rlsCtx: RlsContextParams = {
      userId: user.id,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    if (!menuItemId) {
      const recipes = await withRlsTransaction(rlsCtx, async (tx) => {
        return await tx.recipe.findMany({
          where: { menuItem: { tenantId } },
          include: {
            menuItem: { select: { id: true, name: true, pricePaise: true, sku: true } },
            ingredients: {
              include: {
                inventoryItem: {
                  select: { id: true, name: true, unit: true, currentStock: true, costPerUnitPaise: true },
                },
              },
            },
          },
        });
      });

      const enriched = recipes.map((r) => {
        let recipeCostPaise = 0;
        r.ingredients.forEach((ing) => {
          const itemCost = ing.inventoryItem?.costPerUnitPaise || 0;
          recipeCostPaise += Math.round(ing.quantity * itemCost);
        });

        const sellingPricePaise = r.menuItem?.pricePaise || 0;
        const foodCostPct = sellingPricePaise > 0 ? Math.round((recipeCostPaise / sellingPricePaise) * 100) : 0;
        const grossMarginPct = Math.max(0, 100 - foodCostPct);

        return {
          ...r,
          recipeCostPaise,
          foodCostPct,
          grossMarginPct,
        };
      });

      return NextResponse.json(enriched);
    }

    const recipe = await withRlsTransaction(rlsCtx, async (tx) => {
      return await tx.recipe.findFirst({
        where: { menuItemId, menuItem: { tenantId } },
        include: {
          menuItem: { select: { id: true, tenantId: true, name: true, pricePaise: true, sku: true } },
          ingredients: {
            include: {
              inventoryItem: {
                select: { id: true, name: true, unit: true, currentStock: true, costPerUnitPaise: true },
              },
            },
          },
        },
      });
    });

    if (!recipe) return NextResponse.json(null);

    let recipeCostPaise = 0;
    recipe.ingredients.forEach((ing) => {
      const itemCost = ing.inventoryItem?.costPerUnitPaise || 0;
      recipeCostPaise += Math.round(ing.quantity * itemCost);
    });

    const sellingPricePaise = recipe.menuItem?.pricePaise || 0;
    const foodCostPct = sellingPricePaise > 0 ? Math.round((recipeCostPaise / sellingPricePaise) * 100) : 0;
    const grossMarginPct = Math.max(0, 100 - foodCostPct);

    return NextResponse.json({
      ...recipe,
      recipeCostPaise,
      foodCostPct,
      grossMarginPct,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { menuItemId, yieldQty = 1, ingredients = [] } = body;

    if (!menuItemId) {
      return NextResponse.json({ error: "menuItemId is required" }, { status: 400 });
    }

    const { user, membership } = await requireStaffContext({
      requireSubscription: true,
      tenantId: body.tenantId || undefined,
      permission: "inventory.manage",
    });
    const tenantId = membership.tenantId;
    const userId = user.id;
    const rlsCtx: RlsContextParams = {
      userId,
      clerkUserId: user.clerkUserId ?? null,
      tenantId,
      accessMode: "tenant_member",
    };

    const updated = await withRlsTransaction(rlsCtx, async (tx) => {
      const menuItem = await tx.menuItem.findFirst({
        where: { id: String(menuItemId), tenantId },
      });
      if (!menuItem) {
        throw httpError(403, "Menu item not found or does not belong to organization");
      }

      if (Array.isArray(ingredients) && ingredients.length > 0) {
        const requestedIngIds = Array.from(
          new Set(
            ingredients
              .map((ing: any) => ing?.inventoryItemId)
              .filter(Boolean)
              .map(String)
          )
        );
        if (requestedIngIds.length > 0) {
          const ownedIngs = await tx.inventoryItem.findMany({
            where: { id: { in: requestedIngIds }, tenantId },
            select: { id: true },
          });
          if (ownedIngs.length !== requestedIngIds.length) {
            throw httpError(403, "One or more ingredients do not belong to organization");
          }
        }
      }

      const recipe = await tx.recipe.upsert({
        where: { menuItemId: menuItem.id },
        create: {
          menuItemId: menuItem.id,
          yieldQty: Number(yieldQty) || 1,
        },
        update: {
          yieldQty: Number(yieldQty) || 1,
        },
      });

      await tx.recipeIngredient.deleteMany({
        where: { recipeId: recipe.id },
      });

      if (Array.isArray(ingredients) && ingredients.length > 0) {
        const validIngredients = ingredients
          .filter((ing: any) => ing.inventoryItemId && Number(ing.quantity) > 0)
          .map((ing: any) => ({
            recipeId: recipe.id,
            inventoryItemId: String(ing.inventoryItemId),
            quantity: Number(ing.quantity),
          }));

        if (validIngredients.length > 0) {
          await tx.recipeIngredient.createMany({
            data: validIngredients,
          });
        }
      }

      const refreshed = await tx.recipe.findFirst({
        where: { id: recipe.id, menuItem: { tenantId } },
        include: {
          menuItem: { select: { id: true, name: true, pricePaise: true } },
          ingredients: {
            include: {
              inventoryItem: {
                select: { id: true, name: true, unit: true, currentStock: true, costPerUnitPaise: true },
              },
            },
          },
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId,
          userId,
          action: "RECIPE_UPDATED",
          entity: "Recipe",
          entityId: recipe.id,
          metadataJson: JSON.stringify({
            menuItem: menuItem.name,
            ingredientsCount: Array.isArray(ingredients) ? ingredients.length : 0,
          }),
        },
      });

      return refreshed;
    });

    return NextResponse.json({ ok: true, recipe: updated });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const recipeId = req.nextUrl.searchParams.get("recipeId");
    if (!recipeId) return NextResponse.json({ error: "recipeId required" }, { status: 400 });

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

    const deleted = await withRlsTransaction(rlsCtx, async (tx) => {
      const recipe = await tx.recipe.findFirst({
        where: { id: recipeId, menuItem: { tenantId } },
        select: { id: true },
      });
      if (!recipe) return false;
      await tx.recipe.deleteMany({ where: { id: recipe.id } });
      return true;
    });

    if (!deleted) return NextResponse.json({ error: "Recipe not found" }, { status: 404 });
    return NextResponse.json({ ok: true, deleted: true });
  } catch (err) {
    return authErrorResponse(err);
  }
}
