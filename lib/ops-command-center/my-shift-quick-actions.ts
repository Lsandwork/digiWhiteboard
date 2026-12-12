import { canAccessAdminTab, type UserAccess } from "@/lib/admin/permissions";

export type MyShiftQuickActionId =
  | "log_care"
  | "body_checks"
  | "assign_task"
  | "yard_rotation"
  | "post_notice"
  | "report_incident"
  | "end_of_shift";

export type MyShiftQuickAction = {
  id: MyShiftQuickActionId;
  label: string;
  tab: string;
  subtitle?: string;
};

const QUICK_ACTION_DEFS: MyShiftQuickAction[] = [
  { id: "log_care", label: "Log Care", tab: "ops_command_center", subtitle: "Meds / feedings" },
  { id: "body_checks", label: "Body Checks", tab: "body_checks" },
  { id: "assign_task", label: "Assign Task", tab: "user_interactions" },
  { id: "yard_rotation", label: "Yard Rotation", tab: "yard_push_notices" },
  { id: "post_notice", label: "Post Notice", tab: "push_notices" },
  { id: "report_incident", label: "Report Incident", tab: "track_incidents" },
  { id: "end_of_shift", label: "End of Shift", tab: "crossover_communication", subtitle: "Team Log handoff" }
];

export function myShiftQuickActionsForUser(
  access: UserAccess | null | undefined,
  legacyRole?: string | null
): MyShiftQuickAction[] {
  return QUICK_ACTION_DEFS.filter((action) => canAccessAdminTab(access, action.tab, legacyRole, "staff"));
}