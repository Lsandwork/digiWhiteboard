import type { IntelligenceToolName } from "@/lib/intelligence/types";

/** Canonical allowlist — gateway rejects any name outside this set. */
export const INTELLIGENCE_TOOL_ALLOWLIST: readonly IntelligenceToolName[] = [
  "get_operations_snapshot",
  "get_dog_status_exceptions",
  "get_yard_capacity",
  "get_rotation_status",
  "get_enrichment_status",
  "get_body_check_completion",
  "get_boarding_departures",
  "get_training_schedule",
  "get_fleet_summary",
  "get_transportation_exceptions",
  "get_system_health",
  "get_whiteboard_freshness",
  "get_integration_health",
  "get_sanitized_error_summary",
  "get_revenue_summary",
  "get_service_utilization",
  "get_client_issue_summary",
  "get_unresolved_requests",
  "get_staff_coverage",
  "get_training_compliance",
  "get_marketing_summary",
  "search_authorized_external_sources",
  "create_recommendation",
  "create_approval_request"
] as const;

const FOCUS_PROPERTY = {
  focus: {
    type: "string",
    description: "Optional narrow focus for the tool query."
  }
} as const;

const READ_ONLY_SCHEMA = {
  type: "object",
  properties: { ...FOCUS_PROPERTY },
  additionalProperties: false
} as const;

const CREATE_RECOMMENDATION_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", description: "Short recommendation title." },
    body: { type: "string", description: "Recommendation body for human review." },
    expected_impact: { type: "string" },
    rationale: { type: "string" },
    focus: { type: "string" }
  },
  required: ["title", "body"],
  additionalProperties: false
} as const;

const CREATE_APPROVAL_SCHEMA = {
  type: "object",
  properties: {
    action_key: { type: "string", description: "Stable action identifier for approvers." },
    action_scope: {
      type: "object",
      description: "JSON scope of the proposed Level 3 action.",
      additionalProperties: true
    },
    title: { type: "string" },
    rationale: { type: "string" },
    focus: { type: "string" }
  },
  required: ["action_key", "title"],
  additionalProperties: false
} as const;

const EXTERNAL_SEARCH_SCHEMA = {
  type: "object",
  properties: {
    query: { type: "string", description: "Search query (allowlisted sources only)." },
    topics: {
      type: "array",
      items: { type: "string", enum: ["heat", "air_quality", "weather"] },
      description: "Optional topic hints for public environmental data."
    },
    focus: { type: "string" }
  },
  additionalProperties: false
} as const;

type ToolJsonSchema = {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties: boolean;
};

export const INTELLIGENCE_TOOL_JSON_SCHEMAS: Record<IntelligenceToolName, ToolJsonSchema> = {
  get_operations_snapshot: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_dog_status_exceptions: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_yard_capacity: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_rotation_status: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_enrichment_status: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_body_check_completion: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_boarding_departures: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_training_schedule: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_fleet_summary: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_transportation_exceptions: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_system_health: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_whiteboard_freshness: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_integration_health: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_sanitized_error_summary: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_revenue_summary: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_service_utilization: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_client_issue_summary: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_unresolved_requests: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_staff_coverage: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_training_compliance: READ_ONLY_SCHEMA as ToolJsonSchema,
  get_marketing_summary: READ_ONLY_SCHEMA as ToolJsonSchema,
  search_authorized_external_sources: EXTERNAL_SEARCH_SCHEMA as unknown as ToolJsonSchema,
  create_recommendation: CREATE_RECOMMENDATION_SCHEMA as unknown as ToolJsonSchema,
  create_approval_request: CREATE_APPROVAL_SCHEMA as unknown as ToolJsonSchema
};

export function isAllowedIntelligenceToolName(value: string): value is IntelligenceToolName {
  return (INTELLIGENCE_TOOL_ALLOWLIST as readonly string[]).includes(value);
}

/** Reject tool args that attempt unrestricted SQL, HTTP, or credential passthrough. */
export function validateToolArgsShape(args: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (args == null) return { ok: true, value: {} };
  if (typeof args !== "object" || Array.isArray(args)) {
    return { ok: false, error: "Tool arguments must be a JSON object." };
  }
  const record = args as Record<string, unknown>;
  const blockedKeys = /^(sql|query|http|url|fetch|token|secret|password|api_key|authorization)$/i;
  for (const key of Object.keys(record)) {
    if (blockedKeys.test(key)) {
      return { ok: false, error: `Disallowed argument key: ${key}` };
    }
    const value = record[key];
    if (typeof value === "string") {
      const lower = value.toLowerCase();
      if (/\bselect\b.+\bfrom\b/i.test(value) || lower.startsWith("http://") || lower.startsWith("https://")) {
        return { ok: false, error: "Unrestricted SQL or HTTP is not permitted in tool arguments." };
      }
    }
  }
  return { ok: true, value: record };
}