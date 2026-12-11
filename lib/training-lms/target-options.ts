import {
  DEPARTMENT_LABELS,
  ROLE_LABELS,
  type DepartmentKey,
  roleKeyToLegacyRole,
  type RoleKey
} from "@/lib/admin/permissions";

/** Roles that may receive published training (legacy admin_users.role values). */
const ASSIGNABLE_ROLE_KEYS: RoleKey[] = [
  "management",
  "front_desk_coordinator",
  "team_leader",
  "groomer",
  "daycare",
  "trainer",
  "driver",
  "hiker",
  "overnight",
  "maintenance",
  "staff",
  "marketing"
];

export const TRAINING_TARGET_ROLE_OPTIONS = ASSIGNABLE_ROLE_KEYS.map((key) => ({
  value: roleKeyToLegacyRole(key),
  label: ROLE_LABELS[key]
}));

export const TRAINING_TARGET_DEPARTMENT_OPTIONS = (Object.keys(DEPARTMENT_LABELS) as DepartmentKey[]).map((key) => ({
  value: key,
  label: DEPARTMENT_LABELS[key]
}));