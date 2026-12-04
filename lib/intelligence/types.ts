/** Shared types for RuffOps Intelligence — durable multi-agent operational intelligence. */

export const INTELLIGENCE_AGENT_IDS = [
  "grok_command",
  "atlas",
  "scout",
  "sentinel",
  "meridian",
  "harbor",
  "nexus",
  "pixel"
] as const;

export type IntelligenceAgentId = (typeof INTELLIGENCE_AGENT_IDS)[number];

export const INTELLIGENCE_RUN_STATUSES = [
  "queued",
  "assigned",
  "gathering_data",
  "analyzing",
  "reviewing_evidence",
  "waiting_for_dependency",
  "awaiting_approval",
  "blocked",
  "completed",
  "failed",
  "retrying",
  "cancelled",
  "provider_unavailable"
] as const;

export type IntelligenceRunStatus = (typeof INTELLIGENCE_RUN_STATUSES)[number];

export const ACTIVE_INTELLIGENCE_RUN_STATUSES: ReadonlySet<IntelligenceRunStatus> = new Set([
  "queued",
  "assigned",
  "gathering_data",
  "analyzing",
  "reviewing_evidence",
  "waiting_for_dependency",
  "awaiting_approval",
  "retrying"
]);

export const VISUAL_INTELLIGENCE_RUN_STATUSES: ReadonlySet<IntelligenceRunStatus> = new Set([
  "assigned",
  "gathering_data",
  "analyzing",
  "reviewing_evidence",
  "waiting_for_dependency",
  "awaiting_approval",
  "retrying"
]);

export type IntelligenceSeverity = "critical" | "high" | "attention" | "informational";
export type IntelligenceFindingStatus =
  | "open"
  | "acknowledged"
  | "in_progress"
  | "resolved"
  | "reopened"
  | "dismissed";

export type IntelligenceActionLevel = 1 | 2 | 3 | 4;

export type IntelligenceTriggerType =
  | "manual"
  | "scheduled"
  | "event"
  | "delegation"
  | "conversation"
  | "recovery";

export type IntelligenceToolName =
  | "get_operations_snapshot"
  | "get_dog_status_exceptions"
  | "get_yard_capacity"
  | "get_rotation_status"
  | "get_enrichment_status"
  | "get_body_check_completion"
  | "get_boarding_departures"
  | "get_training_schedule"
  | "get_fleet_summary"
  | "get_transportation_exceptions"
  | "get_system_health"
  | "get_whiteboard_freshness"
  | "get_integration_health"
  | "get_sanitized_error_summary"
  | "get_revenue_summary"
  | "get_service_utilization"
  | "get_client_issue_summary"
  | "get_unresolved_requests"
  | "get_staff_coverage"
  | "get_training_compliance"
  | "get_marketing_summary"
  | "search_authorized_external_sources"
  | "create_recommendation"
  | "create_approval_request";

export type IntelligenceEvidenceRef = {
  sourceModule: string;
  sourceRecordType?: string | null;
  sourceRecordId?: string | null;
  label: string;
  detail?: string | null;
  observedAt?: string | null;
  freshnessAt?: string | null;
};

export type IntelligenceToolResult = {
  ok: boolean;
  tool: IntelligenceToolName;
  unavailable?: boolean;
  configurationRequired?: boolean;
  stale?: boolean;
  freshnessAt: string | null;
  summary: string;
  data: Record<string, unknown>;
  evidence: IntelligenceEvidenceRef[];
  error?: string;
};

export type IntelligenceAgentRecord = {
  id: IntelligenceAgentId;
  displayName: string;
  department: string;
  responsibility: string;
  systemInstructions: string;
  approvedTools: IntelligenceToolName[];
  enabled: boolean;
  executionFrequencyMinutes: number;
  maxConcurrentRuns: number;
  notificationThreshold: IntelligenceSeverity;
  healthStatus: "healthy" | "degraded" | "offline" | "unknown" | "configuration_required";
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastErrorSummary: string | null;
  visualIdentity: Record<string, unknown>;
};

export type IntelligenceRunRecord = {
  id: string;
  agentId: IntelligenceAgentId;
  parentRunId: string | null;
  correlationId: string;
  idempotencyKey: string;
  triggerType: IntelligenceTriggerType;
  status: IntelligenceRunStatus;
  priority: number;
  objective: string;
  resultSummary: string | null;
  errorSummary: string | null;
  attemptCount: number;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type IntelligenceFindingRecord = {
  id: string;
  fingerprint: string;
  agentId: IntelligenceAgentId;
  runId: string | null;
  department: string;
  severity: IntelligenceSeverity;
  title: string;
  summary: string;
  status: IntelligenceFindingStatus;
  actionLevel: IntelligenceActionLevel;
  evidenceJson: IntelligenceEvidenceRef[];
  dataFreshnessAt: string | null;
  sourceModules: string[];
  occurrenceCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
};

export type IntelligenceProviderStatus = {
  configured: boolean;
  enabled: boolean;
  model: string;
  status: "ready" | "configuration_required" | "disabled" | "circuit_open" | "budget_exhausted";
  detail: string;
  dailyBudgetUsd: number;
  estimatedSpendUsd: number | null;
  externalSearchEnabled: boolean;
};

export type IntelligenceCommandCenterView = {
  generatedAt: string;
  provider: IntelligenceProviderStatus;
  overallHealth: "healthy" | "attention" | "critical" | "configuration_required" | "degraded";
  agents: IntelligenceAgentRecord[];
  activeRuns: IntelligenceRunRecord[];
  criticalFindings: IntelligenceFindingRecord[];
  unresolvedCount: number;
  pendingApprovals: number;
  dataFreshness: Array<{
    source: string;
    freshnessAt: string | null;
    status: "fresh" | "stale" | "unavailable" | "unknown";
    detail: string;
  }>;
  integrationHealth: Array<{
    name: string;
    status: string;
    detail: string | null;
  }>;
  dailyBriefing: {
    available: boolean;
    summary: string | null;
    generatedAt: string | null;
    runId: string | null;
  };
  recommendedActions: Array<{
    id: string;
    title: string;
    severity: IntelligenceSeverity;
    agentId: IntelligenceAgentId;
  }>;
  usage: {
    businessDate: string;
    estimatedSpendUsd: number;
    dailyBudgetUsd: number;
    callCount: number;
  };
  schemaReady: boolean;
  schemaDetail: string | null;
};
