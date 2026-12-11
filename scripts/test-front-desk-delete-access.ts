import assert from "node:assert/strict";
import { canDeleteAnyFrontDeskLog, canDeleteFrontDeskLogEntry } from "@/lib/staff/front-desk-log";

const entry = {
  created_by: "alex@fitdog.com",
  submitted_by: "alex@fitdog.com"
};

const STANDARD_EMPLOYEE_ROLES = [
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
  "viewer",
  "marketing",
  "staff_viewer",
  "unknown_floor_role"
] as const;

const MANAGEMENT_DELETE_ROLES = [
  "owner_admin",
  "manager_admin",
  "assistant_manager",
  "super_admin",
  "admin",
  "management"
] as const;

for (const role of STANDARD_EMPLOYEE_ROLES) {
  assert.equal(
    canDeleteFrontDeskLogEntry(entry, { email: "alex@fitdog.com", adminUserId: null, role }),
    false,
    `${role} cannot delete own entry`
  );
  assert.equal(
    canDeleteFrontDeskLogEntry(entry, { email: "other@fitdog.com", adminUserId: null, role }),
    false,
    `${role} cannot delete others' entry`
  );
  assert.equal(canDeleteAnyFrontDeskLog(role), false, `${role} is not a delete-any role`);
}

for (const role of MANAGEMENT_DELETE_ROLES) {
  assert.equal(
    canDeleteFrontDeskLogEntry(entry, { email: "boss@fitdog.com", adminUserId: null, role }),
    true,
    `${role} can delete any entry`
  );
  assert.equal(canDeleteAnyFrontDeskLog(role), true, `${role} is a delete-any role`);
}

assert.equal(
  canDeleteFrontDeskLogEntry(
    { created_by: "user-123", submitted_by: null },
    { email: null, adminUserId: "user-123", role: "trainer" }
  ),
  false,
  "ownership by admin user id does not grant deletion"
);

assert.equal(canDeleteAnyFrontDeskLog(null), false, "missing role cannot delete");
assert.equal(canDeleteAnyFrontDeskLog(""), false, "empty role cannot delete");
assert.equal(
  canDeleteFrontDeskLogEntry(entry, { email: "alex@fitdog.com", adminUserId: null, role: null }),
  false,
  "null role cannot delete even as creator"
);

console.log("front desk delete access tests passed");
