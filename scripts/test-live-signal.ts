/**
 * Live updates over a real Supabase Realtime project (never Production): only the restaurant's own
 * channel hears a signal, it carries no data, only committed changes send one, and how fast it arrives.
 * Needs NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY of a test project.
 */
import assert from "node:assert/strict";
import { RealtimeClient } from "@supabase/supabase-js";

const PRODUCTION_REF = "lyazkknncizzhqzamqmd";

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  if (!url || url.includes(PRODUCTION_REF)) throw new Error("Needs a test project, never Production");
  process.env.INVOICE_SIGNING_SECRET = "live-signal-test-secret-0123456789abcdef";
  const { liveSubscription, sendLiveSignal, watchWrites } = await import("../src/lib/live-signal");

  const a = liveSubscription("tenant_live_a")!;
  const b = liveSubscription("tenant_live_b")!;
  assert.equal(new Set([...a.topics, ...b.topics]).size, 4);
  assert.ok(!JSON.stringify(a.topics).includes("tenant_live_a"));

  const { tx, kinds } = watchWrites({
    order: { findMany: async () => [], update: async () => 1 },
    auditLog: { create: async () => 1 },
  });
  await tx.order.findMany();
  await tx.auditLog.create();
  assert.deepEqual([...kinds], []);
  await tx.order.update();
  assert.deepEqual([...kinds], ["orders"]);

  const client = new RealtimeClient(`${url.replace(/^http/, "ws")}/realtime/v1`, { params: { apikey: a.key } });
  const heard: Record<"a" | "b", { at: number; payload: unknown }[]> = { a: [], b: [] };
  const join = (name: "a" | "b", topic: string) =>
    new Promise<void>((ok, bad) => {
      client
        .channel(topic)
        .on("broadcast", { event: "changed" }, (m) => heard[name].push({ at: performance.now(), payload: m.payload }))
        .subscribe((s) => (s === "SUBSCRIBED" ? ok() : s === "CHANNEL_ERROR" || s === "TIMED_OUT" ? bad(new Error(s)) : null));
    });
  await Promise.all([join("a", a.topics[0]), join("b", b.topics[0])]);

  const times: number[] = [];
  for (let i = 0; i < 40; i++) {
    const sent = performance.now();
    const before = heard.a.length;
    await sendLiveSignal("tenant_live_a", ["orders", "tables"]);
    while (heard.a.length === before && performance.now() - sent < 5000) await new Promise((r) => setTimeout(r, 2));
    assert.ok(heard.a.length > before, "a signal did not arrive");
    times.push(heard.a.at(-1)!.at - sent);
  }
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(heard.a.length, 40, "each signal arrives once");
  assert.equal(heard.b.length, 0, "another restaurant hears nothing");
  const { kinds: told, ...rest } = heard.a[0].payload as Record<string, unknown>;
  assert.deepEqual(told, ["orders", "tables"]);
  assert.ok(!JSON.stringify(rest).includes("tenant"), JSON.stringify(rest));
  times.sort((x, y) => x - y);
  console.log(`LIVE_SIGNAL PASSED: 40 signals, median ${Math.round(times[20])} ms, P95 ${Math.round(times[37])} ms, slowest ${Math.round(times[39])} ms`);
  client.disconnect();
  process.exit(0);
}
main().catch((e) => {
  console.error("LIVE_SIGNAL FAILED", e.message);
  process.exit(1);
});
