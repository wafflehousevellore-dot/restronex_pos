import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * Per-user scoping for data the app keeps on the device.
 *
 * Several people can share one counter phone. Anything cached for the signed-in user
 * (menu, unsent POS cart, React Query cache) must never be shown to the next user, and
 * offline actions queued by one user must never be replayed with another user's session.
 */

let currentUserId: string | null = null;

export function setSessionScopeUser(userId: string | null): void {
  currentUserId = userId;
}

export function getSessionScopeUser(): string | null {
  return currentUserId;
}

const MENU_CACHE_PREFIX = "restronex_menu_cache_v2";
const POS_DRAFT_PREFIX = "restronex_pos_draft_v2";

/** Pre-Phase-9 keys that were shared by every user on the device. */
export const LEGACY_UNSCOPED_KEYS = ["restronex_menu_cache_v1", "restronex_pos_draft_v1"] as const;

export function menuCacheKey(userId: string | null, tenantId: string | null | undefined): string | null {
  if (!userId || !tenantId) return null;
  return `${MENU_CACHE_PREFIX}:${userId}:${tenantId}`;
}

export function posDraftKey(userId: string | null, tenantId: string | null | undefined): string | null {
  if (!userId || !tenantId) return null;
  return `${POS_DRAFT_PREFIX}:${userId}:${tenantId}`;
}

export function isUserScopedKey(key: string): boolean {
  return (
    key.startsWith(`${MENU_CACHE_PREFIX}:`) ||
    key.startsWith(`${POS_DRAFT_PREFIX}:`) ||
    (LEGACY_UNSCOPED_KEYS as readonly string[]).includes(key)
  );
}

/**
 * Removes every per-user cache from device storage. The offline queue is NOT removed:
 * its items are owned by a user and only ever replayed for that user (see offline-queue.ts).
 */
export async function clearUserScopedStorage(): Promise<number> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const doomed = keys.filter(isUserScopedKey);
    if (doomed.length > 0) await AsyncStorage.multiRemove(doomed);
    return doomed.length;
  } catch {
    return 0;
  }
}
