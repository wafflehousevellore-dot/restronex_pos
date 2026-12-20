/**
 * Phase 9: Android session isolation between people sharing one device.
 *   npx tsx scripts/test-phase9-mobile-session-isolation.ts
 * AsyncStorage and the API client are in-memory fakes; no device, network or account.
 */
import assert from "assert";
import fs from "fs";
import path from "path";
import Module from "module";

// ---- in-memory AsyncStorage ----
const store = new Map<string, string>();
const fakeAsyncStorage = {
  getItem: async (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: async (k: string, v: string) => void store.set(k, v),
  removeItem: async (k: string) => void store.delete(k),
  getAllKeys: async () => [...store.keys()],
  multiRemove: async (ks: string[]) => ks.forEach((k) => store.delete(k)),
};
const fakeSecureStore = {
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
  deleteItemAsync: async () => undefined,
};
const mocks: Record<string, unknown> = {
  "@react-native-async-storage/async-storage": { __esModule: true, default: fakeAsyncStorage, ...fakeAsyncStorage },
  "expo-secure-store": fakeSecureStore,
};
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown };
const originalLoad = M._load;
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req in mocks) return mocks[req];
  return originalLoad.call(this, req, parent, isMain);
};

const root = path.join(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");

async function main() {
  let n = 0;
  const ok = (m: string) => {
    n += 1;
    console.log(`  ✓ ${m}`);
  };

  // Loaded at runtime with locally declared types — no static or `typeof import()` reference —
  // so the web app's typecheck (incl. Vercel, which installs only the web dependencies) never
  // resolves React Native-only modules such as AsyncStorage or the mobile logger (__DEV__).
  type Scope = {
    setSessionScopeUser: (userId: string | null) => void;
    menuCacheKey: (userId: string | null, tenantId: string | null | undefined) => string | null;
    posDraftKey: (userId: string | null, tenantId: string | null | undefined) => string | null;
    clearUserScopedStorage: () => Promise<number>;
  };
  const mobileLib = (name: string) => path.join(root, "apps/mobile/src/lib", name);
  const scope: Scope = require(mobileLib("session-scope"));
  const queue: {
    enqueueOfflineMutation: (item: Record<string, unknown>) => Promise<unknown>;
    getOfflineQueue: () => Promise<Array<{ ownerUserId?: string | null }>>;
    syncOfflineQueue: (client: never) => Promise<{ synced: number }>;
  } = require(mobileLib("offline-queue"));

  const calls: { endpoint: string; tenant?: string }[] = [];
  const client = {
    request: async (endpoint: string, opts: { headers?: Record<string, string> }) => {
      calls.push({ endpoint, tenant: opts.headers?.["x-tenant-id"] });
      return {};
    },
  } as never;

  // 1. Keys are per user and per restaurant
  assert.strictEqual(scope.menuCacheKey(null, "t1"), null);
  assert.strictEqual(scope.posDraftKey("u1", null), null);
  assert.notStrictEqual(scope.menuCacheKey("u1", "t1"), scope.menuCacheKey("u2", "t1"));
  assert.notStrictEqual(scope.posDraftKey("u1", "t1"), scope.posDraftKey("u1", "t2"));
  ok("menu cache and POS draft keys are scoped by user and restaurant (none without a user)");

  // 2. Queue items are stamped with the owner
  scope.setSessionScopeUser("user_A");
  await queue.enqueueOfflineMutation({
    idempotencyKey: "k-a1",
    kind: "INVENTORY_ADJUST",
    endpoint: "/api/inventory",
    method: "POST",
    tenantId: "tenant_A",
    payload: { qty: 1 },
  });
  const q1 = await queue.getOfflineQueue();
  assert.strictEqual(q1[0].ownerUserId, "user_A");
  ok("offline actions record the user who queued them");

  // 3. Another user never replays them, and they are kept for the owner
  scope.setSessionScopeUser("user_B");
  const resB = await queue.syncOfflineQueue(client);
  assert.strictEqual(calls.length, 0, "user B must not send user A's queued action");
  assert.strictEqual(resB.synced, 0);
  assert.strictEqual((await queue.getOfflineQueue()).length, 1, "user A's action must be kept");
  ok("user B signing in does not replay or drop user A's queued action");

  // 4. Nobody signed in: nothing is sent
  scope.setSessionScopeUser(null);
  await queue.syncOfflineQueue(client);
  assert.strictEqual(calls.length, 0);
  ok("signed-out device sends nothing");

  // 5. The owner replays it with their own tenant header
  scope.setSessionScopeUser("user_A");
  const resA = await queue.syncOfflineQueue(client);
  assert.strictEqual(resA.synced, 1);
  assert.deepStrictEqual(calls, [{ endpoint: "/api/inventory", tenant: "tenant_A" }]);
  assert.strictEqual((await queue.getOfflineQueue()).length, 0);
  ok("user A's action syncs once when user A is signed in again");

  // 6. Legacy (pre-Phase-9) items without an owner still sync for the signed-in user
  store.set("restronex_offline_queue_v1", JSON.stringify([
    { id: "q1", idempotencyKey: "legacy", kind: "ORDER_STATUS", endpoint: "/api/orders", method: "PATCH", tenantId: "tenant_A", payload: {}, status: "pending", createdAt: new Date().toISOString(), attempts: 0 },
  ]));
  calls.length = 0;
  assert.strictEqual((await queue.syncOfflineQueue(client)).synced, 1);
  ok("queued actions from the previous app version are not stranded");

  // 7. Sign-out cleanup removes per-user caches (including old shared keys) but keeps the queue and theme
  store.clear();
  store.set("restronex_menu_cache_v1", "{}");
  store.set("restronex_pos_draft_v1", "[]");
  store.set(scope.menuCacheKey("user_A", "tenant_A")!, "{}");
  store.set(scope.posDraftKey("user_A", "tenant_A")!, "[1]");
  store.set("restronex_offline_queue_v1", "[]");
  store.set("restronex_theme_preferences", "{}");
  const removed = await scope.clearUserScopedStorage();
  assert.strictEqual(removed, 4);
  assert.deepStrictEqual([...store.keys()].sort(), ["restronex_offline_queue_v1", "restronex_theme_preferences"]);
  ok("sign-out clears menu and cart caches (old shared keys too); keeps queue and theme");

  // 8. Wiring checks
  const ctx = read("apps/mobile/src/context/AppSessionContext.tsx");
  assert.ok(/setSessionScopeUser\(uid\)/.test(ctx) && /qc\.clear\(\)/.test(ctx) && /clearUserScopedStorage\(\)/.test(ctx));
  ok("session provider clears query cache and device caches when the user changes");

  const layout = read("apps/mobile/app/(app)/_layout.tsx");
  assert.ok(layout.includes('<Redirect href="/(auth)/login" />') && layout.includes("useAuth()"));
  ok("every in-app screen redirects to login without a Clerk session (deep-link safe)");

  const gate = read("apps/mobile/app/index.tsx");
  assert.ok(/if \(!isSignedIn\) \{\s*router\.replace\("\/\(auth\)\/login"\)/.test(gate));
  ok("start gate sends signed-out users to the login screen");

  const pos = read("apps/mobile/app/(app)/pos.tsx");
  assert.ok(!pos.includes('"restronex_menu_cache_v1"') && !pos.includes('"restronex_pos_draft_v1"'));
  ok("POS no longer reads or writes the shared (unscoped) cache keys");

  const appJson = JSON.parse(read("apps/mobile/app.json"));
  assert.strictEqual(appJson.expo.android.allowBackup, false);
  ok("Android Auto Backup disabled: uninstall + reinstall cannot restore app data");

  const storage = read("apps/mobile/src/lib/storage.ts");
  assert.ok(storage.includes("SecureStore.setItemAsync(key, value)") && !/AsyncStorage\.setItem\(key, value\)/.test(storage));
  ok("Clerk session tokens are kept in SecureStore (Android Keystore), not AsyncStorage");

  const rootLayout = read("apps/mobile/app/_layout.tsx");
  assert.ok(!/signInWithToken|__clerk_ticket|ticket:/.test(rootLayout + gate));
  ok("no hard-coded or pre-authenticated sign-in path at app start");

  console.log(`\nphase 9 session isolation: ${n} checks passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
