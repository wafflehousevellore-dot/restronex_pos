/**
 * Mobile UX / POS performance phase — pure-logic tests (no device, network or account):
 *   npx tsx scripts/test-mobile-ux-perf.ts
 * Covers: login validation, menu prefetch isolation + stale-while-revalidate, session-context split.
 */
import assert from "assert";
import fs from "fs";
import path from "path";
import Module from "module";

const store = new Map<string, string>();
const fakeAsyncStorage = {
  getItem: async (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: async (k: string, v: string) => void store.set(k, v),
  removeItem: async (k: string) => void store.delete(k),
  getAllKeys: async () => [...store.keys()],
  multiRemove: async (ks: string[]) => ks.forEach((k) => store.delete(k)),
};
const mocks: Record<string, unknown> = {
  "@react-native-async-storage/async-storage": { __esModule: true, default: fakeAsyncStorage, ...fakeAsyncStorage },
  "@restronex/api-contracts": { API_ENDPOINTS: { menu: "/api/mobile/menu" } },
  "expo-secure-store": { getItemAsync: async () => null, setItemAsync: async () => undefined, deleteItemAsync: async () => undefined },
};
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown };
const originalLoad = M._load;
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req in mocks) return mocks[req];
  return originalLoad.call(this, req, parent, isMain);
};

const root = path.join(__dirname, "..");
const mobile = (p: string) => path.join(root, "apps/mobile", p);
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");

async function main() {
  let n = 0;
  const ok = (m: string) => {
    n += 1;
    console.log(`  ✓ ${m}`);
  };

  // ---- login validation ----
  const v = require(mobile("src/lib/login-validation"));
  assert.ok(v.validateEmail(""));
  assert.ok(v.validateEmail("nope"));
  assert.ok(v.validateEmail("a@b"));
  assert.strictEqual(v.validateEmail("  owner@restaurant.com "), undefined);
  assert.deepStrictEqual(Object.keys(v.validateCredentials("", "")).sort(), ["email", "password"]);
  assert.strictEqual(v.hasErrors(v.validateCredentials("a@b.co", "x")), false);
  assert.ok(v.validateNewPassword("short"));
  assert.strictEqual(v.validateNewPassword("longenough1"), undefined);
  ok("login email/password/new-password validation");

  // ---- menu prefetch: stale-while-revalidate and per-user isolation ----
  const { QueryClient } = require(mobile("node_modules/@tanstack/react-query"));
  const scope = require(mobile("src/lib/session-scope"));
  const mq = require(mobile("src/lib/menu-query"));
  const qc = new QueryClient();
  const fresh = { items: [{ id: "i1", name: "Fresh" }], categories: [] };
  let apiCalls = 0;
  const api = { get: async () => (apiCalls++, fresh) } as never;

  // user A has a cached menu on the device
  await fakeAsyncStorage.setItem(
    scope.menuCacheKey("userA", "t1"),
    JSON.stringify({ items: [{ id: "old", name: "Old (cached)" }], categories: [] })
  );
  await mq.prefetchMenu(qc, api, "userB", "t1");
  const b = qc.getQueryData(mq.menuQueryKey("userB", "t1"));
  assert.deepStrictEqual(b.items[0].id, "i1");
  assert.strictEqual(qc.getQueryData(mq.menuQueryKey("userA", "t1")), undefined);
  ok("prefetch for user B never reads or exposes user A's on-device menu");

  await mq.prefetchMenu(qc, api, "userA", "t1");
  assert.strictEqual(qc.getQueryData(mq.menuQueryKey("userA", "t1")).items[0].id, "i1");
  ok("cached menu is replaced by the server's answer (never left stale)");

  // offline: network fails, cached copy is the fallback
  const qc2 = new QueryClient();
  const offline = { get: async () => { throw new Error("Network request failed"); } } as never;
  await fakeAsyncStorage.setItem(scope.menuCacheKey("userA", "t2"), JSON.stringify({ items: [{ id: "c" }], categories: [] }));
  await mq.prefetchMenu(qc2, offline, "userA", "t2").catch(() => {});
  assert.strictEqual(qc2.getQueryData(mq.menuQueryKey("userA", "t2")).items[0].id, "c");
  ok("offline: the device's own cached menu is served");

  await mq.prefetchMenu(qc2, api, null, "t1");
  await mq.prefetchMenu(qc2, api, "userA", null);
  assert.strictEqual(apiCalls, 2);
  ok("no prefetch without a signed-in user and a restaurant");

  // ---- structural guards (the fixes must not silently regress) ----
  const sessionSrc = read("apps/mobile/src/context/AppSessionContext.tsx");
  assert.ok(/useMemo<AppSessionValue>/.test(sessionSrc), "session value must be memoized");
  assert.ok(/SyncStatusContext\.Provider/.test(sessionSrc), "sync telemetry must be a separate context");
  assert.ok(/"interval", LIVE_POLL_KEYS/.test(sessionSrc), "10 s poll must not include the menu");
  assert.ok(!/LIVE_POLL_KEYS = \[[^\]]*"menu"/.test(sessionSrc));
  ok("session context is memoized, sync telemetry split out, poll keys exclude menu");

  const layoutSrc = read("apps/mobile/app/(app)/_layout.tsx");
  assert.ok(/lazy: false/.test(layoutSrc) && /freezeOnBlur: true/.test(layoutSrc));
  ok("POS tab is mounted ahead of the first tap; blurred tabs are frozen");

  const loginSrc = read("apps/mobile/app/(auth)/login.tsx");
  assert.ok(/Welcome back/.test(loginSrc) && /Create Account/.test(loginSrc) && /\/\(auth\)\/register/.test(loginSrc));
  assert.ok(/Show password/.test(loginSrc) && /Forgot password/.test(loginSrc));
  assert.ok(/router\.replace\("\/"\)/.test(loginSrc) && /isSignedIn \?/.test(loginSrc), "valid session must continue, not re-login");
  ok("login: Welcome back, show/hide password, forgot password, Create Account -> existing register screen, signed-in continues");

  console.log(`\nmobile UX/perf: ${n} checks passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
