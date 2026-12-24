/**
 * Phase 7 focused tests for W-1 (outlet default) and P-1 (honest print status).
 * Printer hardware is MOCKED. Passing here is NOT physical-printer verification.
 *
 *   npx tsx scripts/test-phase7-print-and-outlet-selection.ts
 */
import assert from "assert";
import fs from "fs";
import path from "path";
import { accessibleOutletIds, resolveOutletSelection } from "../src/lib/outlet-selection";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
let passed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

// ---- fetch mock (records every network call the dispatcher makes) ----
const calls: Array<{ url: string; method: string; body: any }> = [];
(globalThis as any).fetch = async (url: any, init: any = {}) => {
  calls.push({ url: String(url), method: init.method || "GET", body: init.body ? JSON.parse(init.body) : null });
  return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
};
function setNavigator(nav: any) {
  Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true, writable: true });
}
function setDocument(doc: any) {
  Object.defineProperty(globalThis, "document", { value: doc, configurable: true, writable: true });
}

// One shared device: client-print.ts caches the paired device/characteristic by design,
// so the mock toggles behaviour instead of creating a new device per test.
const bleState = { failWrites: false, writes: [] as Uint8Array[] };
function fakeBleDevice() {
  const writeChar = {
    properties: { write: true, writeWithoutResponse: true },
    async writeValueWithoutResponse(chunk: Uint8Array) {
      if (bleState.failWrites) throw new Error("GATT write failed (mock)");
      bleState.writes.push(chunk);
    },
  };
  const service = { async getCharacteristics() { return [writeChar]; } };
  const gatt: any = {
    connected: true,
    async connect() { gatt.connected = true; return gatt; },
    async getPrimaryService() { return service; },
    async getPrimaryServices() { return [service]; },
  };
  return { name: "MOCK PRINTER", gatt, addEventListener() {} };
}
const sharedDevice = fakeBleDevice();

async function main() {
  console.log("=== Phase 7 W-1 / P-1 focused tests (mocked hardware) ===");

  // ---------------- W-1 ----------------
  const accessible = [{ id: "out_a" }, { id: "out_b" }];
  await check("W-1: first accessible outlet is the default", () => {
    assert.strictEqual(resolveOutletSelection("", accessible), "out_a");
    assert.strictEqual(resolveOutletSelection(undefined, accessible), "out_a");
  });
  await check("W-1: a valid selection is preserved", () => {
    assert.strictEqual(resolveOutletSelection("out_b", accessible), "out_b");
  });
  await check("W-1: an outlet outside the accessible list cannot be selected", () => {
    assert.strictEqual(resolveOutletSelection("out_other_tenant", accessible), "out_a");
  });
  await check("W-1: empty / invalid outlet list is handled safely", () => {
    assert.strictEqual(resolveOutletSelection("out_a", []), "");
    assert.strictEqual(resolveOutletSelection("out_a", null), "");
    assert.strictEqual(resolveOutletSelection("", undefined), "");
    assert.deepStrictEqual(accessibleOutletIds([{ id: null }, {}, { id: 7 }] as any), ["7"]);
  });
  await check("W-1: panel only derives outlets from GET /api/outlets (RLS-scoped) via the helper", () => {
    const src = read("src/components/app/WhatsAppSettingsPanel.tsx");
    assert.match(src, /fetchOutlets\(\)/);
    assert.match(read("src/lib/api.ts"), /function fetchOutlets[\s\S]{0,120}apiFetch\('\/api\/outlets(\?view=list)?'\)/);
    assert.match(src, /resolveOutletSelection\(cur, list\)/);
  });

  // ---------------- P-1 ----------------
  const { dispatchClientPrintJob } = await import("../src/lib/client-print");
  const payload = Buffer.from(new Uint8Array(75).map((_, i) => i)).toString("base64");
  const base = { jobId: "job_1", printerType: "BLUETOOTH_THERMAL", paperWidth: "58mm" as const, escPosBase64: payload };

  await check("P-1: successful mocked BLE write -> PRINTED, all bytes written in 20-byte chunks", async () => {
    calls.length = 0;
    bleState.failWrites = false;
    bleState.writes = [];
    const writes = bleState.writes;
    setNavigator({ bluetooth: { getDevices: async () => [sharedDevice] } });
    setDocument(undefined);
    const r = await dispatchClientPrintJob(base);
    assert.strictEqual(r.status, "PRINTED");
    assert.strictEqual(writes.reduce((n, c) => n + c.length, 0), 75);
    assert.ok(writes.every((c) => c.length <= 20));
    assert.strictEqual(calls.length, 1);
    assert.match(calls[0].url, /\/api\/print-jobs\/job_1\/ack$/);
    assert.strictEqual(calls[0].body.status, "PRINTED");
  });

  await check("P-1: failed BLE write (no browser fallback) -> OFFLINE, never PRINTED", async () => {
    calls.length = 0;
    bleState.failWrites = true;
    setNavigator({ bluetooth: { getDevices: async () => [sharedDevice] } });
    setDocument(undefined);
    const r = await dispatchClientPrintJob(base);
    assert.strictEqual(r.status, "OFFLINE");
    assert.ok(r.error && r.error.length > 0);
    assert.strictEqual(calls[calls.length - 1].body.status, "OFFLINE");
  });

  await check("P-1: no paired Bluetooth printer -> OFFLINE with a clear message", async () => {
    calls.length = 0;
    // no navigator.bluetooth (e.g. Safari/Firefox)
    setNavigator({});
    setDocument(undefined);
    const r = await dispatchClientPrintJob(base);
    assert.strictEqual(r.status, "OFFLINE");
    assert.match(String(r.error), /not connected/i);
  });

  await check("P-1: browser-dialog fallback is PRINT_REQUESTED + 'not connected / not confirmed', never PRINTED", async () => {
    calls.length = 0;
    setNavigator({});
    const frame = { contentWindow: { document: { open() {}, write() {}, close() {} }, focus() {}, print() {} }, style: {} };
    setDocument({ createElement: () => frame, body: { appendChild() {}, removeChild() {} } });
    const r = await dispatchClientPrintJob({ ...base, textLines: ["HELLO"] });
    assert.strictEqual(r.status, "PRINT_REQUESTED");
    assert.match(String(r.error), /not connected/i);
    assert.match(String(r.error), /not confirmed/i);
    setDocument(undefined);
  });

  await check("P-1: retries only ACK the same job; they never create orders or print jobs", async () => {
    calls.length = 0;
    setNavigator({});
    setDocument(undefined);
    await dispatchClientPrintJob(base);
    await dispatchClientPrintJob(base);
    assert.strictEqual(calls.length, 2);
    for (const c of calls) {
      assert.strictEqual(c.method, "POST");
      assert.match(c.url, /^\/api\/print-jobs\/job_1\/ack$/);
    }
  });

  await check("P-1: POS says 'Bill printed' only in the PRINTED branch", () => {
    const src = read("src/components/app/POSClient.tsx");
    const idx = src.indexOf("Bill printed on");
    assert.ok(idx > 0);
    const before = src.slice(Math.max(0, idx - 120), idx);
    assert.match(before, /clientRes\.status === "PRINTED"/);
    assert.ok(!/Bill dispatched to/.test(src), "legacy always-success message must be gone");
  });

  console.log(`\n${passed} checks passed.`);
}

main().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
