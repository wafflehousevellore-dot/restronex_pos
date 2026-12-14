import type { ThemeMode } from "./tokens";

export const USER_PREFERENCES_ENDPOINT = "/api/user/preferences";

export type ThemePreference = ThemeMode | "system";
export type ServerAppearanceMode = "LIGHT" | "DARK" | "SYSTEM";

export interface ThemeSyncApiClient {
  get<T>(path: string): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
}

export interface ThemeStorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export const THEME_STORAGE_KEY = "restronex-theme";
export const THEME_META_STORAGE_KEY = "restronex-theme-updated-at";

export function parseLocalThemePreference(raw: string | null | undefined): ThemePreference | null {
  if (raw === "light" || raw === "dark" || raw === "system") return raw;
  return null;
}

export function resolveThemeMode(
  preference: ThemePreference | null,
  systemScheme: string | null | undefined
): ThemeMode {
  if (preference === "light" || preference === "dark") return preference;
  return systemScheme === "dark" ? "dark" : "light";
}

export function toServerAppearanceMode(pref: ThemePreference): ServerAppearanceMode {
  if (pref === "dark") return "DARK";
  if (pref === "system") return "SYSTEM";
  return "LIGHT";
}

export function fromServerAppearanceMode(mode: unknown): ThemePreference | null {
  if (mode === "LIGHT") return "light";
  if (mode === "DARK") return "dark";
  if (mode === "SYSTEM") return "system";
  return null;
}

export interface ParsedServerTheme {
  mode: ThemePreference;
  updatedAtMs: number;
}

export function parseServerThemeResponse(payload: unknown): ParsedServerTheme | null {
  if (!payload || typeof payload !== "object") return null;
  const prefs = (payload as { preferences?: unknown }).preferences;
  if (!prefs || typeof prefs !== "object") return null;
  const mode = fromServerAppearanceMode((prefs as { mode?: unknown }).mode);
  if (!mode) return null;
  const rawUpdatedAt = (prefs as { updatedAt?: unknown }).updatedAt;
  const parsedTs = typeof rawUpdatedAt === "string" ? Date.parse(rawUpdatedAt) : NaN;
  return {
    mode,
    updatedAtMs: Number.isFinite(parsedTs) ? parsedTs : 0,
  };
}

export interface ThemeSyncState {
  preference: ThemePreference | null;
  updatedAtMs: number;
  selectionSeq: number;
  inFlightSync: Promise<boolean> | null;
}

export function createThemeSyncController(
  storage: ThemeStorageAdapter,
  onPreferenceChange: (next: ThemePreference | null) => void
) {
  const state: ThemeSyncState = {
    preference: null,
    updatedAtMs: 0,
    selectionSeq: 0,
    inFlightSync: null,
  };

  async function hydrateFromStorage(): Promise<ThemePreference | null> {
    const startSeq = state.selectionSeq;
    try {
      const [rawPref, rawTs] = await Promise.all([
        storage.getItem(THEME_STORAGE_KEY),
        storage.getItem(THEME_META_STORAGE_KEY).catch(() => null),
      ]);
      if (state.selectionSeq !== startSeq) {
        return state.preference;
      }
      const parsed = parseLocalThemePreference(rawPref);
      const parsedTs = rawTs ? Number(rawTs) : 0;
      if (parsed) {
        state.preference = parsed;
        if (Number.isFinite(parsedTs) && parsedTs > 0) {
          state.updatedAtMs = parsedTs;
        }
        onPreferenceChange(parsed);
      }
      return parsed;
    } catch {
      return state.preference;
    }
  }

  async function selectPreference(
    next: ThemePreference,
    api?: ThemeSyncApiClient | null,
    nowMs: number = Date.now()
  ): Promise<void> {
    state.selectionSeq += 1;
    state.preference = next;
    state.updatedAtMs = nowMs;
    onPreferenceChange(next);

    await Promise.all([
      storage.setItem(THEME_STORAGE_KEY, next).catch(() => {}),
      storage.setItem(THEME_META_STORAGE_KEY, String(nowMs)).catch(() => {}),
    ]);

    if (!api) return;
    try {
      const res = await api.patch<unknown>(USER_PREFERENCES_ENDPOINT, {
        mode: toServerAppearanceMode(next),
      });
      const parsed = parseServerThemeResponse(res);
      if (parsed && parsed.updatedAtMs > state.updatedAtMs) {
        state.updatedAtMs = parsed.updatedAtMs;
        await storage.setItem(THEME_META_STORAGE_KEY, String(parsed.updatedAtMs)).catch(() => {});
      }
    } catch {
      // Non-blocking: local preference stays preserved across 401/network errors
    }
  }

  async function syncFromServer(api?: ThemeSyncApiClient | null): Promise<boolean> {
    if (!api) return false;
    if (state.inFlightSync) {
      return state.inFlightSync;
    }

    const startSeq = state.selectionSeq;
    const job = (async () => {
      try {
        const res = await api.get<unknown>(USER_PREFERENCES_ENDPOINT);
        const remote = parseServerThemeResponse(res);
        if (!remote) return false;

        // Discard stale response if user changed theme while request was in flight
        if (state.selectionSeq !== startSeq) return false;

        // Do not overwrite newer local preference with an older/default server preference
        if (
          state.preference !== null &&
          state.updatedAtMs > 0 &&
          (remote.updatedAtMs === 0 || remote.updatedAtMs < state.updatedAtMs)
        ) {
          return false;
        }

        if (state.preference === remote.mode && remote.updatedAtMs <= state.updatedAtMs) {
          return true;
        }

        state.preference = remote.mode;
        state.updatedAtMs = remote.updatedAtMs > 0 ? remote.updatedAtMs : state.updatedAtMs;
        onPreferenceChange(remote.mode);

        await Promise.all([
          storage.setItem(THEME_STORAGE_KEY, remote.mode).catch(() => {}),
          remote.updatedAtMs > 0
            ? storage.setItem(THEME_META_STORAGE_KEY, String(remote.updatedAtMs)).catch(() => {})
            : Promise.resolve(),
        ]);
        return true;
      } catch {
        // Non-blocking on 401, 404, 500, or network failure
        return false;
      } finally {
        state.inFlightSync = null;
      }
    })();

    state.inFlightSync = job;
    return job;
  }

  return {
    getState: () => ({ ...state }),
    hydrateFromStorage,
    selectPreference,
    syncFromServer,
  };
}
