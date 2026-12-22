/** Every hour's sales reach the dashboard's hourly graph, including those before 10 in the morning. */
import assert from "node:assert/strict";
import fs from "node:fs";
import { getTimeZoneHour } from "../src/lib/timezone";

const IST = "Asia/Kolkata";
for (let h = 0; h < 24; h++) {
  const sale = new Date(Date.UTC(2026, 11, 23, h, 10) - 5.5 * 3_600_000);
  assert.equal(getTimeZoneHour(sale, IST), h, `a sale at ${h}:10 in India belongs to hour ${h}`);
}
const page = fs.readFileSync("src/app/app/dashboard/page.tsx", "utf8");
assert.match(page, /trendBuckets\[String\(h\)\]/, "the graph names its hours 0 to 23");
assert.match(page, /String\(getTimeZoneHour\(orderDate, tz\)\)/, "the graph looks orders up by the same names");
console.log("Dashboard hours: 26 checks passed");
