/**
 * FRD-DB-01: concurrent queries on one pg connection are queued by the app, so pg never sees
 * a query issued while another is pending (deprecated; throws in pg@9). Order is preserved.
 *   npx tsx scripts/test-frd-pg-serialized-queries.ts
 * Uses a fake client (no database).
 */
import assert from "assert";
import { serializeClientQueries } from "../src/lib/db";

async function main() {
  let active = 0;
  let maxActive = 0;
  const order: string[] = [];
  const fake: any = {
    query(text: string) {
      active += 1;
      maxActive = Math.max(maxActive, active);
      return new Promise((resolve, reject) =>
        setTimeout(() => {
          active -= 1;
          order.push(text);
          if (text === "FAIL") reject(new Error("boom"));
          else resolve({ rows: [{ text }] });
        }, text === "SLOW" ? 30 : 5)
      );
    },
  };
  serializeClientQueries(fake);
  serializeClientQueries(fake); // idempotent

  const results = await Promise.allSettled([fake.query("SLOW"), fake.query("FAIL"), fake.query("B"), fake.query("C")]);
  assert.strictEqual(maxActive, 1, "never more than one query in flight on a connection");
  assert.deepStrictEqual(order, ["SLOW", "FAIL", "B", "C"], "FIFO order preserved");
  assert.strictEqual(results[1].status, "rejected", "a failing query rejects");
  assert.strictEqual((results[2] as PromiseFulfilledResult<any>).value.rows[0].text, "B", "later queries still run after a failure");
  console.log("  ✓ one query in flight per connection, FIFO order, failures isolated");

  let cbCalled = false;
  const cbFake: any = { query: (_t: string, cb: () => void) => { cb(); return undefined; } };
  serializeClientQueries(cbFake);
  cbFake.query("X", () => (cbCalled = true));
  assert.ok(cbCalled, "callback-style calls pass straight through");
  console.log("  ✓ callback-style calls untouched");
  console.log("\npg serialized queries: 2 checks passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
