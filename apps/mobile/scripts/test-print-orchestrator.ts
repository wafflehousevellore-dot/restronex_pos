/**
 * Bluetooth print orchestration with fake native + API layers (no hardware).
 *   npx tsx apps/mobile/scripts/test-print-orchestrator.ts
 * Proves status accuracy, timeouts, reconnect rules and duplicate-print prevention in software.
 * It does NOT prove a physical EC58B print.
 */
import assert from "assert";
import { createPrintOrchestrator, writeTimeoutMs, CONNECT_TIMEOUT_MS, COMPATIBILITY_CHUNK_PAUSE_MS } from "../src/lib/print-orchestrator";

let n = 0;
const ok = (m: string) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Script = {
  connected?: boolean;
  connectFails?: number; // how many connect attempts fail before succeeding
  connectError?: string;
  writeResult?: { bytesWritten: number; statusByte: number | null };
  writeError?: string;
  writeDelayMs?: number;
  connectDelayMs?: number;
};

function harness(
  script: Script,
  job: any = {},
  opts: { remembered?: string | null; nativeNull?: boolean; ackFails?: boolean; ackDelayMs?: number; chunkPauseMs?: number } = {}
) {
  let busy = 0;
  const calls = { overlaps: 0, order: [] as string[], connect: [] as number[], write: 0, posts: [] as any[], acks: [] as any[], pauses: [] as number[] };
  let connected = Boolean(script.connected);
  let failsLeft = script.connectFails ?? 0;
  const native = {
    isConnected: () => connected,
    connectedAddress: () => (connected ? "AA:BB:CC:DD:EE:FF" : null),
    connect: async (_a: string, timeoutMs: number) => {
      calls.connect.push(timeoutMs);
      calls.order.push("connect");
      if (busy > 0) calls.overlaps += 1;
      busy += 1;
      if (script.connectDelayMs) await sleep(script.connectDelayMs);
      busy -= 1;
      if (failsLeft > 0) {
        failsLeft -= 1;
        throw new Error(script.connectError || "Printer did not answer within 8 s.");
      }
      connected = true;
    },
    disconnect: async () => {
      connected = false;
    },
    write: async (_b64: string, _status: number, _timeout: number, chunkPauseMs: number) => {
      calls.write += 1;
      calls.pauses.push(chunkPauseMs);
      if (busy > 0) calls.overlaps += 1;
      busy += 1;
      if (script.writeDelayMs) await sleep(script.writeDelayMs);
      busy -= 1;
      if (script.writeError) {
        connected = false;
        throw new Error(script.writeError);
      }
      return script.writeResult ?? { bytesWritten: 10, statusByte: 0x12 };
    },
  };
  const api = {
    post: async (path: string, body: any) => {
      if (path.endsWith("/ack")) {
        calls.acks.push(body);
        if (opts.ackFails) throw new Error("network");
        if (opts.ackDelayMs) await sleep(opts.ackDelayMs);
        return {};
      }
      calls.posts.push(body);
      await sleep(5);
      calls.order.push("job ready");
      return { jobId: "job_1", printerType: "BLUETOOTH_THERMAL", requiresClientDispatch: true, escPosBase64: Buffer.from("receipt").toString("base64"), ...job };
    },
  };
  const orch = createPrintOrchestrator({
    native: opts.nativeNull ? null : native,
    api,
    printJobsPath: "/api/print-jobs",
    getRememberedAddress: async () => (opts.remembered === undefined ? "AA:BB:CC:DD:EE:FF" : opts.remembered),
    ...(opts.chunkPauseMs === undefined ? {} : { getChunkPauseMs: async () => opts.chunkPauseMs! }),
  });
  return { orch, calls };
}

async function main() {
  console.log("=== Mobile print orchestrator (fake hardware) ===");
  let h = harness({ connected: true });
  let r = await h.orch.print({ orderId: "o1" });
  assert.strictEqual(r.status, "PRINTED");
  assert.deepStrictEqual(h.calls.acks, [{ status: "PRINTED", lastError: null }]);
  ok("write OK + valid paper-OK status -> PRINTED, ACK PRINTED once");

  assert.deepStrictEqual(h.calls.pauses, [0]);
  h = harness({ connected: true }, {}, { chunkPauseMs: COMPATIBILITY_CHUNK_PAUSE_MS });
  await h.orch.print({ orderId: "o1-compat" });
  assert.deepStrictEqual(h.calls.pauses, [20]);
  ok("Bluetooth writes run at full speed by default; compatibility mode paces 20 ms per 512-byte chunk");

  h = harness({ connected: true, writeResult: { bytesWritten: 10, statusByte: null } });
  r = await h.orch.print({ orderId: "o2" });
  assert.strictEqual(r.status, "PRINT_REQUESTED");
  assert.strictEqual(h.calls.acks[0].status, "PRINT_REQUESTED");
  ok("write OK but printer silent -> PRINT_REQUESTED (sent, not confirmed), never PRINTED");

  h = harness({ connected: true, writeResult: { bytesWritten: 10, statusByte: 0x72 } });
  r = await h.orch.print({ orderId: "o3" });
  assert.strictEqual(r.status, "FAILED");
  ok("paper end reported -> FAILED");

  h = harness({ connected: false, connectFails: 2 });
  r = await h.orch.print({ orderId: "o4" });
  assert.strictEqual(r.status, "OFFLINE");
  assert.strictEqual(h.calls.connect.length, 2);
  assert.ok(h.calls.connect.every((t) => t === CONNECT_TIMEOUT_MS));
  assert.strictEqual(h.calls.write, 0);
  assert.strictEqual(h.calls.acks[0].status, "OFFLINE");
  ok(`connect timeout (twice, ${CONNECT_TIMEOUT_MS} ms budget each) -> OFFLINE, nothing written, ACK OFFLINE`);

  h = harness({ connected: false, connectFails: 1 });
  r = await h.orch.print({ orderId: "o5" });
  assert.strictEqual(r.status, "PRINTED");
  assert.strictEqual(h.calls.connect.length, 2);
  assert.strictEqual(h.calls.write, 1);
  ok("one reconnect before writing recovers a dropped link -> PRINTED");

  h = harness({ connected: true, writeError: "Printer stopped accepting data (timeout)." });
  r = await h.orch.print({ orderId: "o6" });
  assert.strictEqual(r.status, "OFFLINE");
  assert.strictEqual(h.calls.write, 1);
  assert.match(r.message, /Check the paper/);
  ok("write timeout / disconnect mid-print -> OFFLINE, no automatic re-write (no partial duplicate)");

  h = harness({ connected: true, writeDelayMs: 40 });
  const [a, b, c] = await Promise.all([h.orch.print({ orderId: "o7" }), h.orch.print({ orderId: "o7" }), h.orch.print({ orderId: "o7" })]);
  assert.strictEqual(h.calls.posts.length, 1);
  assert.strictEqual(h.calls.write, 1);
  assert.strictEqual(h.calls.acks.length, 1);
  assert.ok(a === b || (a.status === b.status && b.status === c.status));
  ok("three rapid taps for one order -> one job request, one write, one ACK");

  h = harness({ connected: true, writeDelayMs: 20 });
  await Promise.all([h.orch.print({ orderId: "o8" }), h.orch.print({ orderId: "o9" })]);
  assert.strictEqual(h.calls.write, 2);
  ok("different orders are not merged");

  h = harness({ connected: true }, { printerType: "NETWORK_LAN", requiresClientDispatch: false, status: "PRINTED" });
  r = await h.orch.print({ orderId: "o10" });
  assert.strictEqual(h.calls.write, 0);
  assert.strictEqual(h.calls.connect.length, 0);
  assert.strictEqual(r.status, "PRINTED");
  ok("network/bridge printer job: phone never writes (no double print), reports server status");

  h = harness({ connected: true }, { requiresClientDispatch: false, status: "PRINTED" });
  r = await h.orch.print({ orderId: "o11" });
  assert.strictEqual(h.calls.write, 0);
  ok("already-printed Bluetooth job (server dedup) -> no second physical print");

  h = harness({ connected: false }, {}, { remembered: null });
  r = await h.orch.print({ orderId: "o12" });
  assert.strictEqual(r.status, "OFFLINE");
  assert.strictEqual(h.calls.connect.length, 0);
  ok("no printer selected -> OFFLINE with guidance, no connect attempt");

  h = harness({}, {}, { nativeNull: true });
  r = await h.orch.print({ orderId: "o13" });
  assert.strictEqual(r.status, "OFFLINE");
  ok("no native module (iOS / web / Expo Go) -> OFFLINE, no crash");

  h = harness({ connected: true }, {}, { ackFails: true });
  r = await h.orch.print({ orderId: "o14" });
  assert.strictEqual(r.status, "PRINTED");
  ok("ACK network failure does not turn a confirmed print into an error");

  h = harness({ connected: false, connectDelayMs: 20, writeDelayMs: 20 });
  const pair = await Promise.all([h.orch.print({ orderId: "o15" }), h.orch.print({ orderId: "o16" })]);
  assert.deepStrictEqual(pair.map((p) => p.status), ["PRINTED", "PRINTED"]);
  assert.strictEqual(h.calls.connect.length, 1);
  assert.strictEqual(h.calls.write, 2);
  assert.strictEqual(h.calls.overlaps, 0);
  assert.strictEqual(h.calls.order[0], "connect");
  ok("two receipts with the printer asleep -> one connection, opened before the receipt is ready; writes take turns");

  h = harness({ connected: false, connectFails: 9 });
  const off = await Promise.all([h.orch.print({ orderId: "o17" }), h.orch.print({ orderId: "o18" })]);
  assert.deepStrictEqual(off.map((p) => p.status), ["OFFLINE", "OFFLINE"]);
  assert.strictEqual(h.calls.connect.length, 2);
  ok("two receipts with the printer off -> both report OFFLINE after one shared attempt");

  h = harness({ connected: true }, {}, { ackDelayMs: 60 });
  const t0 = Date.now();
  await h.orch.print({ orderId: "o19" });
  assert.ok(Date.now() - t0 < 50, "waited for the server");
  await h.orch.print({ orderId: "o19" });
  assert.strictEqual(h.calls.write, 1);
  await sleep(80);
  await h.orch.print({ orderId: "o19" });
  assert.strictEqual(h.calls.posts.length, 2);
  ok("a confirmed print is shown at once; a tap before the server knows does not print again");

  assert.ok(writeTimeoutMs(300 * 1024) > writeTimeoutMs(1024));
  assert.strictEqual(writeTimeoutMs(1024), 11_000);
  ok(`write timeout scales with size (1 KB -> ${writeTimeoutMs(1024)} ms, 300 KB raster -> ${writeTimeoutMs(300 * 1024)} ms)`);

  console.log(`\n${n} checks passed.`);
}

main().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
