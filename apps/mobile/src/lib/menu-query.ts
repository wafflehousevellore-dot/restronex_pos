import type { QueryClient } from "@tanstack/react-query";
import { API_ENDPOINTS } from "@restronex/api-contracts";
import type { MenuCategoryDTO, MenuItemDTO } from "@restronex/shared-types";
import type { RestroNexApiClient } from "./api-client";
import { getCachedJson, setCachedJson } from "./storage";
import { menuCacheKey } from "./session-scope";

export interface MenuPayload {
  categories?: MenuCategoryDTO[];
  items?: MenuItemDTO[];
}

interface ServerMenuItem extends MenuItemDTO {
  addonLinks?: Array<{ addonGroup?: { options?: Array<{ id: string; name: string; pricePaise: number }> } }>;
}

/** The server sends add-ons inside their groups; the POS screen lists them flat. */
function withAddons(menu: MenuPayload): MenuPayload {
  return {
    ...menu,
    items: menu.items?.map((item: ServerMenuItem) => ({
      ...item,
      addons:
        item.addons ??
        (item.addonLinks ?? []).flatMap((l) =>
          (l.addonGroup?.options ?? []).map(({ id, name, pricePaise }) => ({ id, name, pricePaise }))
        ),
    })),
  };
}

export const menuQueryKey = (userId: string | null, tenantId: string | null | undefined) =>
  ["menu", userId, tenantId] as const;

/**
 * Network-first menu fetch; the per-user + per-restaurant device cache is only the offline
 * fallback. Shared by the POS screen and the session-time prefetch so both use one cache entry.
 */
export function fetchMenu(
  api: RestroNexApiClient,
  userId: string | null,
  tenantId: string | null | undefined
): () => Promise<MenuPayload> {
  const storeKey = menuCacheKey(userId, tenantId);
  return async () => {
    try {
      const res = withAddons(await api.get<MenuPayload>(API_ENDPOINTS.menu));
      if (storeKey) await setCachedJson(storeKey, res);
      return res;
    } catch (err) {
      const cached = storeKey ? await getCachedJson<MenuPayload>(storeKey) : null;
      if (cached) return cached;
      throw err;
    }
  };
}

/**
 * Warms the POS menu as soon as the session is known, so the first tap on POS finds data in
 * memory instead of waiting on the network.
 *
 * Stale-while-revalidate and never cross-user: the on-device copy is keyed by signed-in user +
 * restaurant (see session-scope.ts) and is placed in the query cache as already-stale
 * (`updatedAt: 0`), so it is shown instantly but ALWAYS replaced by the server's answer.
 */
export async function prefetchMenu(
  qc: QueryClient,
  api: RestroNexApiClient,
  userId: string | null,
  tenantId: string | null | undefined
): Promise<void> {
  if (!userId || !tenantId) return;
  const key = menuQueryKey(userId, tenantId);
  if (!qc.getQueryData(key)) {
    const storeKey = menuCacheKey(userId, tenantId);
    const cached = storeKey ? await getCachedJson<MenuPayload>(storeKey) : null;
    if (cached && !qc.getQueryData(key)) qc.setQueryData(key, cached, { updatedAt: 0 });
  }
  await qc.prefetchQuery({ queryKey: key, queryFn: fetchMenu(api, userId, tenantId), staleTime: 15_000 });
}
