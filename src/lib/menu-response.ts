/**
 * Normalises the `/api/menu` GET payload into a flat list of menu items.
 *
 * `/api/menu` returns `{ categories, cats, items, metrics }`. Older clients
 * expected `{ products }` or a bare array, so those shapes are still accepted.
 */
export function extractMenuItemsFromMenuResponse(payload: unknown): any[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  const p = payload as Record<string, unknown>;
  if (Array.isArray(p.items)) return p.items;
  if (Array.isArray(p.products)) return p.products;
  return [];
}
