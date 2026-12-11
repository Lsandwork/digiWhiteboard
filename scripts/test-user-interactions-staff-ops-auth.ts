/**
 * User Interactions RBAC matrix (server policy helpers).
 * Run: npx tsx scripts/test-user-interactions-staff-ops-auth.ts
 */
import assert from "node:assert/strict";
import { accessFromLegacyRole } from "../lib/admin/permissions";
import {
  assertStaffOpsPostAuthorized,
  buildUserInteractionsCapabilities,
  parseStaffOpsRevision,
  StaffOpsAuthorizationError
} from "../lib/user-interactions/staff-ops-auth";

function access(role: string) {
  return accessFromLegacyRole(null, null, role);
}

function expectAllowed(role: string, action: string, body: Record<string, unknown> = {}) {
  assertStaffOpsPostAuthorized(access(role), role, action, body);
}

function expectDenied(role: string, action: string, body: Record<string, unknown> = {}) {
  assert.throws(
    () => assertStaffOpsPostAuthorized(access(role), role, action, body),
    StaffOpsAuthorizationError
  );
}

const STANDARD_CREATE_ROLES = [
  "viewer",
  "staff",
  "maintenance",
  "staff_viewer",
  "unknown_floor_role",
  "daycare",
  "driver",
  "hiker",
  "overnight",
  "groomer",
  "trainer",
  "team_leader",
  "front_desk_coordinator",
  "marketing",
  "assistant_manager",
  "manager_admin",
  "owner_admin"
] as const;

for (const role of STANDARD_CREATE_ROLES) {
  const caps = buildUserInteractionsCapabilities(access(role), role);
  assert.equal(caps.canCreateNote, true, `${role} can create notes`);
  expectAllowed(role, "create_crossover");
  expectAllowed(role, "reply_crossover");
}

for (const role of ["viewer", "staff", "maintenance", "daycare", "groomer", "trainer", "team_leader", "front_desk_coordinator"] as const) {
  const caps = buildUserInteractionsCapabilities(access(role), role);
  assert.equal(caps.canDeleteNote, false, `${role} cannot delete notes`);
  expectDenied(role, "delete_crossover", { id: "note-1" });
}

// Full admins
for (const role of ["owner_admin", "super_admin", "admin", "manager_admin"] as const) {
  const caps = buildUserInteractionsCapabilities(access(role), role);
  assert.equal(caps.canCreateFollowUp, true);
  assert.equal(caps.canCreateIssue, true);
  assert.equal(caps.canDeleteNote, true, `${role} can delete notes`);
  expectAllowed(role, "create_follow_up");
  expectAllowed(role, "update_issue", { status: "Resolved", resolution_notes: "done" });
  expectAllowed(role, "delete_crossover", { id: "note-1" });
}

for (const role of ["assistant_manager", "management"] as const) {
  const caps = buildUserInteractionsCapabilities(access(role), role);
  assert.equal(caps.canDeleteNote, true, `${role} can delete notes`);
  expectAllowed(role, "delete_crossover", { id: "note-1" });
}

// Groomer — notes only
{
  const role = "groomer";
  const caps = buildUserInteractionsCapabilities(access(role), role);
  assert.equal(caps.canCreateNote, true);
  assert.equal(caps.canCreateFollowUp, false);
  assert.equal(caps.canCreateIssue, false);
  expectAllowed(role, "create_crossover");
  expectDenied(role, "create_follow_up");
  expectDenied(role, "create_issue");
  expectDenied(role, "update_follow_up", { status: "Resolved" });
}

// Viewer / unknown — create allowed, delete denied
{
  const role = "viewer";
  const caps = buildUserInteractionsCapabilities(access(role), role);
  assert.equal(caps.canCreateNote, true);
  assert.equal(caps.canUpdateNote, true);
  assert.equal(caps.canDeleteNote, false);
  expectAllowed(role, "create_crossover");
  expectAllowed(role, "update_crossover", { assigned_to: "Sam" });
  expectDenied(role, "delete_crossover", { id: "note-1" });
}

// Coordinator — follow-ups and issues; no delete
{
  const role = "front_desk_coordinator";
  const caps = buildUserInteractionsCapabilities(access(role), role);
  assert.equal(caps.canCreateFollowUp, true);
  assert.equal(caps.canCompleteFollowUp, true);
  assert.equal(caps.canDeleteNote, false);
  expectAllowed(role, "create_follow_up");
  expectAllowed(role, "update_follow_up", { status: "Resolved" });
  expectAllowed(role, "update_follow_up", { status: "Resolved", resolution_notes: "Called owner." });
  expectDenied(role, "delete_crossover", { id: "note-1" });
}

// Team Lead — create yes, delete no
{
  const role = "team_leader";
  const caps = buildUserInteractionsCapabilities(access(role), role);
  assert.equal(caps.canCreateNote, true);
  assert.equal(caps.canDeleteNote, false);
  expectDenied(role, "delete_crossover", { id: "note-1" });
}

// Groomer may assign notes when edit permission is granted
{
  const role = "groomer";
  expectAllowed(role, "update_crossover", { assigned_to: "Sam" });
}

expectAllowed("front_desk_coordinator", "create_crossover_bulk", {
  entries: [{ subject: "Handoff", details: "Note", create_owner_follow_up: true }]
});
expectDenied("groomer", "create_crossover_bulk", {
  entries: [{ subject: "Handoff", details: "Note", create_active_issue: true }]
});

assert.equal(parseStaffOpsRevision({ staff_ops_revision: 12 }), 12);
assert.equal(parseStaffOpsRevision({ staff_ops_revision: "7" }), 7);
assert.equal(parseStaffOpsRevision({}), undefined);
assert.equal(parseStaffOpsRevision({ staff_ops_revision: -1 }), undefined);

// Trainer — create notes, not follow-ups
{
  const role = "trainer";
  const caps = buildUserInteractionsCapabilities(access(role), role);
  assert.equal(caps.canCreateNote, true);
  expectDenied(role, "create_follow_up");
}

console.log("test-user-interactions-staff-ops-auth: all assertions passed");
