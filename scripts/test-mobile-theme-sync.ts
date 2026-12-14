import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createThemeSyncController,
  resolveThemeMode,
  THEME_STORAGE_KEY,
  type ThemePreference,
  type ThemeStorageAdapter,
  type ThemeSyncApiClient,
} from "../apps/mobile/src/theme/theme-sync";

function createMemoryStorage(initial: Record<string, string> = {}): ThemeStorageAdapter & { dump: () => Record<string, string> } {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    async getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    async setItem(key: string, value: string) {
      map.set(key, value);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

async function run() {
  let passed = 0;

  // 1. Server preference updates local theme & persists to storage
  {
    const storage = createMemoryStorage();
    let active: ThemePreference | null = null;
    const ctrl = createThemeSyncController(storage, (next) => {
      active = next;
    });
    const api: ThemeSyncApiClient = {
      async get<T>() {
        return {
          userId: "usr_1",
          preferences: { mode: "DARK", updatedAt: "2026-12-15T10:00:00.000Z" },
        } as T;
      },
      async patch<T>() {
        return {} as T;
      },
    };
    const ok = await ctrl.syncFromServer(api);
    assert.equal(ok, true);
    assert.equal(active, "dark");
    assert.equal(storage.dump()[THEME_STORAGE_KEY], "dark");
    assert.equal(resolveThemeMode(active, "light"), "dark");
    console.log("PASS 1: Server preference updates local theme & storage");
    passed++;
  }

  // 2. Local theme survives simulated app restart
  {
    const persisted: Record<string, string> = {};
    const storage1 = createMemoryStorage(persisted);
    const ctrl1 = createThemeSyncController(storage1, () => {});
    await ctrl1.selectPreference("dark", null, 1_700_000_000_000);
    Object.assign(persisted, storage1.dump());

    // Simulate restart with fresh controller + storage snapshot
    const storage2 = createMemoryStorage(persisted);
    let restarted: ThemePreference | null = null;
    const ctrl2 = createThemeSyncController(storage2, (next) => {
      restarted = next;
    });
    const hydrated = await ctrl2.hydrateFromStorage();
    assert.equal(hydrated, "dark");
    assert.equal(restarted, "dark");
    console.log("PASS 2: Local theme survives application restart");
    passed++;
  }

  // 3. Invalid / malformed server preference is ignored
  {
    const storage = createMemoryStorage({ [THEME_STORAGE_KEY]: "dark" });
    let active: ThemePreference | null = null;
    const ctrl = createThemeSyncController(storage, (next) => {
      active = next;
    });
    await ctrl.hydrateFromStorage();

    const invalidApi: ThemeSyncApiClient = {
      async get<T>() {
        return { preferences: { mode: "INVALID_NEON", updatedAt: "2026-12-15T12:00:00.000Z" } } as T;
      },
      async patch<T>() {
        return {} as T;
      },
    };
    const ok = await ctrl.syncFromServer(invalidApi);
    assert.equal(ok, false);
    assert.equal(active, "dark");
    assert.equal(storage.dump()[THEME_STORAGE_KEY], "dark");
    console.log("PASS 3: Invalid server preference is ignored");
    passed++;
  }

  // 4. Network failure preserves local preference
  {
    const storage = createMemoryStorage({ [THEME_STORAGE_KEY]: "dark" });
    let active: ThemePreference | null = null;
    const ctrl = createThemeSyncController(storage, (next) => {
      active = next;
    });
    await ctrl.hydrateFromStorage();

    const failingApi: ThemeSyncApiClient = {
      async get<T>() {
        throw new Error("Network request failed");
      },
      async patch<T>() {
        throw new Error("Network request failed");
      },
    };
    const ok = await ctrl.syncFromServer(failingApi);
    assert.equal(ok, false);
    assert.equal(active, "dark");
    await ctrl.selectPreference("light", failingApi, 1_700_000_005_000);
    assert.equal(active, "light");
    console.log("PASS 4: Network failure preserves local preference");
    passed++;
  }

  // 5. 401 Unauthorized does not crash or break authentication/local theme
  {
    const storage = createMemoryStorage({ [THEME_STORAGE_KEY]: "light" });
    let active: ThemePreference | null = null;
    const ctrl = createThemeSyncController(storage, (next) => {
      active = next;
    });
    await ctrl.hydrateFromStorage();

    const unauthorizedApi: ThemeSyncApiClient = {
      async get<T>() {
        const err = new Error("Unauthorized") as Error & { status?: number };
        err.status = 401;
        throw err;
      },
      async patch<T>() {
        return {} as T;
      },
    };
    const ok = await ctrl.syncFromServer(unauthorizedApi);
    assert.equal(ok, false);
    assert.equal(active, "light");
    console.log("PASS 5: 401 does not crash or overwrite local preference");
    passed++;
  }

  // 6. User selection during an in-flight sync request is not overwritten by stale response
  {
    const storage = createMemoryStorage();
    let active: ThemePreference | null = null;
    const ctrl = createThemeSyncController(storage, (next) => {
      active = next;
    });

    let resolveGet!: (v: unknown) => void;
    const slowApi: ThemeSyncApiClient = {
      get<T>() {
        return new Promise<T>((res) => {
          resolveGet = res as (v: unknown) => void;
        });
      },
      async patch<T>() {
        return {} as T;
      },
    };

    const syncPromise = ctrl.syncFromServer(slowApi);
    // User explicitly chooses dark while GET is still in flight
    await ctrl.selectPreference("dark", null, 1_800_000_000_000);
    // Server finally resolves with older/opposite preference
    resolveGet({ preferences: { mode: "LIGHT", updatedAt: "2026-12-15T15:00:00.000Z" } });
    const ok = await syncPromise;
    assert.equal(ok, false);
    assert.equal(active, "dark");
    assert.equal(storage.dump()[THEME_STORAGE_KEY], "dark");
    console.log("PASS 6: User selection during in-flight request is preserved");
    passed++;
  }

  // 7. In-flight deduplication & idempotent tenant-switch re-sync
  {
    const storage = createMemoryStorage();
    let active: ThemePreference | null = null;
    const ctrl = createThemeSyncController(storage, (next) => {
      active = next;
    });

    let getCalls = 0;
    let currentServerMode = "DARK";
    const api: ThemeSyncApiClient = {
      async get<T>() {
        getCalls++;
        await new Promise((r) => setTimeout(r, 15));
        return {
          preferences: { mode: currentServerMode, updatedAt: "2026-12-15T16:00:00.000Z" },
        } as T;
      },
      async patch<T>() {
        return {} as T;
      },
    };

    // Concurrent calls share single in-flight request
    const [r1, r2] = await Promise.all([ctrl.syncFromServer(api), ctrl.syncFromServer(api)]);
    assert.equal(r1, true);
    assert.equal(r2, true);
    assert.equal(getCalls, 1);
    assert.equal(active, "dark");

    // Tenant switch triggers subsequent sync cleanly & idempotently
    currentServerMode = "SYSTEM";
    const r3 = await ctrl.syncFromServer({
      ...api,
      async get<T>() {
        getCalls++;
        return {
          preferences: { mode: currentServerMode, updatedAt: "2026-12-15T17:00:00.000Z" },
        } as T;
      },
    });
    assert.equal(r3, true);
    assert.equal(getCalls, 2);
    assert.equal(active, "system");
    assert.equal(resolveThemeMode(active, "dark"), "dark");
    assert.equal(resolveThemeMode(active, "light"), "light");
    console.log("PASS 7: Concurrent deduplication, tenant-switch sync & System mode verified");
    passed++;
  }

  // 8. Authoritative single provider verification (no @/context/ThemeContext dependency in AppSessionContext or _layout)
  {
    const root = path.resolve(__dirname, "..");
    const appSessionSrc = fs.readFileSync(
      path.join(root, "apps/mobile/src/context/AppSessionContext.tsx"),
      "utf8"
    );
    const rootLayoutSrc = fs.readFileSync(
      path.join(root, "apps/mobile/app/_layout.tsx"),
      "utf8"
    );
    assert(!appSessionSrc.includes("@/context/ThemeContext"), "AppSessionContext must not import legacy ThemeContext");
    assert(appSessionSrc.includes("@/theme/ThemeProvider"), "AppSessionContext must import authoritative @/theme/ThemeProvider");
    assert(rootLayoutSrc.includes("MobileThemeProvider"), "Root _layout must mount MobileThemeProvider");
    assert(!rootLayoutSrc.includes("@/context/ThemeContext"), "Root _layout must not mount legacy ThemeContext");
    console.log("PASS 8: Single authoritative MobileThemeProvider verified");
    passed++;
  }

  console.log(`\nMOBILE_THEME_SYNC_TESTS_PASSED (${passed}/8)`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
