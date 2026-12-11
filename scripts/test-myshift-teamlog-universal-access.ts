/**
 * My Shift / Team Log universal employee access + deletion matrix.
 * Run: npm run test:myshift-teamlog-access
 */
import assert from "node:assert/strict";
import {
  accessFromLegacyRole,
  canAccessAdminTab,
  canAccessFrontDeskLogForRole,
  canCreateFrontDeskLogForRole,
  canEditFrontDeskLogForRole,
  hasPermission
} from "@/lib/admin/permissions";
import { canDeleteAnyFrontDeskLog, canDeleteFrontDeskLogEntry } from "@/lib/staff/front-desk-log";
import {
  assertStaffOpsPostAuthorized,
  buildUserInteractionsCapabilities,
  StaffOpsAuthorizationError
} from "@/lib/user-interactions/staff-ops-auth";

const ACTIVE_EMPLOYEE_ROLES = [
  "owner_admin",
  "manager_admin",
  "assistant_manager",
  "front_desk_coordinator",
  "team_leader",
  "trainer",
  "groomer",
  "daycare",
  "driver",
  "hiker",
  "overnight",
  "maintenance",
  "staff",
  "marketing",
  "viewer",
  "unknown_new_hire_role"
] as const;

const DELETE_AUTHORIZED = new Set([
  "owner_admin",
  "manager_admin",
  "assistant_manager",
  "super_admin",
  "admin",
  "management"
]);

const sample = { created_by: "emp@fitdog.com", submitted_by: "emp@fitdog.com" };

for (const role of ACTIVE_EMPLOYEE_ROLES) {
  const access = accessFromLegacyRole(null, null, role);
  assert.equal(hasPermission(access, "view_my_shift"), true, `${role} has My Shift`);
  assert.equal(canAccessAdminTab(access, "my_shift", role, "staff"), true, `${role} opens My Shift tab`);
  assert.equal(canAccessFrontDeskLogForRole(role), true, `${role} views Team Log`);
  assert.equal(canAccessAdminTab(access, "crossover_communication", role, "staff"), true, `${role} opens Team Log tab`);
  assert.equal(canCreateFrontDeskLogForRole(role), true, `${role} creates Team Log`);
  assert.equal(canEditFrontDeskLogForRole(role), true, `${role} edits Team Log`);

  const caps = buildUserInteractionsCapabilities(access, role);
  assert.equal(caps.canCreateNote, true, `${role} capability create`);
  assertStaffOpsPostAuthorized(access, role, "create_crossover", { details: "QA note" });

  const mayDelete = DELETE_AUTHORIZED.has(role);
  assert.equal(caps.canDeleteNote, mayDelete, `${role} delete capability`);
  assert.equal(canDeleteAnyFrontDeskLog(role), mayDelete, `${role} delete-any`);
  assert.equal(
    canDeleteFrontDeskLogEntry(sample, { email: "emp@fitdog.com", adminUserId: null, role }),
    mayDelete,
    `${role} ownership never overrides delete policy`
  );

  if (mayDelete) {
    assertStaffOpsPostAuthorized(access, role, "delete_crossover", { id: "qa-1" });
  } else {
    assert.throws(
      () => assertStaffOpsPostAuthorized(access, role, "delete_crossover", { id: "qa-1" }),
      StaffOpsAuthorizationError,
      `${role} direct delete API denied`
    );
  }
}

// Null/blank legacy roles normalize to viewer so active employees keep create access.
// Unauthenticated callers are still blocked by session/API gates, not this helper.
assert.equal(canCreateFrontDeskLogForRole(null), true, "null role maps to viewer create access");
assert.equal(canCreateFrontDeskLogForRole(""), true, "blank role maps to viewer create access");
assert.equal(canDeleteAnyFrontDeskLog(null), false, "null role cannot delete");
assert.equal(canDeleteAnyFrontDeskLog(""), false, "empty role cannot delete");

console.log("test-myshift-teamlog-universal-access: all assertions passed");
