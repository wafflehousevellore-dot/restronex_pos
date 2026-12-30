import assert from "node:assert/strict";
import {
  CrossPlatformSyncEngine,
  REALTIME_SYNC_QUERY_KEYS,
  parseSseChunk,
  queryKeysForLiveKinds,
} from "../src/lib/realtime-sync";

async function main() {
  const engine = new CrossPlatformSyncEngine(500);
  const invalidated: string[] = [];
  const mockQc = {
    invalidateQueries: async ({ queryKey }: { queryKey: readonly unknown[] }) => {
      invalidated.push(String(queryKey[0]));
    },
  };

  // 1. Initial sync invalidates all shared keys
  const ok1 = await engine.triggerSync(mockQc, "initial", { force: true });
  assert.equal(ok1, true);
  assert.equal(invalidated.length, REALTIME_SYNC_QUERY_KEYS.length);
  assert.ok(engine.getSnapshot().lastSyncedAt !== null);
  assert.equal(engine.getSnapshot().syncCount, 1);
  console.log("PASS 1: Initial cross-platform sync invalidated all shared query keys");

  // 2. Cooldown blocks redundant rapid polling
  invalidated.length = 0;
  const ok2 = await engine.triggerSync(mockQc, "interval");
  assert.equal(ok2, false);
  assert.equal(invalidated.length, 0);
  console.log("PASS 2: Cooldown prevented duplicate rapid interval sync");

  // 3. Duplicate eventId protection
  const ok3a = engine.markEventIfNew("evt_order_123");
  const ok3b = engine.markEventIfNew("evt_order_123");
  assert.equal(ok3a, true);
  assert.equal(ok3b, false);
  console.log("PASS 3: Duplicate realtime eventId rejected");

  // 4. Forced post-mutation / reconnect sync bypasses cooldown
  const ok4 = await engine.triggerSync(mockQc, "network_reconnect", {
    force: true,
    keys: ["orders", "inventory"],
  });
  assert.equal(ok4, true);
  assert.deepEqual(invalidated, ["orders", "inventory"]);
  assert.equal(engine.getSnapshot().syncCount, 2);
  console.log("PASS 4: Forced network_reconnect sync reconciled targeted keys");

  // 5. SSE chunk parser & latency measurement
  const sampleTs = new Date(Date.now() - 120).toISOString();
  const sseRaw =
    `: heartbeat\n\n` +
    `event: kds_update\nid: evt_kds_99\ndata: {"orderId":"ord_1","status":"PREPARING","timestamp":"${sampleTs}"}\n\n` +
    `event: partial`;
  const parsed = parseSseChunk(sseRaw);
  assert.equal(parsed.events.length, 1);
  assert.equal(parsed.events[0].event, "kds_update");
  assert.equal(parsed.events[0].id, "evt_kds_99");
  assert.equal(parsed.remainder, "event: partial");

  invalidated.length = 0;
  const ok5 = await engine.triggerSync(mockQc, "sse_event", {
    force: true,
    keys: ["orders", "kds"],
    eventId: parsed.events[0].id,
    eventTimestamp: parsed.events[0].data.timestamp,
  });
  assert.equal(ok5, true);
  assert.ok((engine.getSnapshot().lastLatencyMs ?? 0) >= 100);
  console.log("PASS 5: SSE chunk parsed and synchronization latency measured");

  const settingsKeys = queryKeysForLiveKinds(["settings"]);
  assert.ok(settingsKeys.includes("restaurant-settings"));
  assert.ok(settingsKeys.includes("outlets-list"));
  assert.ok(settingsKeys.includes("tax-config"));
  assert.ok(settingsKeys.includes("printers"));
  console.log("PASS 6: Live settings signal maps to restaurant, outlet, tax, and printer keys");

  console.log("ALL REALTIME SYNC ENGINE TESTS PASSED (6/6)");
}

main().catch((err) => {
  console.error("REALTIME_SYNC_TEST_FAILED:", err);
  process.exit(1);
});
