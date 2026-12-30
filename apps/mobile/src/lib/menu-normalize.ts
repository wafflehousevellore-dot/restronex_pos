import type { MenuCategoryDTO, MenuItemDTO } from "@restronex/shared-types";

export interface MenuPayload {
  categories?: MenuCategoryDTO[];
  items?: MenuItemDTO[];
}

export interface ServerMenuItem extends MenuItemDTO {
  addonLinks?: Array<{ addonGroup?: { options?: Array<{ id: string; name: string; pricePaise: number }> } }>;
}

/**
 * The server sends add-ons inside their groups; the POS screen lists them flat,
 * hides archived items (`isActive === false`), and normalizes `isAvailable`.
 */
export function withAddons(menu: MenuPayload): MenuPayload {
  return {
    ...menu,
    items: (menu.items ?? [])
      .filter((item: ServerMenuItem) => item.isActive !== false)
      .map((item: ServerMenuItem) => ({
        ...item,
        isAvailable:
          item.isActive !== false && item.isSoldOut !== true && item.isAvailable !== false,
        addons:
          item.addons ??
          (item.addonLinks ?? []).flatMap((l) =>
            (l.addonGroup?.options ?? []).map(({ id, name, pricePaise }) => ({ id, name, pricePaise }))
          ),
      })),
  };
}
