/**
 * Pure outlet-selection rules for settings panels (W-1).
 * `outlets` must be the list returned by GET /api/outlets, which is already
 * tenant- and role-scoped by RLS; this helper never invents or widens access.
 */
export interface SelectableOutlet {
  id?: string | number | null;
}

/** IDs the caller may actually select (non-empty, from the accessible list). */
export function accessibleOutletIds(outlets: SelectableOutlet[] | null | undefined): string[] {
  if (!Array.isArray(outlets)) return [];
  return outlets.map((o) => (o?.id != null ? String(o.id) : "")).filter(Boolean);
}

/**
 * Keep `current` only if it is in the accessible list; otherwise fall back to
 * the first accessible outlet, or "" when there is none.
 */
export function resolveOutletSelection(
  current: string | null | undefined,
  outlets: SelectableOutlet[] | null | undefined
): string {
  const ids = accessibleOutletIds(outlets);
  if (current && ids.includes(current)) return current;
  return ids[0] ?? "";
}
