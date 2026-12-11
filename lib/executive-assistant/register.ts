import { listOpenAlerts } from "@/lib/fitdog-ops/store";
import { listRecentShiftHandoffs } from "@/lib/ops-command-center/overnight-handoff";
import { adminDeepLink } from "@/lib/executive-assistant/deep-links";
import type { OperationalRegister, RegisterRow, SourceFreshness } from "@/lib/executive-assistant/register-types";
import { BRIEFING_SLOT_SCHEDULE, pacificWallClock } from "@/lib/executive-assistant/pacific-schedule";
import type { ExecutiveBriefingSlot } from "@/lib/executive-assistant/types";
import { listStaffOps, type StaffOpsState, type CrossoverMessage } from "@/lib/staff/admin-ops";
import { listAllManagementReports, type ManagementReport } from "@/lib/staff/management-reports";
import { listStaffPushNotices } from "@/lib/staff/push-notices";
import { canonicalSupportStatus, isOpenWorkflowStatus } from "@/lib/staff/support-workflow";
import { isStaffOpsStatusOpen } from "@/lib/user-interactions/lifecycle";
import { loadModuleFreshness } from "@/lib/executive-assistant/source-freshness";

type SupabaseClient = ReturnType<typeof import("@/lib/supabase/server").getServiceSupabase>;

function parseTime(iso: string | null | undefined): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

function lifecycleSince(
  item: { created_at: string; updated_at?: string | null; resolved_at?: string | null },
  sinceMs: number,
  isOpen: boolean
): RegisterRow["lifecycle"] {
  if (!isOpen && parseTime(item.resolved_at) >= sinceMs) return "resolved";
  if (parseTime(item.created_at) >= sinceMs) return "new";
  if (parseTime(item.updated_at) >= sinceMs) return "updated";
  return "carried";
}

function row(input: Omit<RegisterRow, "deepLink"> & { tab: string; extra?: Record<string, string> }): RegisterRow {
  return { ...input, deepLink: adminDeepLink(input.tab, input.extra) };
}

async function safe<T>(
  source: string,
  run: () => Promise<T>
): Promise<{ value: T | null; freshness: SourceFreshness }> {
  const loadedAt = new Date().toISOString();
  try {
    const value = await run();
    const count = Array.isArray(value) ? value.length : value ? 1 : 0;
    return { value, freshness: { source, ok: true, error: null, loadedAt, rowCount: count } };
  } catch (error) {
    return {
      value: null,
      freshness: {
        source,
        ok: false,
        error: error instanceof Error ? error.message : "load failed",
        loadedAt,
        rowCount: null
      }
    };
  }
}

export async function getLastBriefingBoundary(supabase: SupabaseClient): Promise<string | null> {
  const { data } = await supabase
    .from("executive_assistant_briefing_runs")
    .select("created_at")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.created_at ?? null;
}

function shiftNotesSince(ops: StaffOpsState, sinceMs: number, linkedTeamLogIds: Set<string>): RegisterRow[] {
  const notes: RegisterRow[] = [];
  for (const reply of ops.crossover_message_replies) {
    if (parseTime(reply.created_at) < sinceMs) continue;
  const parent = ops.crossover_messages.find((m) => m.id === reply.crossover_message_id);
    if (!parent) continue;
    if (linkedTeamLogIds.has(parent.id)) continue;
    notes.push(
      row({
        id: reply.id,
        source: "shift_note",
        sourceId: reply.id,
        lifecycle: "new",
        status: "note",
        title: parent.subject,
        summary: reply.message.slice(0, 280),
        createdAt: reply.created_at,
        updatedAt: reply.created_at,
        resolvedAt: null,
        priority: parent.priority,
        tab: "user_interactions"
      })
    );
  }
  return notes;
}

function teamLogRows(messages: CrossoverMessage[], sinceMs: number): RegisterRow[] {
  return messages.map((m) => {
    const open = isStaffOpsStatusOpen(m.status);
    return row({
      id: m.id,
      source: "team_log",
      sourceId: m.id,
      lifecycle: lifecycleSince(m, sinceMs, open),
      status: m.status,
      title: m.subject,
      summary: (m.details || m.message || "").slice(0, 280),
      createdAt: m.created_at,
      updatedAt: m.updated_at,
      resolvedAt: m.resolved_at,
      priority: m.priority,
      tab: "user_interactions"
    });
  });
}

function supportRows(reports: ManagementReport[], sinceMs: number): RegisterRow[] {
  return reports.map((r) => {
    const wf = canonicalSupportStatus(r.admin_status ?? r.status);
    const open = isOpenWorkflowStatus(wf);
    const updatedAt = r.updated_at || r.created_at;
    return row({
      id: r.id,
      source: r.report_type,
      sourceId: r.id,
      lifecycle: lifecycleSince({ created_at: r.created_at, updated_at: updatedAt, resolved_at: r.closed_at ?? r.resolved_at }, sinceMs, open),
      status: wf,
      title: r.title,
      summary: (r.summary || "").slice(0, 280),
      createdAt: r.created_at,
      updatedAt: updatedAt,
      resolvedAt: r.closed_at ?? r.resolved_at ?? null,
      priority: r.priority ?? "Normal",
      tab: "complaint_review"
    });
  });
}

export async function buildOperationalRegister(
  supabase: SupabaseClient,
  options?: { sinceIso?: string | null }
): Promise<OperationalRegister> {
  const sinceIso = options?.sinceIso ?? (await getLastBriefingBoundary(supabase));
  const sinceMs = sinceIso ? parseTime(sinceIso) : 0;
  const generatedAt = new Date().toISOString();
  const freshness: SourceFreshness[] = [];
  const outages: string[] = [];
  const rows: RegisterRow[] = [];
  const missingExpectations: string[] = [];

  const opsResult = await safe("staff_admin_ops", () => listStaffOps(supabase));
  freshness.push(opsResult.freshness);
  if (!opsResult.freshness.ok || !opsResult.value) {
    outages.push("Team Log / follow-ups / issues unavailable (staff_admin_ops load failed).");
  }
  const ops = opsResult.value;

  const reportsResult = await safe("management_reports", () => listAllManagementReports(supabase));
  freshness.push(reportsResult.freshness);
  if (!reportsResult.freshness.ok) outages.push("Complaints/requests unavailable.");
  const reports = reportsResult.value ?? [];

  const alertsResult = await safe("fitdog_operations_alerts", () => listOpenAlerts(supabase));
  freshness.push(alertsResult.freshness);
  if (!alertsResult.freshness.ok) outages.push("Fitdog ops alerts unavailable.");
  const fitdogAlerts = alertsResult.value ?? [];

  const noticesResult = await safe("staff_push_notices", async () => {
    const all = await listStaffPushNotices(supabase, 80);
    return all.filter((n) => n.is_active);
  });
  freshness.push(noticesResult.freshness);
  if (!noticesResult.freshness.ok) outages.push("Active push notices unavailable.");
  const notices = noticesResult.value ?? [];

  const handoffsResult = await safe("ops_shift_handoffs", () => listRecentShiftHandoffs(20));
  freshness.push(handoffsResult.freshness);
  if (!handoffsResult.freshness.ok) outages.push("Shift handoff / TL reports unavailable.");
  const handoffs = handoffsResult.value ?? [];

  const bodyChecksResult = await safe("body_check_reports", async () => {
    const { data, error } = await supabase
      .from("body_check_reports")
      .select("id, dog_name, severity, follow_up_status, inspected_at, updated_at")
      .order("inspected_at", { ascending: false })
      .limit(40);
    if (error) throw error;
    return data ?? [];
  });
  freshness.push(bodyChecksResult.freshness);
  if (!bodyChecksResult.freshness.ok) outages.push("Body checks module unavailable.");
  const bodyChecks = bodyChecksResult.value ?? [];

  const trackIncidentsResult = await safe("track_incidents", async () => {
    const { data, error } = await supabase
      .from("track_incidents")
      .select("id, title, status, severity, created_at, updated_at")
      .order("created_at", { ascending: false })
      .limit(40);
    if (error) throw error;
    return data ?? [];
  });
  freshness.push(trackIncidentsResult.freshness);
  if (!trackIncidentsResult.freshness.ok) outages.push("Track incidents module unavailable.");
  const trackIncidents = trackIncidentsResult.value ?? [];

  const moduleFreshness = await loadModuleFreshness(supabase);

  if (ops) {
    const openTeamLog = ops.crossover_messages.filter((m) => isStaffOpsStatusOpen(m.status));
    const teamIds = new Set(openTeamLog.map((m) => m.id));
    rows.push(...teamLogRows(openTeamLog, sinceMs));
    rows.push(...shiftNotesSince(ops, sinceMs, teamIds));

    for (const f of ops.owner_follow_ups.filter((m) => isStaffOpsStatusOpen(m.status))) {
      rows.push(
        row({
          id: f.id,
          source: "owner_follow_up",
          sourceId: f.id,
          lifecycle: lifecycleSince(f, sinceMs, true),
          status: f.status,
          title: f.subject,
          summary: `${f.owner_name}${f.dog_name ? ` / ${f.dog_name}` : ""}`,
          createdAt: f.created_at,
          updatedAt: f.updated_at,
          resolvedAt: f.resolved_at,
          priority: f.priority,
          tab: "owner_follow_up"
        })
      );
    }

    for (const issue of ops.active_issues.filter((m) => isStaffOpsStatusOpen(m.status))) {
      rows.push(
        row({
          id: issue.id,
          source: "active_issue",
          sourceId: issue.id,
          lifecycle: lifecycleSince(issue, sinceMs, true),
          status: issue.status,
          title: issue.title,
          summary: issue.notes?.slice(0, 280) || issue.category,
          createdAt: issue.created_at,
          updatedAt: issue.updated_at,
          resolvedAt: issue.resolved_at,
          priority: issue.priority,
          tab: "active_issues"
        })
      );
    }

    for (const log of ops.activity_logs.filter((a) => parseTime(a.created_at) >= sinceMs).slice(0, 40)) {
      if (!/management|shift_log|support|complaint|issue/i.test(log.activity_type)) continue;
      rows.push(
        row({
          id: log.id,
          source: "management_action",
          sourceId: log.source_id || log.id,
          lifecycle: "new",
          status: log.activity_type,
          title: log.title,
          summary: log.description?.slice(0, 280) || "",
          createdAt: log.created_at,
          updatedAt: log.created_at,
          resolvedAt: null,
          priority: null,
          tab: "notifications"
        })
      );
    }
  }

  const openReports = reports.filter((r) => isOpenWorkflowStatus(canonicalSupportStatus(r.admin_status ?? r.status)));
  rows.push(...supportRows(reports, sinceMs));

  for (const notice of notices) {
    const urgent = notice.priority === "urgent" || notice.display_mode === "urgent";
    rows.push(
      row({
        id: notice.id,
        source: "push_notice",
        sourceId: notice.id,
        lifecycle: parseTime(notice.pushed_at) >= sinceMs ? "new" : "carried",
        status: notice.is_active ? "active" : "inactive",
        title: notice.title,
        summary: notice.message?.slice(0, 280) || notice.notice_type || "notice",
        createdAt: notice.pushed_at ?? null,
        updatedAt: notice.pushed_at ?? null,
        resolvedAt: notice.cleared_at ?? null,
        priority: urgent ? "Urgent" : notice.priority,
        tab: "push_notices"
      })
    );
  }

  for (const alert of fitdogAlerts) {
    rows.push(
      row({
        id: alert.id,
        source: "fitdog_alert",
        sourceId: alert.id,
        lifecycle: parseTime(alert.detected_at) >= sinceMs ? "new" : "carried",
        status: alert.status,
        title: `${alert.alert_type} — ${alert.owner_name}`,
        summary: alert.failure_reason?.slice(0, 280) || alert.service_name || "",
        createdAt: alert.created_at,
        updatedAt: alert.updated_at,
        resolvedAt: alert.resolved_at,
        priority: alert.severity,
        tab: "fitdog_alerts"
      })
    );
  }

  for (const check of bodyChecks) {
    const open = check.follow_up_status === "required";
    rows.push(
      row({
        id: String(check.id),
        source: "body_check",
        sourceId: String(check.id),
        lifecycle: parseTime(check.inspected_at) >= sinceMs ? "new" : open ? "carried" : "resolved",
        status: String(check.follow_up_status ?? "unknown"),
        title: `Body check — ${check.dog_name ?? "dog"}`,
        summary: String(check.severity ?? ""),
        createdAt: check.inspected_at,
        updatedAt: check.updated_at ?? check.inspected_at,
        resolvedAt: open ? null : check.updated_at,
        priority: check.severity,
        tab: "body_checks"
      })
    );
  }

  for (const inc of trackIncidents) {
    const status = String(inc.status ?? "");
    const open = !/resolved|closed|archived/i.test(status);
    rows.push(
      row({
        id: String(inc.id),
        source: "track_incident",
        sourceId: String(inc.id),
        lifecycle: lifecycleSince(
          { created_at: inc.created_at, updated_at: inc.updated_at, resolved_at: null },
          sinceMs,
          open
        ),
        status,
        title: String(inc.title ?? "Incident"),
        summary: String(inc.severity ?? ""),
        createdAt: inc.created_at,
        updatedAt: inc.updated_at,
        resolvedAt: null,
        priority: inc.severity,
        tab: "track_incidents"
      })
    );
  }

  for (const handoff of handoffs) {
    const created = String(handoff.created_at ?? "");
    rows.push(
      row({
        id: String(handoff.id),
        source: "shift_handoff",
        sourceId: String(handoff.id),
        lifecycle: parseTime(created) >= sinceMs ? "new" : "carried",
        status: handoff.acknowledged_at ? "acknowledged" : "submitted",
        title: `Handoff ${handoff.from_shift} → ${handoff.to_shift}`,
        summary: String(handoff.summary ?? "").slice(0, 280),
        createdAt: created,
        updatedAt: String(handoff.updated_at ?? created),
        resolvedAt: handoff.acknowledged_at ? String(handoff.acknowledged_at) : null,
        priority: "High",
        tab: "shift_handoff"
      })
    );
  }

  const clock = pacificWallClock();
  const hour = clock.hour;
  if (hour >= 14 && !handoffs.some((h) => String(h.created_at).startsWith(clock.dateKey))) {
    missingExpectations.push(`No AM/PM team lead shift handoff recorded yet for ${clock.dateKey} (Pacific).`);
  }

  const nextBriefingSlots: OperationalRegister["nextBriefingSlots"] = (
    Object.keys(BRIEFING_SLOT_SCHEDULE) as ExecutiveBriefingSlot[]
  ).map((slot) => ({
    slot,
    pacificDate: clock.dateKey,
    label: `${slot} ${BRIEFING_SLOT_SCHEDULE[slot].hour}:${String(BRIEFING_SLOT_SCHEDULE[slot].minute).padStart(2, "0")} PT`
  }));

  const staleWarnings = moduleFreshness.map((m) => m.staleWarning).filter(Boolean) as string[];

  return {
    generatedAt,
    sinceIso,
    rows: rows.sort((a, b) => parseTime(b.updatedAt) - parseTime(a.updatedAt)),
    freshness,
    moduleFreshness,
    outages: [...outages, ...staleWarnings],
    summary: {
      openTeamLog: ops?.crossover_messages.filter((m) => isStaffOpsStatusOpen(m.status)).length ?? 0,
      openSupport: openReports.length,
      openIssues: ops?.active_issues.filter((m) => isStaffOpsStatusOpen(m.status)).length ?? 0,
      openFollowUps: ops?.owner_follow_ups.filter((m) => isStaffOpsStatusOpen(m.status)).length ?? 0,
      activeNotices: notices.length,
      openFitdogAlerts: fitdogAlerts.length
    },
    missingExpectations,
    nextBriefingSlots,
    lastBriefingAt: sinceIso
  };
}