/**
 * Bills parked with "Hold" in POS. They live only in this browser, so every read and write goes
 * through this file, under a key that names the restaurant and the outlet: one device can be used
 * by several restaurants, and a held bill carries a customer's name and phone number.
 *
 * The IDs must come from the server for the signed-in person, never from the browser.
 */
import type { HeldOrder } from "@/components/app/pos/POSHoldOrdersModal";

export interface HeldOrderScope {
  tenantId: string;
  outletId: string;
}

/** The key used before held bills were separated. Its entries do not say whose they are. */
export const LEGACY_HELD_ORDERS_KEY = "restronex_pos_held_orders";

const tenantPrefix = (tenantId: string) => `${LEGACY_HELD_ORDERS_KEY}:${encodeURIComponent(tenantId)}:`;

export const heldOrdersKey = ({ tenantId, outletId }: HeldOrderScope) =>
  tenantPrefix(tenantId) + encodeURIComponent(outletId);

/** null when the entry cannot be read as a list; the old shared key is then left exactly as it is. */
function readList(key: string): HeldOrder[] | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const isHeldOrder = (o: HeldOrder | null) => Boolean(o && typeof o.id === "string" && Array.isArray(o.cart));

export function readHeldOrders(scope: HeldOrderScope): HeldOrder[] {
  return scope.tenantId ? (readList(heldOrdersKey(scope)) ?? []).filter(isHeldOrder) : [];
}

/** Where a list that can no longer be read is kept, instead of being overwritten by the next bill. */
const DAMAGED_PREFIX = "restronex_pos_damaged_held_orders:";

/**
 * Entries this version cannot show are written back as they are, never dropped.
 * False when the browser refused to store it: the bill is then not held, so keep the cart.
 */
function update(scope: HeldOrderScope, change: (stored: HeldOrder[]) => HeldOrder[]): boolean {
  if (!scope.tenantId) return false;
  const key = heldOrdersKey(scope);
  try {
    const stored = readList(key);
    if (!stored) localStorage.setItem(`${DAMAGED_PREFIX}${key}:${Date.now()}`, localStorage.getItem(key) ?? "");
    localStorage.setItem(key, JSON.stringify(change(stored ?? [])));
    return true;
  } catch {
    return false;
  }
}

export function addHeldOrder(scope: HeldOrderScope, order: HeldOrder): boolean {
  return update(scope, (stored) => [...stored, order]);
}

export function removeHeldOrder(scope: HeldOrderScope, orderId: string): boolean {
  return update(scope, (stored) => stored.filter((o) => o?.id !== orderId));
}

/** Removes a bill and returns it. Null when another tab already took it, or it could not be removed. */
export function takeHeldOrder(scope: HeldOrderScope, orderId: string): HeldOrder | null {
  const order = readHeldOrders(scope).find((o) => o.id === orderId);
  return order && removeHeldOrder(scope, orderId) ? order : null;
}

/** Held bills of one restaurant on this device; all its outlets unless one is given. */
export function countHeldOrders(tenantId: string | null | undefined, outletId?: string): number {
  if (!tenantId) return 0;
  if (outletId) return readHeldOrders({ tenantId, outletId }).length;
  let count = 0;
  try {
    const prefix = tenantPrefix(tenantId);
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) count += (readList(key) ?? []).filter(isHeldOrder).length;
    }
  } catch {}
  return count;
}

/**
 * Moves bills from the old shared key to this restaurant, but only those whose contents prove it:
 * every item is on this restaurant's menu (item IDs are unique across restaurants), and the outlet
 * is known from the bill's table or because the restaurant has a single outlet.
 *
 * Everything else stays untouched under the old key. Returns how many were left there.
 */
export function claimLegacyHeldOrders(owner: {
  tenantId: string;
  menuItemIds: Iterable<string>;
  tables: Iterable<{ id: string; outletId?: string | null }>;
  /** Set only when the server says the restaurant has exactly one outlet. */
  soleOutletId?: string | null;
}): number {
  const legacy = readList(LEGACY_HELD_ORDERS_KEY);
  if (!legacy?.length) return 0;
  if (!owner.tenantId) return legacy.length;

  const menu = new Set(owner.menuItemIds);
  const tableOutlet = new Map(Array.from(owner.tables, (t) => [t.id, t.outletId]));

  const left = legacy.filter((order) => {
    if (!isHeldOrder(order) || order.cart.length === 0) return true;
    if (!order.cart.every((item) => menu.has(item?.menuItemId))) return true;
    const outletId = order.tableId ? tableOutlet.get(order.tableId) : owner.soleOutletId;
    if (!outletId) return true;
    const scope = { tenantId: owner.tenantId, outletId };
    // Already copied by an earlier visit that could not finish: do not add it twice
    const copy = JSON.stringify(order);
    if (readHeldOrders(scope).some((o) => JSON.stringify(o) === copy)) return false;
    return !addHeldOrder(scope, order);
  });

  if (left.length !== legacy.length) {
    try {
      if (left.length) localStorage.setItem(LEGACY_HELD_ORDERS_KEY, JSON.stringify(left));
      else localStorage.removeItem(LEGACY_HELD_ORDERS_KEY);
    } catch {}
  }
  return left.length;
}
