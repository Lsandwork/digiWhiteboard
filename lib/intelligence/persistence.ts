/**
 * Durable persistence for RuffOps Intelligence.
 * Prefers Supabase tables from migration 118. If schema is not applied,
 * falls back to process-local memory and reports schemaReady=false.
 * Never pretend in-memory state was durable.
 */

import { createHash, randomUUID } from "crypto";
import { listAgentSeeds, isIntelligenceAgentId } from "@/lib/intelligence/agents";
import { pacificBusinessDate } from "@/lib/intelligence/config";
import type {
  IntelligenceAgentId,
  IntelligenceAgentRecord,
  IntelligenceEvidenceRef,
  IntelligenceFindingRecord,
  IntelligenceFindingStatus,
  IntelligenceRunRecord,
  IntelligenceRunStatus,
  IntelligenceSeverity,
  IntelligenceToolName,
  IntelligenceTriggerType
} from "@/lib/intelligence/types";
import { getServiceSupabase } from "@/lib/supabase/server";

type MemoryStore = {
  agents: Map<string, IntelligenceAgentRecord>;
  runs: Map<string, IntelligenceRunRecord & { inputPayload: Record<string, unknown>; resultJson: Record<string, unknown> }>;
  events: Array<Record<string, unknown>>;
  findings: Map<string, IntelligenceFindingRecord>;
  usage: Array<Record<string, unknown>>;
};

const memory: MemoryStore = {
  agents: new Map(listAgentSeeds().map((agent) => [agent.id, agent])),
  runs: new Map(),
  events: [],
  findings: new Map(),
  usage: []
};

let schemaProbeCache: { ready: boolean; detail: string; checkedAt: number } | null = null;

function mapAgentRow(row: Record<string, unknown>): IntelligenceAgentRecord {
  const id = String(row.id);
  if (!isIntelligenceAgentId(id)) {
    throw new Error(`Unknown intelligence agent id in database: ${id}`);
  }
  return {
    id,
    displayName: String(row.display_name),
    department: String(row.department),
    responsibility: String(row.responsibility),
    systemInstructions: String(row.system_instructions),
    approvedTools: Array.isArray(row.approved_tools)
      ? (row.approved_tools as IntelligenceToolName[])
      : [],
    enabled: Boolean(row.enabled),
    executionFrequencyMinutes: Number(row.execution_frequency_minutes ?? 15),
    maxConcurrentRuns: Number(row.max_concurrent_runs ?? 1),
    notificationThreshold: (row.notification_threshold as IntelligenceSeverity) ?? "high",
    healthStatus: (row.health_status as IntelligenceAgentRecord["healthStatus"]) ?? "unknown",
    lastRunAt: row.last_run_at ? String(row.last_run_at) : null,
    lastSuccessAt: row.last_success_at ? String(row.last_success_at) : null,
    lastErrorAt: row.last_error_at ? String(row.last_error_at) : null,
    lastErrorSummary: row.last_error_summary ? String(row.last_error_summary) : null,
    visualIdentity:
      row.visual_identity && typeof row.visual_identity === "object"
        ? (row.visual_identity as Record<string, unknown>)
        : {}
  };
}

function mapRunRow(row: Record<string, unknown>): IntelligenceRunRecord {
  return {
    id: String(row.id),
    agentId: String(row.agent_id) as IntelligenceAgentId,
    parentRunId: row.parent_run_id ? String(row.parent_run_id) : null,
    correlationId: String(row.correlation_id),
    idempotencyKey: String(row.idempotency_key),
    triggerType: row.trigger_type as IntelligenceTriggerType,
    status: row.status as IntelligenceRunStatus,
    priority: Number(row.priority ?? 50),
    objective: String(row.objective),
    resultSummary: row.result_summary ? String(row.result_summary) : null,
    errorSummary: row.error_summary ? String(row.error_summary) : null,
    attemptCount: Number(row.attempt_count ?? 0),
    startedAt: row.started_at ? String(row.started_at) : null,
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function mapFindingRow(row: Record<string, unknown>): IntelligenceFindingRecord {
  return {
    id: String(row.id),
    fingerprint: String(row.fingerprint),
    agentId: String(row.agent_id) as IntelligenceAgentId,
    runId: row.run_id ? String(row.run_id) : null,
    department: String(row.department),
    severity: row.severity as IntelligenceSeverity,
    title: String(row.title),
    summary: String(row.summary),
    status: row.status as IntelligenceFindingStatus,
    actionLevel: Number(row.action_level ?? 1) as 1 | 2 | 3 | 4,
    evidenceJson: Array.isArray(row.evidence_json)
      ? (row.evidence_json as IntelligenceEvidenceRef[])
      : [],
    dataFreshnessAt: row.data_freshness_at ? String(row.data_freshness_at) : null,
    sourceModules: Array.isArray(row.source_modules) ? (row.source_modules as string[]) : [],
    occurrenceCount: Number(row.occurrence_count ?? 1),
    firstSeenAt: String(row.first_seen_at),
    lastSeenAt: String(row.last_seen_at)
  };
}

export async function ensureIntelligenceSchemaProbe(force = false): Promise<{
  ready: boolean;
  detail: string;
}> {
  if (!force && schemaProbeCache && Date.now() - schemaProbeCache.checkedAt < 30_000) {
    return { ready: schemaProbeCache.ready, detail: schemaProbeCache.detail };
  }
  try {
    const supabase = getServiceSupabase();
    const { error } = await supabase.from("intelligence_agents").select("id").limit(1);
    if (error) {
      const detail = `Intelligence schema not ready (${error.message}). Apply supabase/migrations/118_ruffops_intelligence.sql after owner approval.`;
      schemaProbeCache = { ready: false, detail, checkedAt: Date.now() };
      return { ready: false, detail };
    }
    schemaProbeCache = {
      ready: true,
      detail: "intelligence_* tables are queryable.",
      checkedAt: Date.now()
    };
    return { ready: true, detail: schemaProbeCache.detail };
  } catch (error) {
    const detail =
      error instanceof Error
        ? `Intelligence schema probe failed: ${error.message}`
        : "Intelligence schema probe failed.";
    schemaProbeCache = { ready: false, detail, checkedAt: Date.now() };
    return { ready: false, detail };
  }
}

export async function listAgentsFromDbOrSeed(): Promise<{
  agents: IntelligenceAgentRecord[];
  schemaReady: boolean;
  schemaDetail: string;
}> {
  const probe = await ensureIntelligenceSchemaProbe();
  if (!probe.ready) {
    return {
      agents: listAgentSeeds(),
      schemaReady: false,
      schemaDetail: probe.detail
    };
  }
  const supabase = getServiceSupabase();
  const { data, error } = await supabase.from("intelligence_agents").select("*").order("id");
  if (error || !data?.length) {
    return {
      agents: listAgentSeeds(),
      schemaReady: true,
      schemaDetail: error?.message ?? "No agent rows found; using seed catalog."
    };
  }
  return {
    agents: data.map((row) => mapAgentRow(row as Record<string, unknown>)),
    schemaReady: true,
    schemaDetail: probe.detail
  };
}

export async function enqueueRun(input: {
  agentId: IntelligenceAgentId;
  objective: string;
  triggerType: IntelligenceTriggerType;
  idempotencyKey: string;
  correlationId: string;
  parentRunId?: string | null;
  createdByAdminId?: string | null;
  priority?: number;
  inputPayload?: Record<string, unknown>;
}): Promise<{ run: IntelligenceRunRecord; created: boolean; schemaReady: boolean }> {
  const probe = await ensureIntelligenceSchemaProbe();
  if (!probe.ready) {
    const existing = [...memory.runs.values()].find((run) => run.idempotencyKey === input.idempotencyKey);
    if (existing) return { run: existing, created: false, schemaReady: false };
    const now = new Date().toISOString();
    const run: IntelligenceRunRecord & {
      inputPayload: Record<string, unknown>;
      resultJson: Record<string, unknown>;
    } = {
      id: randomUUID(),
      agentId: input.agentId,
      parentRunId: input.parentRunId ?? null,
      correlationId: input.correlationId,
      idempotencyKey: input.idempotencyKey,
      triggerType: input.triggerType,
      status: "queued",
      priority: input.priority ?? 50,
      objective: input.objective,
      resultSummary: null,
      errorSummary: null,
      attemptCount: 0,
      startedAt: null,
      finishedAt: null,
      createdAt: now,
      updatedAt: now,
      inputPayload: input.inputPayload ?? {},
      resultJson: {}
    };
    memory.runs.set(run.id, run);
    return { run, created: true, schemaReady: false };
  }

  const supabase = getServiceSupabase();
  const { data: existing } = await supabase
    .from("intelligence_runs")
    .select("*")
    .eq("idempotency_key", input.idempotencyKey)
    .maybeSingle();
  if (existing) {
    return { run: mapRunRow(existing as Record<string, unknown>), created: false, schemaReady: true };
  }

  const insert = {
    agent_id: input.agentId,
    parent_run_id: input.parentRunId ?? null,
    correlation_id: input.correlationId,
    idempotency_key: input.idempotencyKey,
    trigger_type: input.triggerType,
    status: "queued",
    priority: input.priority ?? 50,
    objective: input.objective,
    input_payload: input.inputPayload ?? {},
    created_by_admin_id: input.createdByAdminId ?? null
  };
  const { data, error } = await supabase.from("intelligence_runs").insert(insert).select("*").single();
  if (error || !data) {
    throw new Error(error?.message ?? "Failed to enqueue intelligence run.");
  }
  return { run: mapRunRow(data as Record<string, unknown>), created: true, schemaReady: true };
}

export async function claimRun(
  runId: string,
  leaseOwner: string,
  leaseMs = 90_000
): Promise<IntelligenceRunRecord | null> {
  const probe = await ensureIntelligenceSchemaProbe();
  const now = new Date();
  const leaseExpires = new Date(now.getTime() + leaseMs).toISOString();

  if (!probe.ready) {
    const run = memory.runs.get(runId);
    if (!run || (run.status !== "queued" && run.status !== "retrying")) return null;
    run.status = "assigned";
    run.attemptCount += 1;
    run.startedAt = run.startedAt ?? now.toISOString();
    run.updatedAt = now.toISOString();
    return run;
  }

  const supabase = getServiceSupabase();
  const { data: current } = await supabase.from("intelligence_runs").select("*").eq("id", runId).maybeSingle();
  if (!current) return null;
  const status = String(current.status);
  if (status !== "queued" && status !== "retrying") return null;

  const { data, error } = await supabase
    .from("intelligence_runs")
    .update({
      status: "assigned",
      lease_owner: leaseOwner,
      lease_expires_at: leaseExpires,
      attempt_count: Number(current.attempt_count ?? 0) + 1,
      started_at: current.started_at ?? now.toISOString(),
      updated_at: now.toISOString()
    })
    .eq("id", runId)
    .eq("status", status)
    .select("*")
    .maybeSingle();
  if (error || !data) return null;
  return mapRunRow(data as Record<string, unknown>);
}

export async function updateRunStatus(
  runId: string,
  status: IntelligenceRunStatus,
  patch?: {
    resultSummary?: string | null;
    errorSummary?: string | null;
    resultJson?: Record<string, unknown>;
  }
): Promise<IntelligenceRunRecord | null> {
  const probe = await ensureIntelligenceSchemaProbe();
  const now = new Date().toISOString();
  const finished =
    status === "completed" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "provider_unavailable" ||
    status === "blocked";

  if (!probe.ready) {
    const run = memory.runs.get(runId);
    if (!run) return null;
    run.status = status;
    run.updatedAt = now;
    if (patch?.resultSummary !== undefined) run.resultSummary = patch.resultSummary;
    if (patch?.errorSummary !== undefined) run.errorSummary = patch.errorSummary;
    if (patch?.resultJson) run.resultJson = patch.resultJson;
    if (finished) run.finishedAt = now;
    return run;
  }

  const supabase = getServiceSupabase();
  const { data, error } = await supabase
    .from("intelligence_runs")
    .update({
      status,
      result_summary: patch?.resultSummary ?? undefined,
      error_summary: patch?.errorSummary ?? undefined,
      result_json: patch?.resultJson ?? undefined,
      finished_at: finished ? now : undefined,
      updated_at: now,
      lease_owner: finished ? null : undefined,
      lease_expires_at: finished ? null : undefined
    })
    .eq("id", runId)
    .select("*")
    .maybeSingle();
  if (error || !data) return null;
  return mapRunRow(data as Record<string, unknown>);
}

export async function appendEvent(input: {
  runId: string;
  agentId: IntelligenceAgentId;
  eventType: string;
  message: string;
  status?: string | null;
  evidenceRefs?: IntelligenceEvidenceRef[];
  payload?: Record<string, unknown>;
}): Promise<void> {
  const probe = await ensureIntelligenceSchemaProbe();
  const row = {
    run_id: input.runId,
    agent_id: input.agentId,
    event_type: input.eventType,
    status: input.status ?? null,
    message: input.message,
    evidence_refs: input.evidenceRefs ?? [],
    payload: input.payload ?? {},
    occurred_at: new Date().toISOString()
  };
  if (!probe.ready) {
    memory.events.push({ id: randomUUID(), ...row });
    return;
  }
  const supabase = getServiceSupabase();
  await supabase.from("intelligence_events").insert(row);
}

export function fingerprintFinding(input: {
  agentId: string;
  title: string;
  department: string;
  sourceKey?: string;
}): string {
  return createHash("sha256")
    .update(`${input.agentId}|${input.department}|${input.title}|${input.sourceKey ?? ""}`)
    .digest("hex")
    .slice(0, 32);
}

export async function upsertFinding(input: {
  agentId: IntelligenceAgentId;
  runId: string | null;
  department: string;
  severity: IntelligenceSeverity;
  title: string;
  summary: string;
  evidence: IntelligenceEvidenceRef[];
  dataFreshnessAt?: string | null;
  sourceModules?: string[];
  actionLevel?: 1 | 2 | 3 | 4;
  sourceKey?: string;
}): Promise<IntelligenceFindingRecord> {
  const fingerprint = fingerprintFinding({
    agentId: input.agentId,
    title: input.title,
    department: input.department,
    sourceKey: input.sourceKey
  });
  const probe = await ensureIntelligenceSchemaProbe();
  const now = new Date().toISOString();

  if (!probe.ready) {
    const existing = [...memory.findings.values()].find((finding) => finding.fingerprint === fingerprint);
    if (existing) {
      existing.occurrenceCount += 1;
      existing.lastSeenAt = now;
      existing.summary = input.summary;
      existing.severity = input.severity;
      existing.evidenceJson = input.evidence;
      existing.dataFreshnessAt = input.dataFreshnessAt ?? existing.dataFreshnessAt;
      if (existing.status === "resolved" || existing.status === "dismissed") {
        existing.status = "reopened";
      }
      return existing;
    }
    const created: IntelligenceFindingRecord = {
      id: randomUUID(),
      fingerprint,
      agentId: input.agentId,
      runId: input.runId,
      department: input.department,
      severity: input.severity,
      title: input.title,
      summary: input.summary,
      status: "open",
      actionLevel: input.actionLevel ?? 1,
      evidenceJson: input.evidence,
      dataFreshnessAt: input.dataFreshnessAt ?? null,
      sourceModules: input.sourceModules ?? [],
      occurrenceCount: 1,
      firstSeenAt: now,
      lastSeenAt: now
    };
    memory.findings.set(created.id, created);
    return created;
  }

  const supabase = getServiceSupabase();
  const { data: existing } = await supabase
    .from("intelligence_findings")
    .select("*")
    .eq("fingerprint", fingerprint)
    .maybeSingle();

  if (existing) {
    const nextStatus =
      existing.status === "resolved" || existing.status === "dismissed" ? "reopened" : existing.status;
    const { data, error } = await supabase
      .from("intelligence_findings")
      .update({
        occurrence_count: Number(existing.occurrence_count ?? 1) + 1,
        last_seen_at: now,
        summary: input.summary,
        severity: input.severity,
        evidence_json: input.evidence,
        data_freshness_at: input.dataFreshnessAt ?? existing.data_freshness_at,
        run_id: input.runId,
        status: nextStatus,
        updated_at: now
      })
      .eq("id", existing.id)
      .select("*")
      .single();
    if (error || !data) throw new Error(error?.message ?? "Failed to update finding.");
    return mapFindingRow(data as Record<string, unknown>);
  }

  const { data, error } = await supabase
    .from("intelligence_findings")
    .insert({
      fingerprint,
      agent_id: input.agentId,
      run_id: input.runId,
      department: input.department,
      severity: input.severity,
      title: input.title,
      summary: input.summary,
      status: "open",
      action_level: input.actionLevel ?? 1,
      evidence_json: input.evidence,
      data_freshness_at: input.dataFreshnessAt ?? null,
      source_modules: input.sourceModules ?? []
    })
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to create finding.");
  return mapFindingRow(data as Record<string, unknown>);
}

export async function listRecentFindings(limit = 50): Promise<IntelligenceFindingRecord[]> {
  const probe = await ensureIntelligenceSchemaProbe();
  if (!probe.ready) {
    return [...memory.findings.values()]
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))
      .slice(0, limit);
  }
  const supabase = getServiceSupabase();
  const { data, error } = await supabase
    .from("intelligence_findings")
    .select("*")
    .order("last_seen_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => mapFindingRow(row as Record<string, unknown>));
}

export async function listActiveRuns(limit = 40): Promise<IntelligenceRunRecord[]> {
  const probe = await ensureIntelligenceSchemaProbe();
  const active = [
    "queued",
    "assigned",
    "gathering_data",
    "analyzing",
    "reviewing_evidence",
    "waiting_for_dependency",
    "awaiting_approval",
    "retrying"
  ];
  if (!probe.ready) {
    return [...memory.runs.values()]
      .filter((run) => active.includes(run.status))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }
  const supabase = getServiceSupabase();
  const { data, error } = await supabase
    .from("intelligence_runs")
    .select("*")
    .in("status", active)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => mapRunRow(row as Record<string, unknown>));
}

export async function listQueuedRunIds(limit = 10): Promise<string[]> {
  const probe = await ensureIntelligenceSchemaProbe();
  if (!probe.ready) {
    return [...memory.runs.values()]
      .filter((run) => run.status === "queued" || run.status === "retrying")
      .sort((a, b) => b.priority - a.priority || a.createdAt.localeCompare(b.createdAt))
      .slice(0, limit)
      .map((run) => run.id);
  }
  const supabase = getServiceSupabase();
  const { data, error } = await supabase
    .from("intelligence_runs")
    .select("id")
    .in("status", ["queued", "retrying"])
    .order("priority", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => String(row.id));
}

export async function countPendingApprovals(): Promise<number> {
  const probe = await ensureIntelligenceSchemaProbe();
  if (!probe.ready) return 0;
  const supabase = getServiceSupabase();
  const { count, error } = await supabase
    .from("intelligence_approvals")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending");
  if (error) return 0;
  return count ?? 0;
}

export async function recordUsage(input: {
  provider?: string;
  model: string;
  runId?: string | null;
  agentId?: IntelligenceAgentId | null;
  operation: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  reservationId?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const probe = await ensureIntelligenceSchemaProbe();
  const row = {
    provider: input.provider ?? "xai",
    model: input.model,
    run_id: input.runId ?? null,
    agent_id: input.agentId ?? null,
    operation: input.operation,
    input_tokens: input.inputTokens,
    output_tokens: input.outputTokens,
    estimated_cost_usd: input.estimatedCostUsd,
    reservation_id: input.reservationId ?? null,
    business_date: pacificBusinessDate(),
    metadata: input.metadata ?? {}
  };
  if (!probe.ready) {
    memory.usage.push({ id: randomUUID(), ...row, created_at: new Date().toISOString() });
    return;
  }
  const supabase = getServiceSupabase();
  await supabase.from("intelligence_usage").insert(row);
}

export async function getUsageForBusinessDate(businessDate = pacificBusinessDate()): Promise<{
  estimatedSpendUsd: number;
  callCount: number;
}> {
  const probe = await ensureIntelligenceSchemaProbe();
  if (!probe.ready) {
    const rows = memory.usage.filter((row) => row.business_date === businessDate);
    return {
      estimatedSpendUsd: rows.reduce((sum, row) => sum + Number(row.estimated_cost_usd ?? 0), 0),
      callCount: rows.length
    };
  }
  const supabase = getServiceSupabase();
  const { data, error } = await supabase
    .from("intelligence_usage")
    .select("estimated_cost_usd")
    .eq("business_date", businessDate);
  if (error || !data) return { estimatedSpendUsd: 0, callCount: 0 };
  return {
    estimatedSpendUsd: data.reduce((sum, row) => sum + Number(row.estimated_cost_usd ?? 0), 0),
    callCount: data.length
  };
}

export async function getLatestBriefingRun(): Promise<IntelligenceRunRecord | null> {
  const probe = await ensureIntelligenceSchemaProbe();
  if (!probe.ready) {
    return (
      [...memory.runs.values()]
        .filter((run) => run.agentId === "grok_command" && run.status === "completed")
        .sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""))[0] ?? null
    );
  }
  const supabase = getServiceSupabase();
  const { data } = await supabase
    .from("intelligence_runs")
    .select("*")
    .eq("agent_id", "grok_command")
    .eq("status", "completed")
    .order("finished_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? mapRunRow(data as Record<string, unknown>) : null;
}

export async function touchAgentHealth(
  agentId: IntelligenceAgentId,
  patch: Partial<Pick<IntelligenceAgentRecord, "healthStatus" | "lastRunAt" | "lastSuccessAt" | "lastErrorAt" | "lastErrorSummary">>
): Promise<void> {
  const probe = await ensureIntelligenceSchemaProbe();
  if (!probe.ready) {
    const agent = memory.agents.get(agentId) ?? listAgentSeeds().find((row) => row.id === agentId);
    if (!agent) return;
    memory.agents.set(agentId, { ...agent, ...patch });
    return;
  }
  const supabase = getServiceSupabase();
  await supabase
    .from("intelligence_agents")
    .update({
      health_status: patch.healthStatus,
      last_run_at: patch.lastRunAt,
      last_success_at: patch.lastSuccessAt,
      last_error_at: patch.lastErrorAt,
      last_error_summary: patch.lastErrorSummary,
      updated_at: new Date().toISOString()
    })
    .eq("id", agentId);
}

/**
 * Persist an Ask Grok exchange. Returns schemaReady=false and no id when
 * migration 118 is not applied — in-memory runs are not treated as durable chats.
 */
export async function recordConversationExchange(input: {
  createdByAdminId: string | null;
  title: string;
  correlationId: string;
  question: string;
  answer: string;
  agentId: IntelligenceAgentId;
  runId: string;
  evidence: IntelligenceEvidenceRef[];
  uncertaintyNotes: string | null;
}): Promise<{ conversationId: string | null; schemaReady: boolean }> {
  const probe = await ensureIntelligenceSchemaProbe();
  if (!probe.ready) return { conversationId: null, schemaReady: false };

  const supabase = getServiceSupabase();
  const { data: conversation, error } = await supabase
    .from("intelligence_conversations")
    .insert({
      created_by_admin_id: input.createdByAdminId,
      title: input.title.slice(0, 120),
      correlation_id: input.correlationId
    })
    .select("id")
    .maybeSingle();
  if (error || !conversation?.id) return { conversationId: null, schemaReady: true };

  const conversationId = String(conversation.id);
  await supabase.from("intelligence_conversation_messages").insert([
    {
      conversation_id: conversationId,
      role: "user",
      content: input.question
    },
    {
      conversation_id: conversationId,
      role: "assistant",
      agent_id: input.agentId,
      run_id: input.runId,
      content: input.answer,
      evidence_json: input.evidence,
      uncertainty_notes: input.uncertaintyNotes
    }
  ]);
  return { conversationId, schemaReady: true };
}

/** Test-only helper */
export function __resetIntelligenceMemoryForTests() {
  memory.agents = new Map(listAgentSeeds().map((agent) => [agent.id, agent]));
  memory.runs.clear();
  memory.events.length = 0;
  memory.findings.clear();
  memory.usage.length = 0;
  schemaProbeCache = null;
}
