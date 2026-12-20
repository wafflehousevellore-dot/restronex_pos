/** Keys that identify internal tenancy scope and must never appear in a public payload. */
export const INTERNAL_SCOPE_KEYS = new Set(["tenantId", "outletId", "tableId"]);

/**
 * Returns a deep copy of `value` with every tenantId / outletId / tableId key removed, at any
 * depth (FRD-API-01). Used for public responses such as the guest QR menu, whose rows come
 * from Prisma `include` and would otherwise carry these columns. Dates are kept as-is so they
 * serialise exactly as before; other row ids (menu items, variants, add-on options) are kept.
 */
export function stripInternalScopeIds<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripInternalScopeIds(v)) as unknown as T;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (INTERNAL_SCOPE_KEYS.has(k)) continue;
      out[k] = stripInternalScopeIds(v);
    }
    return out as T;
  }
  return value;
}

/** Collects every key path in `value` whose key is an internal scope key (for tests). */
export function findInternalScopeKeys(value: unknown, path = "$"): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => findInternalScopeKeys(v, `${path}[${i}]`));
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
      INTERNAL_SCOPE_KEYS.has(k) ? [`${path}.${k}`] : findInternalScopeKeys(v, `${path}.${k}`)
    );
  }
  return [];
}
