import assert from "node:assert/strict";
import { canAccessAdminTab, accessFromLegacyRole, type RoleKey } from "../lib/admin/permissions";
import { buildStaffPanelNav } from "../lib/admin/nav-groups";

const roles: RoleKey[] = [
  "super_admin", "admin", "management", "front_desk_coordinator", "team_leader", "groomer", "daycare",
  "trainer", "driver", "hiker", "overnight", "maintenance", "staff", "viewer"
];

for (const role of roles) {
  const access = accessFromLegacyRole(`user-${role}`, `${role}@example.test`, role);
  assert.equal(canAccessAdminTab(access, "brecken", role, "staff"), true, `${role} should access Brecken AI`);
  const nav = buildStaffPanelNav(["overview", "brecken", "help"], "staff", role);
  const brecken = nav.findIndex((entry) => entry.type === "item" && entry.tab === "brecken");
  const help = nav.findIndex((entry) => entry.type === "item" && entry.tab === "help");
  assert.notEqual(brecken, -1, `${role} should see Brecken AI in staff navigation`);
  if (help >= 0) assert.ok(brecken < help, `${role} should see Brecken AI before Support`);
  assert.equal(canAccessAdminTab(access, "brecken", role, "lobby"), false);
  assert.equal(canAccessAdminTab(access, "brecken", role, "marketing"), false);
}
assert.equal(canAccessAdminTab(null, "brecken", null, "staff"), false, "anonymous access is denied");
console.log("Brecken universal authenticated staff access passed.");
