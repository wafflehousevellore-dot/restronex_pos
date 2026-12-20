/**
 * FRD-AUTH-02: every role an administrator can assign must grant permissions.
 *   npx tsx scripts/test-frd-assignable-roles.ts
 * Pure checks (no database or network).
 */
import assert from "assert";
import fs from "fs";
import path from "path";
import { STAFF_ROLES, getEffectivePermissions } from "../src/lib/permissions";

let n = 0;
const ok = (m: string) => {
  n += 1;
  console.log(`  ✓ ${m}`);
};
const read = (p: string) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

for (const role of STAFF_ROLES) assert.ok(getEffectivePermissions(role).length > 0, `${role} must grant permissions`);
ok(`all ${STAFF_ROLES.length} STAFF_ROLES grant permissions (${STAFF_ROLES.join(", ")})`);

for (const role of ["HEAD_OFFICE", "OUTLET_MANAGER", "ORG_ADMIN", "KITCHEN"]) {
  assert.strictEqual(getEffectivePermissions(role).length, 0);
  assert.ok(!(STAFF_ROLES as readonly string[]).includes(role));
}
ok("roles without a permission set (HEAD_OFFICE, OUTLET_MANAGER, ORG_ADMIN, KITCHEN) are not assignable");

const api = read("src/app/api/platform/users/route.ts");
assert.ok(/const allowedTenantRoles: readonly string\[\] = STAFF_ROLES;/.test(api));
assert.ok(!/"HEAD_OFFICE", "OUTLET_MANAGER"/.test(api));
ok("platform users API validates roles against STAFF_ROLES");

const ui = read("src/app/platform/users/UsersAdminClient.tsx");
assert.ok(/const ROLE_OPTIONS: readonly string\[\] = STAFF_ROLES;/.test(ui));
assert.ok(ui.includes("(no permissions)"));
ok("platform users UI offers only STAFF_ROLES and labels a legacy role honestly");

console.log(`\nassignable roles: ${n} checks passed`);
