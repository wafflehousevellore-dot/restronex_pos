import type { Prisma } from "@/generated/prisma/client";

/** Everything the POS needs to show and sell a dish; sold-out dishes are included and marked. */
export const POS_MENU_INCLUDE = {
  category: true,
  variants: { where: { isActive: true }, orderBy: { pricePaise: "asc" } },
  addonLinks: {
    where: { isActive: true },
    include: { addonGroup: { include: { options: { where: { isActive: true }, orderBy: { sortOrder: "asc" } } } } },
    orderBy: { sortOrder: "asc" },
  },
} satisfies Prisma.MenuItemInclude;

type MenuRow = Prisma.MenuItemGetPayload<{ include: typeof POS_MENU_INCLUDE }>;

export function readPosMenu(tx: Prisma.TransactionClient, tenantId: string): Promise<MenuRow[]> {
  return tx.menuItem.findMany({ where: { tenantId, isActive: true }, include: POS_MENU_INCLUDE, orderBy: { name: "asc" } });
}

export function toPosItems(menuItems: MenuRow[]) {
  return menuItems.flatMap((m) => {
    const card = {
      id: m.id,
      name: m.name,
      pricePaise: m.pricePaise,
      categoryId: m.categoryId,
      isVeg: m.isVeg,
      imageUrl: m.imageUrl,
      description: m.description,
      isSoldOut: m.isSoldOut,
      category: m.category ? { name: m.category.name } : undefined,
      addonLinks: m.addonLinks,
    };
    // Every size has its own card and price. The id format is read back in POSClient (VARIANT_SEPARATOR).
    return m.variants.length === 0
      ? [card]
      : m.variants.map((v) => ({
          ...card,
          id: `${m.id}::${v.id}`,
          name: `${m.name} (${v.name})`,
          baseName: m.name,
          variantName: v.name,
          pricePaise: v.pricePaise,
        }));
  });
}

export function toPosTables(tables: Prisma.TableGetPayload<object>[]) {
  return tables.map((t) => ({
    id: t.id,
    number: t.number,
    status: t.status,
    area: t.area,
    currentOrderId: t.currentOrderId,
    orderTotalPaise: t.orderTotalPaise,
    outletId: t.outletId,
  }));
}
