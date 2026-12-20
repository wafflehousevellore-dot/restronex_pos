/**
 * FRD-PLAT-01: the Cloudflare "policy update" endpoint must not claim success for an action it
 * does not perform, the usage summary must keep working, and the platform-admin guard is unchanged.
 *   npx tsx scripts/test-frd-platform-cloudflare-stub.ts
 * The platform-admin session is stubbed; no network or database.
 */
import assert from "assert";
import fs from "fs";
import path from "path";
import Module from "module";

let authorized = false;
let guardCalls = 0;
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown };
const originalLoad = M._load;
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === "@/lib/platform-auth" || req.endsWith("/lib/platform-auth")) {
    return {
      getPlatformAdminSession: async () => {
        guardCalls += 1;
        return { authorized };
      },
    };
  }
  return originalLoad.call(this, req, parent, isMain);
};

async function main() {
  let n = 0;
  const ok = (m: string) => {
    n += 1;
    console.log(`  ✓ ${m}`);
  };
  const route = await import("../src/app/api/platform/cloudflare-usage/route");

  authorized = false;
  for (const [name, fn] of [["GET", route.GET], ["POST", route.POST]] as const) {
    const res = await fn();
    assert.strictEqual(res.status, 403, `${name} without platform admin must be 403`);
  }
  assert.strictEqual(guardCalls, 2);
  ok("GET and POST both require a platform-admin session (403 otherwise)");

  authorized = true;
  const post = await route.POST();
  const body = await post.json();
  assert.strictEqual(post.status, 501);
  assert.strictEqual(body.success, false);
  assert.strictEqual(body.code, "NOT_IMPLEMENTED");
  assert.ok(!/updated/i.test(JSON.stringify(body)), "must not claim a policy was updated");
  assert.ok(/No change was made/.test(body.error));
  ok("POST answers 501 NOT_IMPLEMENTED and never claims an update");

  const get = await route.GET();
  const summary = await get.json();
  assert.strictEqual(get.status, 200);
  assert.strictEqual(summary.success, true);
  assert.ok(summary.data && typeof summary.flags?.optionalWorkloadsThrottled === "boolean");
  ok("GET usage summary still returns data and flags");

  const consumers = [] as string[];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(e.name) && !p.includes(`${path.sep}api${path.sep}`)) {
        if (fs.readFileSync(p, "utf8").includes("cloudflare-usage")) consumers.push(p);
      }
    }
  };
  walk(path.join(__dirname, "../src"));
  assert.deepStrictEqual(consumers, [], "a UI consumer exists; it must handle 501 without a success toast");
  ok("no Super Admin UI calls the endpoint, so no false success notification can be shown");

  console.log(`\nplatform cloudflare stub: ${n} checks passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
