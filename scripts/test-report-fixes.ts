/**
 * Report periods and tax number checks. No database needed.
 */
import { resolvePresetDateBounds, type DateRangePreset } from "../src/lib/enterprise-reporting";
import { isValidGstin, taxIdError } from "../src/lib/tax-ids";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`);
  }
}

const TZ = "Asia/Kolkata";
const period = (preset: DateRangePreset, at: string) => {
  const b = resolvePresetDateBounds(preset, TZ, new Date(at));
  return [b.startStr, b.endStr, b.prevStartStr, b.prevEndStr];
};

const thursday = "2026-12-24T12:00:00+05:30";
check("This Week starts on Monday", period("THIS_WEEK", thursday), ["2026-12-21", "2026-12-24", "2026-12-14", "2026-12-17"]);
check("Last Week is the week before", period("LAST_WEEK", thursday), ["2026-12-14", "2026-12-20", "2026-12-07", "2026-12-13"]);
check("This Week on a Sunday", period("THIS_WEEK", "2026-12-27T12:00:00+05:30"), ["2026-12-21", "2026-12-27", "2026-12-14", "2026-12-20"]);
check("This Week on a Monday", period("THIS_WEEK", "2026-12-28T12:00:00+05:30"), ["2026-12-28", "2026-12-28", "2026-12-21", "2026-12-21"]);
check("This Month", period("THIS_MONTH", thursday), ["2026-12-01", "2026-12-24", "2026-11-01", "2026-11-24"]);
check("Last Month is the whole calendar month", period("LAST_MONTH", thursday), ["2026-11-01", "2026-11-30", "2026-10-01", "2026-10-31"]);
check("Last Month in January", period("LAST_MONTH", "2027-01-05T12:00:00+05:30"), ["2026-12-01", "2026-12-31", "2026-11-01", "2026-11-30"]);
check("This Month never compares past the shorter month", period("THIS_MONTH", "2027-03-31T12:00:00+05:30"), ["2027-03-01", "2027-03-31", "2027-02-01", "2027-02-28"]);
check("This Quarter", period("THIS_QUARTER", thursday).slice(0, 2), ["2026-10-01", "2026-12-24"]);
check("First quarter compares with last year's", period("THIS_QUARTER", "2027-02-10T12:00:00+05:30"), ["2027-01-01", "2027-02-10", "2026-10-01", "2026-11-10"]);
check("This Year", period("THIS_YEAR", thursday), ["2026-01-01", "2026-12-24", "2025-01-01", "2025-12-24"]);
check("Just after midnight in India it is already the new month", period("THIS_MONTH", "2026-12-01T00:05:00+05:30").slice(0, 2), ["2026-12-01", "2026-12-01"]);
check("Last 7 Days still rolls", period("LAST_7_DAYS", thursday).slice(0, 2), ["2026-12-18", "2026-12-24"]);

const bounds = resolvePresetDateBounds("LAST_MONTH", TZ, new Date(thursday));
check("Last Month starts at midnight in India", bounds.startDate.toISOString(), "2026-10-31T18:30:00.000Z");
check("Last Month ends before midnight in India", bounds.endDate.toISOString(), "2026-11-30T18:29:59.999Z");

check("Real GST number accepted", isValidGstin("27AAPFU0939F1ZV"), true);
check("Wrong check digit rejected", isValidGstin("33AAAAA0000A1Z5"), false);
check("Short GST number rejected", isValidGstin("27AAPFU0939F1Z"), false);
check("Blank numbers are allowed", Boolean(taxIdError("", "")), false);
check("Wrong GST number has a message", Boolean(taxIdError("33AAAAA0000A1Z5", "")), true);
check("FSSAI needs 14 digits", [Boolean(taxIdError("", "1234567890123")), Boolean(taxIdError("", "12345678901234"))], [true, false]);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
