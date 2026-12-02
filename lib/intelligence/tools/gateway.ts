/**
 * Secure intelligence tool gateway — read-only operational data with agent allowlists.
 * No unrestricted SQL or arbitrary HTTP.
 */

import { agentMayUseTool } from "@/lib/intelligence/agents";
import { isXaiExternalSearchEnabled } from "@/lib/intelligence/config";
import { castTvMediaCounts } from "@/lib/cast-tv/admin-list";
import { loadCastTvMedia } from "@/lib/cast-tv/media";
import { loadBodyCheckRoster } from "@/lib/body-checks/gingr";
import { countRoster } from "@/lib/body-checks/roster";
import { reportStats } from "@/lib/body-checks/store";
import { getLiveFleetSnapshot } from "@/lib/live-fleet/service";
import { loadOpsCommandCenterSnapshot } from "@/lib/ops-command-center/snapshot";
import { loadStaffSupportInbox, type SupportInboxRow } from "@/lib/staff/management-support-admin";
import { isOpenWorkflowStatus, canonicalSupportStatus } from "@/lib/staff/support-workflow";
import { STAFF_TRAINING_COURSES } from "@/lib/staff-training/catalog";
import { runFunctionalHealthChecks } from "@/lib/system-health/health-checks";
import { emptyOverview } from "@/lib/system-health/dashboard";
import { sanitizeForUi } from "@/lib/system-health/sanitize";
import { getServiceSupabase } from "@/lib/supabase/server";
import { pacificTodayKey } from "@/lib/user-interactions/pacific";
import { listTeamOnShiftForBusinessDate } from "@/lib/ops-command-center/team-on-shift";
import type {
  IntelligenceAgentId,
  IntelligenceEvidenceRef,
  IntelligenceToolName,
  IntelligenceToolResult
} from "@/lib/intelligence/types";
import {
  INTELLIGENCE_TOOL_ALLOWLIST,
  isAllowedIntelligenceToolName,
  validateToolArgsShape
} from "@/lib/intelligence/tools/registry";

export type ExecuteIntelligenceToolInput = {
  agentId: IntelligenceAgentId;
  tool: IntelligenceToolName;
  args?: unknown;
  /** Override allowlist (e.g. DB-approved tools); defaults to agent seed. */
  approvedTools?: IntelligenceToolName[];
};

const OPS_INTEL_ROLE = {
  roleKey: "super_admin",
  roleLabel: "Intelligence",
  displayName: "Intelligence",
  email: null,
  adminUserId: null
} as const;

function evidence(
  sourceModule: string,
  label: string,
  options?: Partial<IntelligenceEvidenceRef>
): IntelligenceEvidenceRef {
  return {
    sourceModule,
    label,
    sourceRecordType: options?.sourceRecordType ?? null,
    sourceRecordId: options?.sourceRecordId ?? null,
    detail: options?.detail ?? null,
    observedAt: options?.observedAt ?? null,
    freshnessAt: options?.freshnessAt ?? null
  };
}

function baseResult(
  tool: IntelligenceToolName,
  partial: Omit<IntelligenceToolResult, "tool">
): IntelligenceToolResult {
  return { tool, ...partial };
}

function unauthorized(tool: IntelligenceToolName, agentId: IntelligenceAgentId): IntelligenceToolResult {
  return baseResult(tool, {
    ok: false,
    freshnessAt: null,
    summary: `Agent ${agentId} is not authorized for ${tool}.`,
    data: {},
    evidence: [],
    error: "unauthorized_tool"
  });
}

function invalidTool(tool: string): IntelligenceToolResult {
  const name = isAllowedIntelligenceToolName(tool) ? tool : "get_system_health";
  return baseResult(name, {
    ok: false,
    freshnessAt: null,
    summary: `Unknown or disallowed tool: ${tool}`,
    data: {},
    evidence: [],
    error: "invalid_tool"
  });
}

async function loadIntelOpsSnapshot() {
  return loadOpsCommandCenterSnapshot({ ...OPS_INTEL_ROLE });
}

async function loadSupportStats() {
  const supabase = getServiceSupabase({ timeoutMs: 8_000 });
  const { stats, allItems } = await loadStaffSupportInbox(supabase);
  return { stats, allItems };
}

function redactSupportRow(row: SupportInboxRow) {
  return {
    id: row.id,
    item_type: row.item_type,
    category: row.category,
    priority: row.priority,
    status: row.status,
    department: row.department,
    date_submitted: row.date_submitted,
    report_type: row.report_type
  };
}

export async function executeIntelligenceTool(
  input: ExecuteIntelligenceToolInput
): Promise<IntelligenceToolResult> {
  const tool = input.tool;
  if (!(INTELLIGENCE_TOOL_ALLOWLIST as readonly string[]).includes(tool)) {
    return invalidTool(tool);
  }

  if (!agentMayUseTool(input.agentId, tool, input.approvedTools)) {
    return unauthorized(tool, input.agentId);
  }

  const parsed = validateToolArgsShape(input.args);
  if (!parsed.ok) {
    return baseResult(tool, {
      ok: false,
      freshnessAt: null,
      summary: parsed.error,
      data: {},
      evidence: [],
      error: "invalid_arguments"
    });
  }
  const args = parsed.value;

  try {
    return await dispatchTool(tool, input.agentId, args);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Tool execution failed.";
    return baseResult(tool, {
      ok: false,
      freshnessAt: null,
      summary: message,
      data: {},
      evidence: [evidence("intelligence_gateway", "Tool handler error", { detail: message })],
      error: "execution_error"
    });
  }
}

async function dispatchTool(
  tool: IntelligenceToolName,
  agentId: IntelligenceAgentId,
  args: Record<string, unknown>
): Promise<IntelligenceToolResult> {
  switch (tool) {
    case "get_operations_snapshot":
      return toolGetOperationsSnapshot();
    case "get_dog_status_exceptions":
      return toolGetDogStatusExceptions();
    case "get_yard_capacity":
      return toolGetYardCapacity();
    case "get_rotation_status":
      return toolGetRotationStatus();
    case "get_enrichment_status":
      return toolGetEnrichmentStatus();
    case "get_body_check_completion":
      return toolGetBodyCheckCompletion();
    case "get_boarding_departures":
      return toolGetBoardingDepartures();
    case "get_training_schedule":
      return toolGetTrainingSchedule();
    case "get_fleet_summary":
      return toolGetFleetSummary();
    case "get_transportation_exceptions":
      return toolGetTransportationExceptions();
    case "get_system_health":
      return toolGetSystemHealth();
    case "get_whiteboard_freshness":
      return toolGetWhiteboardFreshness();
    case "get_integration_health":
      return toolGetIntegrationHealth();
    case "get_sanitized_error_summary":
      return toolGetSanitizedErrorSummary();
    case "get_revenue_summary":
      return toolUnavailable(
        tool,
        "No authorized revenue aggregation API is wired for intelligence tools yet."
      );
    case "get_service_utilization":
      return toolUnavailable(tool, "Service utilization reporting is not exposed to intelligence tools yet.");
    case "get_client_issue_summary":
      return toolGetClientIssueSummary();
    case "get_unresolved_requests":
      return toolGetUnresolvedRequests();
    case "get_staff_coverage":
      return toolGetStaffCoverage();
    case "get_training_compliance":
      return toolGetTrainingCompliance();
    case "get_marketing_summary":
      return toolGetMarketingSummary();
    case "search_authorized_external_sources":
      return toolSearchExternal(args);
    case "create_recommendation":
      return toolCreateRecommendation(agentId, args);
    case "create_approval_request":
      return toolCreateApprovalRequest(agentId, args);
    default:
      return invalidTool(tool);
  }
}

function toolUnavailable(tool: IntelligenceToolName, summary: string): IntelligenceToolResult {
  return baseResult(tool, {
    ok: true,
    unavailable: true,
    freshnessAt: null,
    summary,
    data: { reason: summary },
    evidence: [evidence("intelligence_gateway", summary)]
  });
}

async function toolGetOperationsSnapshot(): Promise<IntelligenceToolResult> {
  const snapshot = await loadIntelOpsSnapshot();
  const freshnessAt = snapshot.generatedAt ?? null;
  const data = {
    generatedAt: snapshot.generatedAt,
    stale: Boolean(snapshot.stale),
    pending: Boolean(snapshot.pending),
    gingrHealth: snapshot.gingrHealth,
    staffOpsHealth: snapshot.staffOpsHealth,
    shiftSummary: snapshot.shiftSummary,
    boardCounts: snapshot.boardCounts,
    facilityPulse: snapshot.facilityPulse,
    needsAttentionCount: snapshot.needsAttention.length,
    openWorkCount: snapshot.openWork.length,
    teamOnShiftCount: snapshot.teamOnShift.length
  };
  return baseResult("get_operations_snapshot", {
    ok: true,
    stale: Boolean(snapshot.stale),
    freshnessAt,
    summary: `Operations snapshot with ${data.needsAttentionCount} needs-attention items; Gingr ${snapshot.gingrHealth.status}.`,
    data,
    evidence: [
      evidence("ops_command_center", "Ops command center snapshot", {
        freshnessAt,
        observedAt: freshnessAt,
        detail: snapshot.stale ? "stale_last_good" : "live_or_cached"
      })
    ]
  });
}

async function toolGetDogStatusExceptions(): Promise<IntelligenceToolResult> {
  const snapshot = await loadIntelOpsSnapshot();
  const attention = snapshot.needsAttention.map((item) => ({
    id: item.id,
    kind: item.kind,
    severity: item.severity,
    title: item.title,
    dogName: item.dogName ?? null,
    detail: item.detail ?? null
  }));
  const freshnessAt = snapshot.generatedAt ?? null;
  return baseResult("get_dog_status_exceptions", {
    ok: true,
    stale: Boolean(snapshot.stale),
    freshnessAt,
    summary: `${attention.length} needs-attention / exception signals from ops snapshot.`,
    data: { count: attention.length, items: attention.slice(0, 40) },
    evidence: [
      evidence("ops_command_center", "Needs attention feed", {
        freshnessAt,
        detail: `count=${attention.length}`
      })
    ]
  });
}

async function toolGetYardCapacity(): Promise<IntelligenceToolResult> {
  const snapshot = await loadIntelOpsSnapshot();
  const freshnessAt = snapshot.generatedAt ?? null;
  const data = {
    liveCounts: snapshot.liveCounts,
    boardCounts: snapshot.boardCounts,
    dogsOnFloor: snapshot.shiftSummary.dogsOnFloor,
    facilityPulse: snapshot.facilityPulse
  };
  return baseResult("get_yard_capacity", {
    ok: true,
    stale: Boolean(snapshot.stale),
    freshnessAt,
    summary: `On-floor estimate ${data.boardCounts.onsiteEstimate}; checking in ${data.boardCounts.checkingIn}, out ${data.boardCounts.checkingOut}.`,
    data,
    evidence: [
      evidence("ops_command_center", "Yard / board counts", { freshnessAt })
    ]
  });
}

async function toolGetRotationStatus(): Promise<IntelligenceToolResult> {
  const snapshot = await loadIntelOpsSnapshot();
  const freshnessAt = snapshot.generatedAt ?? null;
  const rotationSignals =
    snapshot.liveCounts && typeof snapshot.liveCounts === "object"
      ? Object.fromEntries(
          Object.entries(snapshot.liveCounts).filter(([key]) => /rotation|yard|group/i.test(key))
        )
      : {};
  const hasSignals = Object.keys(rotationSignals).length > 0;
  if (!hasSignals) {
    return baseResult("get_rotation_status", {
      ok: true,
      unavailable: true,
      freshnessAt,
      summary: "Rotation-specific rollups are not exposed separately; use yard capacity or operations snapshot.",
      data: { facilityPulse: snapshot.facilityPulse },
      evidence: [evidence("ops_command_center", "No dedicated rotation rollup", { freshnessAt })]
    });
  }
  return baseResult("get_rotation_status", {
    ok: true,
    freshnessAt,
    summary: "Rotation-related live count signals from ops snapshot.",
    data: { rotationSignals },
    evidence: [evidence("ops_command_center", "Live rotation counts", { freshnessAt })]
  });
}

async function toolGetEnrichmentStatus(): Promise<IntelligenceToolResult> {
  return toolUnavailable(
    "get_enrichment_status",
    "Dedicated enrichment completion rollups are not wired to intelligence tools; check operations snapshot facility pulse."
  );
}

async function toolGetBodyCheckCompletion(): Promise<IntelligenceToolResult> {
  const businessDate = pacificTodayKey();
  const supabase = getServiceSupabase({ timeoutMs: 12_000 });
  let rosterResult;
  try {
    rosterResult = await loadBodyCheckRoster({ businessDate });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Body check roster unavailable.";
    return baseResult("get_body_check_completion", {
      ok: false,
      unavailable: true,
      freshnessAt: null,
      summary: message,
      data: {},
      evidence: [evidence("body_checks", "Roster load failed", { detail: message })],
      error: "source_unavailable"
    });
  }
  const stats = await reportStats(supabase, businessDate);
  const counts = countRoster(rosterResult.rows, {
    submittedToday: stats.submittedToday,
    unresolvedFollowUps: stats.unresolvedFollowUps
  });
  const freshnessAt = rosterResult.syncedAt ?? nowIso();
  return baseResult("get_body_check_completion", {
    ok: true,
    freshnessAt,
    summary: `${counts.submittedToday} body checks submitted today; ${counts.dogs} dogs on roster; ${counts.unresolvedFollowUps} unresolved follow-ups.`,
    data: {
      businessDate,
      counts: {
        dogs: counts.dogs,
        checkedIn: counts.checkedIn,
        submittedToday: counts.submittedToday,
        unresolvedFollowUps: counts.unresolvedFollowUps,
        appointments: counts.appointments
      }
    },
    evidence: [evidence("body_checks", "Body check roster + reports", { freshnessAt })]
  });
}

async function toolGetBoardingDepartures(): Promise<IntelligenceToolResult> {
  const snapshot = await loadIntelOpsSnapshot();
  const freshnessAt = snapshot.generatedAt ?? null;
  const data = {
    checkingOut: snapshot.boardCounts.checkingOut,
    shiftSummaryCheckingOut: snapshot.shiftSummary.dogsCheckingOut,
    leavingLaneCount: snapshot.boardLanes.leaving.length
  };
  return baseResult("get_boarding_departures", {
    ok: true,
    stale: Boolean(snapshot.stale),
    freshnessAt,
    summary: `${data.checkingOut} dogs in checkout lane rollup.`,
    data,
    evidence: [evidence("ops_command_center", "Checkout / departure counts", { freshnessAt })]
  });
}

async function toolGetTrainingSchedule(): Promise<IntelligenceToolResult> {
  const snapshot = await loadIntelOpsSnapshot();
  const freshnessAt = snapshot.generatedAt ?? null;
  const classesToday = snapshot.facilityPulse.classesToday;
  return baseResult("get_training_schedule", {
    ok: true,
    freshnessAt,
    stale: Boolean(snapshot.stale),
    summary: `Classes today (Gingr pulse): ${classesToday}.`,
    data: {
      businessDate: snapshot.teamOnShiftBusinessDate ?? pacificTodayKey(),
      classesToday,
      facilityPulse: snapshot.facilityPulse
    },
    evidence: [evidence("ops_command_center", "Training class pulse", { freshnessAt })]
  });
}

async function toolGetFleetSummary(): Promise<IntelligenceToolResult> {
  try {
    const snapshot = await getLiveFleetSnapshot();
    const freshnessAt = snapshot.generatedAt;
    const vehicles = snapshot.vehicles.map((v) => ({
      vanKey: v.vanKey,
      displayName: v.displayName,
      freshness: v.freshness,
      gpsStatus: v.telemetry?.status ?? "unknown",
      dogCount: v.dogCount,
      attention: v.attention,
      mappingStatus: v.mappingStatus,
      planStatus: snapshot.planStatus
    }));
    const withAttention = vehicles.filter((v) => v.attention).length;
    return baseResult("get_fleet_summary", {
      ok: true,
      freshnessAt,
      summary: `${vehicles.length} fleet vehicles; ${withAttention} with attention flags; sync ${snapshot.sync.lastSuccessAt ? "recent" : "pending"}.`,
      data: {
        operatingDate: snapshot.operatingDate,
        vehicleCount: vehicles.length,
        attentionCount: withAttention,
        planId: snapshot.planId,
        planStatus: snapshot.planStatus,
        sync: {
          configured: snapshot.sync.configured,
          lastSuccessAt: snapshot.sync.lastSuccessAt,
          lastError: snapshot.sync.lastError
        },
        vehicles
      },
      evidence: [
        evidence("live_fleet", "Live fleet snapshot", {
          freshnessAt,
          detail: snapshot.sync.lastError ? "sync_error_present" : "sync_ok"
        })
      ]
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Live fleet unavailable.";
    return baseResult("get_fleet_summary", {
      ok: false,
      unavailable: true,
      freshnessAt: null,
      summary: message,
      data: {},
      evidence: [evidence("live_fleet", "Fleet snapshot failed", { detail: message })],
      error: "source_unavailable"
    });
  }
}

async function toolGetTransportationExceptions(): Promise<IntelligenceToolResult> {
  try {
    const snapshot = await getLiveFleetSnapshot();
    const exceptions = snapshot.vehicles
      .filter((v) => v.attention || v.freshness === "stale" || v.freshness === "unavailable")
      .map((v) => ({
        vanKey: v.vanKey,
        attention: v.attention,
        freshness: v.freshness,
        mappingStatus: v.mappingStatus,
        routeStatus: v.route?.routeStatus ?? null
      }));
    const freshnessAt = snapshot.generatedAt;
    return baseResult("get_transportation_exceptions", {
      ok: true,
      freshnessAt,
      summary: `${exceptions.length} fleet vehicles with transportation exceptions or stale GPS.`,
      data: { count: exceptions.length, exceptions },
      evidence: [evidence("live_fleet", "Fleet exception scan", { freshnessAt })]
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Fleet exceptions unavailable.";
    return baseResult("get_transportation_exceptions", {
      ok: false,
      unavailable: true,
      freshnessAt: null,
      summary: message,
      data: {},
      evidence: [evidence("live_fleet", message)],
      error: "source_unavailable"
    });
  }
}

async function toolGetSystemHealth(): Promise<IntelligenceToolResult> {
  let health;
  try {
    health = await runFunctionalHealthChecks();
  } catch {
    health = emptyOverview();
  }
  const summary = health.summary;
  const sanitized = sanitizeForUi({
    systemHealth: summary.systemHealth,
    errorsToday: summary.errorsToday,
    warningsToday: summary.warningsToday,
    failedJobs: summary.failedJobs,
    integrationFailures: summary.integrationFailures,
    schemaReady: summary.schemaReady,
    lastGingrSync: summary.lastGingrSync,
    lastSamsaraExport: summary.lastSamsaraExport
  }) as Record<string, unknown>;
  const freshnessAt = summary.lastGingrSync ?? nowIso();
  return baseResult("get_system_health", {
    ok: true,
    freshnessAt,
    summary: `System health ${String(summary.systemHealth)}; ${summary.errorsToday} errors today.`,
    data: sanitized,
    evidence: [evidence("system_health", "Functional health checks", { freshnessAt })]
  });
}

async function toolGetWhiteboardFreshness(): Promise<IntelligenceToolResult> {
  const health = await runFunctionalHealthChecks().catch(() => emptyOverview());
  const summary = health.summary;
  const freshnessAt = summary.lastGingrSync ?? null;
  return baseResult("get_whiteboard_freshness", {
    ok: true,
    freshnessAt,
    summary: freshnessAt
      ? `Last Gingr sync at ${freshnessAt} informs board freshness.`
      : "Gingr sync timestamp unavailable for whiteboard freshness.",
    data: sanitizeForUi({
      lastGingrSync: summary.lastGingrSync,
      lastRouteGeneration: summary.lastRouteGeneration,
      queueDepth: summary.queueDepth,
      note: "Display heartbeat detail is available via CAST-TV heartbeats; not duplicated here."
    }) as Record<string, unknown>,
    evidence: [evidence("system_health", "Board freshness proxies", { freshnessAt })]
  });
}

async function toolGetIntegrationHealth(): Promise<IntelligenceToolResult> {
  const health = await runFunctionalHealthChecks().catch(() => emptyOverview());
  const services = (health.services ?? []).map((s) => ({
    id: s.id,
    label: s.label,
    status: s.status,
    detail: s.detail ?? null,
    lastSuccessAt: s.lastSuccessAt ?? null,
    lastError: s.lastError ? String(s.lastError).slice(0, 200) : null
  }));
  const freshnessAt = services[0]?.lastSuccessAt ?? nowIso();
  const failures = services.filter((s) => s.status !== "HEALTHY" && s.status !== "UNKNOWN");
  return baseResult("get_integration_health", {
    ok: true,
    freshnessAt,
    summary: `${failures.length} integrations need attention out of ${services.length} monitored.`,
    data: { integrationFailures: health.summary.integrationFailures, services },
    evidence: [evidence("system_health", "Integration health cards", { freshnessAt })]
  });
}

async function toolGetSanitizedErrorSummary(): Promise<IntelligenceToolResult> {
  const supabase = getServiceSupabase({ timeoutMs: 6_000 });
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("system_health_errors")
    .select(
      "fingerprint, error_type, severity, application_module, occurrence_count, last_occurrence_at, status"
    )
    .gte("last_occurrence_at", since)
    .order("last_occurrence_at", { ascending: false })
    .limit(50);
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") {
      return toolUnavailable("get_sanitized_error_summary", "system_health_errors table is not available.");
    }
    return baseResult("get_sanitized_error_summary", {
      ok: false,
      freshnessAt: null,
      summary: error.message,
      data: {},
      evidence: [],
      error: "query_failed"
    });
  }
  const errors = sanitizeForUi(data ?? []) as Array<Record<string, unknown>>;
  const freshnessAt = errors[0]?.last_occurrence_at ? String(errors[0].last_occurrence_at) : since;
  return baseResult("get_sanitized_error_summary", {
    ok: true,
    freshnessAt,
    summary: `${errors.length} distinct sanitized error fingerprints in the last 24h.`,
    data: { since, count: errors.length, errors },
    evidence: [evidence("system_health", "Sanitized error fingerprints", { freshnessAt })]
  });
}

async function toolGetClientIssueSummary(): Promise<IntelligenceToolResult> {
  const { stats, allItems } = await loadSupportStats();
  const freshnessAt = nowIso();
  const byDepartment: Record<string, number> = {};
  for (const row of allItems) {
    byDepartment[row.department] = (byDepartment[row.department] ?? 0) + 1;
  }
  return baseResult("get_client_issue_summary", {
    ok: true,
    freshnessAt,
    summary: `${stats.open_items} open support items; ${stats.urgent_items} urgent.`,
    data: {
      stats,
      byDepartment,
      sampleIds: allItems.slice(0, 5).map((r) => r.id)
    },
    evidence: [evidence("management_support", "Support hub stats", { freshnessAt })]
  });
}

async function toolGetUnresolvedRequests(): Promise<IntelligenceToolResult> {
  const { allItems } = await loadSupportStats();
  const open = allItems.filter((row) =>
    isOpenWorkflowStatus(canonicalSupportStatus(row.status))
  );
  const requests = open
    .filter((row) => row.item_type === "Request")
    .map(redactSupportRow);
  const freshnessAt = nowIso();
  return baseResult("get_unresolved_requests", {
    ok: true,
    freshnessAt,
    summary: `${requests.length} unresolved requests (owner PII redacted).`,
    data: { count: requests.length, requests: requests.slice(0, 50) },
    evidence: [evidence("management_support", "Unresolved requests", { freshnessAt })]
  });
}

async function toolGetStaffCoverage(): Promise<IntelligenceToolResult> {
  const snapshot = await loadIntelOpsSnapshot();
  const businessDate = snapshot.teamOnShiftBusinessDate ?? pacificTodayKey();
  const supabase = getServiceSupabase({ timeoutMs: 4_000 });
  const rows = await listTeamOnShiftForBusinessDate(supabase, businessDate);
  const freshnessAt = snapshot.generatedAt ?? nowIso();
  return baseResult("get_staff_coverage", {
    ok: true,
    freshnessAt,
    summary: `${rows.length} staff logins recorded today; ${snapshot.teamOnShift.length} on-shift cards in ops snapshot.`,
    data: {
      businessDate,
      loginCount: rows.length,
      teamOnShiftCount: snapshot.teamOnShift.length,
      rolesRepresented: [...new Set(snapshot.teamOnShift.map((m) => m.role).filter(Boolean))]
    },
    evidence: [evidence("ops_team_on_shift", "Pacific business date attendance", { freshnessAt })]
  });
}

async function toolGetTrainingCompliance(): Promise<IntelligenceToolResult> {
  const supabase = getServiceSupabase({ timeoutMs: 6_000 });
  const lessonTotal = STAFF_TRAINING_COURSES.reduce((sum, c) => sum + c.lessons.length, 0);
  const { count, error } = await supabase
    .from("staff_training_lesson_progress")
    .select("id", { count: "exact", head: true })
    .not("completed_at", "is", null);
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") {
      return toolUnavailable(
        "get_training_compliance",
        "staff_training_lesson_progress is not available."
      );
    }
    return baseResult("get_training_compliance", {
      ok: false,
      freshnessAt: null,
      summary: error.message,
      data: {},
      evidence: [],
      error: "query_failed"
    });
  }
  const completedRows = count ?? 0;
  const freshnessAt = nowIso();
  return baseResult("get_training_compliance", {
    ok: true,
    freshnessAt,
    summary: `${completedRows} completed lesson progress rows across catalog of ${lessonTotal} lessons (aggregate only).`,
    data: {
      catalogLessonCount: lessonTotal,
      completedProgressRows: completedRows,
      courseCount: STAFF_TRAINING_COURSES.length
    },
    evidence: [evidence("staff_training", "Aggregate lesson completion", { freshnessAt })]
  });
}

async function toolGetMarketingSummary(): Promise<IntelligenceToolResult> {
  const supabase = getServiceSupabase({ timeoutMs: 6_000 });
  try {
    const records = await loadCastTvMedia(supabase);
    const counts = castTvMediaCounts(records);
    const freshnessAt = nowIso();
    return baseResult("get_marketing_summary", {
      ok: true,
      freshnessAt,
      summary: `CAST-TV library: ${counts.active} active, ${counts.missing} storage-missing media items.`,
      data: { castTv: counts },
      evidence: [evidence("cast_tv", "CAST-TV media counts", { freshnessAt })]
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "CAST-TV unavailable.";
    return baseResult("get_marketing_summary", {
      ok: false,
      unavailable: true,
      freshnessAt: null,
      summary: message,
      data: {},
      evidence: [evidence("cast_tv", message)],
      error: "source_unavailable"
    });
  }
}

async function toolSearchExternal(args: Record<string, unknown>): Promise<IntelligenceToolResult> {
  if (!isXaiExternalSearchEnabled()) {
    return baseResult("search_authorized_external_sources", {
      ok: true,
      configurationRequired: true,
      unavailable: true,
      freshnessAt: null,
      summary: "XAI_EXTERNAL_SEARCH_ENABLED is off; no external fetch performed.",
      data: {},
      evidence: [evidence("intelligence_config", "External search disabled")]
    });
  }
  const topics = Array.isArray(args.topics) ? args.topics.map(String) : [];
  const query = typeof args.query === "string" ? args.query.trim() : "";
  const allowlistNotes = [
    {
      source: "NWS public data (conceptual)",
      topics: ["heat", "air_quality", "weather"],
      note:
        "Safe allowlist includes NOAA/NWS heat advisories and air-quality concepts only. Live fetch is not enabled in this gateway build."
    }
  ];
  return baseResult("search_authorized_external_sources", {
    ok: true,
    configurationRequired: true,
    unavailable: true,
    freshnessAt: null,
    summary: query
      ? `External search requested but live fetch is not implemented; allowlist concepts only (${query}).`
      : "External search requires configured allowlist fetch — not performed.",
    data: { query, topics, allowlistNotes },
    evidence: [evidence("external_allowlist", "Static allowlist notes only")]
  });
}

async function toolCreateRecommendation(
  agentId: IntelligenceAgentId,
  args: Record<string, unknown>
): Promise<IntelligenceToolResult> {
  const title = String(args.title ?? "").trim();
  const body = String(args.body ?? "").trim();
  if (!title || !body) {
    return baseResult("create_recommendation", {
      ok: false,
      freshnessAt: null,
      summary: "title and body are required for a recommendation draft.",
      data: {},
      evidence: [],
      error: "validation"
    });
  }
  const draft = {
    id: `draft-rec-${Date.now()}`,
    agentId,
    title,
    body,
    rationale: typeof args.rationale === "string" ? args.rationale : null,
    expected_impact: typeof args.expected_impact === "string" ? args.expected_impact : null,
    actionLevel: 2,
    status: "draft" as const,
    persistence: "orchestrator_required"
  };
  return baseResult("create_recommendation", {
    ok: true,
    freshnessAt: nowIso(),
    summary: "Level 2 recommendation draft prepared for human review (not persisted by gateway).",
    data: { draft },
    evidence: [evidence("intelligence_gateway", "Recommendation draft", { sourceRecordId: draft.id })]
  });
}

async function toolCreateApprovalRequest(
  agentId: IntelligenceAgentId,
  args: Record<string, unknown>
): Promise<IntelligenceToolResult> {
  const actionKey = String(args.action_key ?? "").trim();
  const title = String(args.title ?? "").trim();
  if (!actionKey || !title) {
    return baseResult("create_approval_request", {
      ok: false,
      freshnessAt: null,
      summary: "action_key and title are required for an approval request draft.",
      data: {},
      evidence: [],
      error: "validation"
    });
  }
  const draft = {
    id: `draft-appr-${Date.now()}`,
    agentId,
    action_key: actionKey,
    title,
    rationale: typeof args.rationale === "string" ? args.rationale : null,
    action_scope:
      args.action_scope && typeof args.action_scope === "object"
        ? (args.action_scope as Record<string, unknown>)
        : {},
    status: "pending" as const,
    persistence: "orchestrator_required"
  };
  return baseResult("create_approval_request", {
    ok: true,
    freshnessAt: nowIso(),
    summary: "Level 3 approval request draft prepared (not executed or persisted by gateway).",
    data: { draft },
    evidence: [evidence("intelligence_gateway", "Approval draft", { sourceRecordId: draft.id })]
  });
}

function nowIso() {
  return new Date().toISOString();
}