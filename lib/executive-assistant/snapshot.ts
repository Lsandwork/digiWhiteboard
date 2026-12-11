import { listOpenAlerts } from "@/lib/fitdog-ops/store";
import { listAllManagementReports } from "@/lib/staff/management-reports";
import { listStaffOps, type StaffOpsState } from "@/lib/staff/admin-ops";
import { canonicalSupportStatus, isOpenWorkflowStatus } from "@/lib/staff/support-workflow";
import { isStaffOpsStatusOpen } from "@/lib/user-interactions/lifecycle";
import { pacificTodayKey } from "@/lib/user-interactions/pacific";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

export type ManagementSnapshot = {
  openSupportCount: number;
  urgentSupport: string[];
  openTeamLog: number;
  criticalTeamLog: string[];
  openFollowUps: number;
  openActiveIssues: number;
  criticalIssues: string[];
  fitdogOpenAlerts: number;
  fitdogUrgent: string[];
  agendaHints: string[];
  patternHints: string[];
};

function openCrossover(state: StaffOpsState) {
  return state.crossover_messages.filter((m) => isStaffOpsStatusOpen(m.status));
}

function openFollowUps(state: StaffOpsState) {
  return state.owner_follow_ups.filter((m) => isStaffOpsStatusOpen(m.status));
}

function openIssues(state: StaffOpsState) {
  return state.active_issues.filter((m) => isStaffOpsStatusOpen(m.status));
}

export async function buildManagementSnapshot(supabase: SupabaseClient): Promise<ManagementSnapshot> {
  const [ops, reports, fitdogAlerts] = await Promise.all([
    listStaffOps(supabase),
    listAllManagementReports(supabase),
    listOpenAlerts(supabase)
  ]);

  const openReports = reports.filter((r) => {
    const status = canonicalSupportStatus(r.admin_status ?? r.status);
    return isOpenWorkflowStatus(status);
  });
  const urgentSupport = openReports
    .filter((r) => r.priority === "Urgent" || r.priority === "High")
    .slice(0, 8)
    .map((r) => `${r.title} (${r.priority ?? "Normal"})`);

  const teamLog = openCrossover(ops);
  const criticalTeamLog = teamLog
    .filter((m) => m.priority === "Critical" || m.urgent || m.needs_management_review)
    .slice(0, 8)
    .map((m) => m.subject);

  const issues = openIssues(ops);
  const criticalIssues = issues
    .filter((i) => i.priority === "Critical" || i.priority === "High")
    .slice(0, 8)
    .map((i) => i.title);

  const fitdogUrgent = fitdogAlerts
    .filter((a) => a.severity === "critical" || a.severity === "high")
    .slice(0, 6)
    .map((a) => `${a.alert_type} — ${a.owner_name}${a.dog_name ? ` (${a.dog_name})` : ""}`);

  const agendaHints: string[] = [];
  if (urgentSupport.length) agendaHints.push(`Review ${urgentSupport.length} urgent/high support items`);
  if (criticalTeamLog.length) agendaHints.push("Team Log escalations need GM eyes");
  if (criticalIssues.length) agendaHints.push("Active issues flagged critical/high");
  if (fitdogUrgent.length) agendaHints.push("Fitdog payment/ops alerts in urgent queue");

  const patternHints: string[] = [];
  const today = pacificTodayKey();
  const createdToday = openReports.filter((r) => r.created_at.slice(0, 10) <= today).length;
  if (createdToday >= 3) patternHints.push(`${createdToday} open support cases are active — elevated intake volume today.`);

  return {
    openSupportCount: openReports.length,
    urgentSupport,
    openTeamLog: teamLog.length,
    criticalTeamLog,
    openFollowUps: openFollowUps(ops).length,
    openActiveIssues: issues.length,
    criticalIssues,
    fitdogOpenAlerts: fitdogAlerts.length,
    fitdogUrgent,
    agendaHints,
    patternHints
  };
}