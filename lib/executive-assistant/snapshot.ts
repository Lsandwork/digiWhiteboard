import { buildOperationalRegister } from "@/lib/executive-assistant/register";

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
  outages: string[];
};

export async function buildManagementSnapshot(supabase: SupabaseClient): Promise<ManagementSnapshot> {
  const register = await buildOperationalRegister(supabase);
  const urgentSupport = register.rows
    .filter((r) => r.source.includes("complaint") || r.source.includes("request") || r.source === "employee_write_up")
    .filter((r) => r.lifecycle !== "resolved")
    .filter((r) => r.priority === "Urgent" || r.priority === "High")
    .slice(0, 12)
    .map((r) => `${r.title} (${r.priority})`);
  const criticalTeamLog = register.rows
    .filter((r) => r.source === "team_log")
    .filter((r) => r.priority === "Critical" || r.priority === "Urgent")
    .slice(0, 12)
    .map((r) => r.title);
  const criticalIssues = register.rows
    .filter((r) => r.source === "active_issue")
    .slice(0, 12)
    .map((r) => r.title);
  const fitdogUrgent = register.rows.filter((r) => r.source === "fitdog_alert").slice(0, 8).map((r) => r.title);

  const agendaHints: string[] = [];
  if (urgentSupport.length) agendaHints.push(`Review ${urgentSupport.length} urgent/high support items`);
  if (criticalTeamLog.length) agendaHints.push("Team Log escalations need GM eyes");
  if (criticalIssues.length) agendaHints.push("Active issues flagged critical/high");
  if (fitdogUrgent.length) agendaHints.push("Fitdog payment/ops alerts in urgent queue");
  agendaHints.push(...register.missingExpectations.slice(0, 3));

  return {
    openSupportCount: register.summary.openSupport,
    urgentSupport,
    openTeamLog: register.summary.openTeamLog,
    criticalTeamLog,
    openFollowUps: register.summary.openFollowUps,
    openActiveIssues: register.summary.openIssues,
    criticalIssues,
    fitdogOpenAlerts: register.summary.openFitdogAlerts,
    fitdogUrgent,
    agendaHints,
    patternHints: register.outages,
    outages: register.outages
  };
}