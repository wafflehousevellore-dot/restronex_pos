/**
 * Final handover audit: staff added in the onboarding wizard must receive a role that has a
 * permission set. Previously "Manager" saved OUTLET_MANAGER and "Kitchen Chef" saved KITCHEN,
 * neither of which grants any permission, so those staff were locked out.
 *   npx tsx scripts/test-onboarding-staff-roles.ts
 * Pure checks; no database or network.
 */
import assert from "assert";
import fs from "fs";
import path from "path";
import {
  ASSIGNABLE_STAFF_ROLES,
  getEffectivePermissions,
  normalizeAssignableStaffRole,
} from "../src/lib/permissions";

function main() {
  let n = 0;
  const ok = (m: string) => {
    n += 1;
    console.log(`  ✓ ${m}`);
  };

  for (const role of ASSIGNABLE_STAFF_ROLES) {
    assert.ok(getEffectivePermissions(role).length > 0, `${role} must have permissions`);
    assert.strictEqual(normalizeAssignableStaffRole(role), role);
    assert.strictEqual(normalizeAssignableStaffRole(role.toLowerCase()), role);
  }
  ok("every assignable role has a non-empty permission set and maps to itself");

  assert.strictEqual(normalizeAssignableStaffRole("OUTLET_MANAGER"), "MANAGER");
  assert.strictEqual(normalizeAssignableStaffRole("KITCHEN"), "KITCHEN_STAFF");
  ok("legacy values OUTLET_MANAGER and KITCHEN map to MANAGER and KITCHEN_STAFF");

  for (const bad of ["OWNER", "owner", "HEAD_OFFICE", "PLATFORM_OWNER", "ORG_ADMIN", "ADMIN", "", null, undefined, 42, "x"]) {
    assert.strictEqual(normalizeAssignableStaffRole(bad), "CASHIER", `input ${String(bad)}`);
  }
  ok("privileged, unknown or empty roles fall back to CASHIER (no escalation)");

  const page = fs.readFileSync(path.join(__dirname, "../src/app/app/onboarding/page.tsx"), "utf8");
  const select = page.slice(page.indexOf("copy[i].role = e.target.value"));
  const options = [...select.slice(0, select.indexOf("</select>")).matchAll(/<option value="([A-Z_]+)"/g)].map((m) => m[1]);
  assert.ok(options.length >= 4, `expected the staff role options, got ${options.join(",")}`);
  for (const value of options) {
    assert.strictEqual(normalizeAssignableStaffRole(value), value, `onboarding option ${value} must be stored as-is`);
    assert.ok(getEffectivePermissions(value).length > 0, `onboarding option ${value} must grant permissions`);
  }
  ok(`onboarding staff options (${options.join(", ")}) are all roles with permissions`);

  const route = fs.readFileSync(path.join(__dirname, "../src/app/api/onboarding/step/route.ts"), "utf8");
  assert.ok(route.includes("normalizeAssignableStaffRole(st.role)"), "onboarding step 6 must normalise roles");
  ok("onboarding API normalises the submitted role before storing it");

  console.log(`\nonboarding staff roles: ${n} checks passed`);
}

main();
