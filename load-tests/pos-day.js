/**
 * A busy hour in many restaurants, against a LOCAL server only (see scripts/load-seed.ts).
 *   k6 run -e PEOPLE=/path/people.json -e PORTS=3150,3151 -e VUS=500 -e SECONDS=40 load-tests/pos-day.js
 * One virtual user is one open device: it asks for something every THINK seconds, as the screens do.
 */
import http from "k6/http";
import exec from "k6/execution";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import { Rate, Trend, Counter } from "k6/metrics";

const people = new SharedArray("people", () => JSON.parse(open(__ENV.PEOPLE)));
const ports = (__ENV.PORTS || "3150").split(",");
const VUS = Number(__ENV.VUS || 100);
const SECONDS = Number(__ENV.SECONDS || 40);
const THINK = Number(__ENV.THINK || 10);

export const options = {
  scenarios: { day: { executor: "ramping-vus", startVUs: 0, stages: [{ duration: "10s", target: VUS }, { duration: `${SECONDS}s`, target: VUS }], gracefulRampDown: "5s" } },
  summaryTrendStats: ["med", "p(95)", "p(99)", "max"],
};
const failed = new Rate("failed");
const leaked = new Counter("leaked");
const saved = new Counter("orders_saved");
const t = { kitchen: new Trend("t_kitchen"), orders: new Trend("t_orders"), catalog: new Trend("t_catalog"), tables: new Trend("t_tables"), order: new Trend("t_save_order") };

export default function () {
  const me = people[(__VU - 1) % people.length];
  const base = `http://localhost:${ports[__VU % ports.length]}`;
  const params = { headers: { Cookie: `restronex_session=${me.cookie}`, "Content-Type": "application/json", Origin: base }, timeout: "20s" };
  if (__ITER === 0) sleep(Math.random() * THINK);
  const dice = Math.random();
  let kind = "kitchen";
  let res;
  if (dice < 0.12) {
    kind = "order";
    const items = [1, 2, 3].map(() => {
      const k = 1 + Math.floor(Math.random() * 80);
      return { menuItemId: `li${me.i}_${k}`, name: `Dish ${k}`, quantity: 1, unitPricePaise: 10000 + k * 100 };
    });
    const body = { outletId: `lo${me.i}`, type: "TAKEAWAY", paymentMethod: "CASH", idempotencyKey: `${exec.scenario.startTime}-${__VU}-${__ITER}`, items };
    res = http.post(`${base}/api/orders`, JSON.stringify(body), params);
    if (res.status < 300) saved.add(1);
  } else if (dice < 0.5) res = http.get(`${base}/api/kds`, params);
  else if (dice < 0.75) (kind = "orders"), (res = http.get(`${base}/api/orders?limit=150&summary=1`, params));
  else if (dice < 0.92) (kind = "tables"), (res = http.get(`${base}/api/tables`, params));
  else (kind = "catalog"), (res = http.get(`${base}/api/pos/catalog`, params));

  t[kind].add(res.timings.duration);
  failed.add(!check(res, { "answered": (r) => r.status >= 200 && r.status < 300 }));
  // Every row of another restaurant would carry its id
  const ids = String(res.body || "").match(/"tenantId":"(lt\d+)"/g) || [];
  if (ids.some((x) => x !== `"tenantId":"lt${me.i}"`)) leaked.add(1);
  sleep(THINK * (0.5 + Math.random()));
}
