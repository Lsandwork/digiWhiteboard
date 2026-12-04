import type { BreckenAssessmentSummary, BreckenUrgency } from "@/lib/brecken/types";

export const ATTENTION_URGENCIES = ["emergency", "urgent", "needs_attention"] as const;

export function isAttentionUrgency(value: string): value is (typeof ATTENTION_URGENCIES)[number] {
  return (ATTENTION_URGENCIES as readonly string[]).includes(value);
}

export function completedAssessments(items: BreckenAssessmentSummary[]) {
  return items.filter((item) => item.status === "analyzed" || item.status === "reviewed");
}

/** Completed assessments whose saved urgency still calls for attention. */
export function activeConcerns(items: BreckenAssessmentSummary[]) {
  return completedAssessments(items).filter((item) => isAttentionUrgency(item.urgency));
}

/** Attention-level assessments with no human review recorded yet. */
export function outstandingFollowUps(items: BreckenAssessmentSummary[]) {
  return items.filter((item) => item.status === "analyzed" && isAttentionUrgency(item.urgency));
}

export function processingAssessments(items: BreckenAssessmentSummary[]) {
  return items.filter((item) => item.status === "draft");
}

export type Recommendation = {
  assessmentId: string;
  dogName: string | null;
  urgency: BreckenUrgency;
  action: string;
  createdAt: string;
};

export function recordedRecommendations(items: BreckenAssessmentSummary[]): Recommendation[] {
  return outstandingFollowUps(items).flatMap((item) =>
    item.actions.filter((action) => action.trim()).map((action) => ({
      assessmentId: item.id,
      dogName: item.dogName,
      urgency: item.urgency,
      action: action.trim(),
      createdAt: item.createdAt
    }))
  );
}

export type TimelineSource =
  | "staff_observation"
  | "ai_summary"
  | "ai_observation"
  | "limitation"
  | "human_review"
  | "conversation"
  | "recorded_feedback"
  | "documented_outcome";

export type TimelineEntry = {
  id: string;
  at: string;
  source: TimelineSource;
  text: string;
  assessmentId: string;
  verified?: boolean;
};

export type RecordedFeedback = {
  id: string;
  assessmentId: string;
  kind: string;
  notes: string;
  createdAt: string;
  verified: boolean;
};

const AUTHOR_LABEL = { staff: "Staff message", brecken: "Brecken reply", reviewer: "Reviewer message" } as const;

export const TIMELINE_LABEL: Record<TimelineSource, string> = {
  staff_observation: "Staff observation",
  ai_summary: "AI interpretation",
  ai_observation: "AI interpretation",
  limitation: "Not determined",
  human_review: "Human review",
  conversation: "Conversation",
  recorded_feedback: "Recorded feedback",
  documented_outcome: "Documented outcome"
};

export function timelineLabel(entry: Pick<TimelineEntry, "source" | "verified">) {
  if (entry.source === "recorded_feedback") return entry.verified ? "Verified finding" : "Recorded feedback";
  return TIMELINE_LABEL[entry.source];
}

const SOURCE_ORDER: Record<TimelineSource, number> = {
  staff_observation: 0,
  ai_summary: 1,
  ai_observation: 2,
  limitation: 3,
  human_review: 4,
  documented_outcome: 5,
  conversation: 6,
  recorded_feedback: 7
};

/** Timeline built only from assessment, review, message, and feedback records already returned to the client. */
export function assessmentTimeline(items: BreckenAssessmentSummary[], feedback: RecordedFeedback[] = []): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  for (const item of items) {
    if (item.concern.trim()) {
      entries.push({ id: `${item.id}:concern`, at: item.createdAt, source: "staff_observation", text: item.concern.trim(), assessmentId: item.id });
    }
    if (item.summary.trim()) {
      entries.push({ id: `${item.id}:summary`, at: item.createdAt, source: "ai_summary", text: item.summary.trim(), assessmentId: item.id });
    }
    item.observations.forEach((text, index) => {
      const value = text.trim();
      if (value) entries.push({ id: `${item.id}:obs:${index}`, at: item.createdAt, source: "ai_observation", text: value, assessmentId: item.id });
    });
    item.limitations.forEach((text, index) => {
      const value = text.trim();
      if (value) entries.push({ id: `${item.id}:lim:${index}`, at: item.createdAt, source: "limitation", text: value, assessmentId: item.id });
    });
    if (item.review?.notes.trim()) {
      entries.push({
        id: `${item.id}:review`,
        at: item.review.reviewedAt,
        source: "human_review",
        text: item.review.notes.trim(),
        assessmentId: item.id
      });
    }
    if (readRecordedOrchestration(item.orchestration)?.memoryAppended === true) {
      entries.push({
        id: `${item.id}:memory-updated`,
        at: item.createdAt,
        source: "documented_outcome",
        text: "Canine memory was updated",
        assessmentId: item.id
      });
    }
    for (const message of item.messages ?? []) {
      const speaker = AUTHOR_LABEL[message.authorType] ?? message.authorType;
      entries.push({
        id: message.id,
        at: message.createdAt,
        source: "conversation",
        text: `${speaker}: ${message.content}`,
        assessmentId: item.id
      });
    }
  }
  for (const item of feedback) {
    const note = item.notes.trim();
    entries.push({
      id: item.id,
      at: item.createdAt,
      source: "recorded_feedback",
      text: `${item.kind.replaceAll("_", " ")}${note ? `: ${note}` : ""}`,
      assessmentId: item.assessmentId,
      verified: item.verified
    });
  }
  return entries.sort((left, right) => left.at.localeCompare(right.at) || SOURCE_ORDER[left.source] - SOURCE_ORDER[right.source] || left.id.localeCompare(right.id));
}

export function dogAssessments(items: BreckenAssessmentSummary[], dogId: string) {
  return items.filter((item) => item.dogExternalId === dogId);
}

export function mergeOpenedAssessment(items: BreckenAssessmentSummary[], opened: BreckenAssessmentSummary | null) {
  if (!opened) return items;
  const index = items.findIndex((item) => item.id === opened.id);
  if (index < 0) return [opened, ...items];
  const next = items.slice();
  next[index] = { ...items[index], ...opened, messages: opened.messages?.length ? opened.messages : items[index].messages, review: opened.review ?? items[index].review };
  return next;
}

export function urgencyLabel(value: string) {
  return value.replaceAll("_", " ");
}

const AUTHORIZED_CONTEXT: Record<string, string> = {
  retrieve_canine_memory: "Canine memory",
  retrieve_ruffops_context: "RuffOps context",
  list_prior_assessments: "Prior assessments",
  propose_escalation: "Escalation gate"
};

const RECURRING_CONCERN_PREFIX =
  "Documented staff-verified feedback or staff-attributed notes suggest a similar concern";

export type RecordedProactiveSignal = {
  kind: string;
  message: string;
  requiresHumanGate: boolean;
  recurringConcern: boolean;
};

export type RecordedOrchestration = {
  routeReason: string;
  contextUsed: string[];
  memoryAppended: boolean | null;
  cancelled: boolean;
  proactive: RecordedProactiveSignal[];
};

/** Reads only fields stored on assessment.orchestration. Unknown tools and missing booleans are omitted. */
export function readRecordedOrchestration(value: unknown): RecordedOrchestration | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const route = record.route && typeof record.route === "object" ? record.route as Record<string, unknown> : null;
  const routeReason = route && typeof route.reason === "string" ? route.reason.trim() : "";
  const contextUsed = Array.isArray(record.toolsUsed)
    ? record.toolsUsed.flatMap((tool) => {
      const label = typeof tool === "string" ? AUTHORIZED_CONTEXT[tool] : "";
      return label ? [label] : [];
    })
    : [];
  const memoryAppended = typeof record.memoryAppended === "boolean" ? record.memoryAppended : null;
  const cancelled = record.cancelled === true;
  const proactive = Array.isArray(record.proactive)
    ? record.proactive.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const signal = item as { kind?: unknown; message?: unknown; requiresHumanGate?: unknown };
      const message = typeof signal.message === "string" ? signal.message.trim() : "";
      if (!message) return [];
      return [{
        kind: typeof signal.kind === "string" && signal.kind.trim() ? signal.kind.trim() : "signal",
        message,
        requiresHumanGate: signal.requiresHumanGate === true,
        recurringConcern: message.startsWith(RECURRING_CONCERN_PREFIX)
      }];
    })
    : [];
  if (!routeReason && !contextUsed.length && memoryAppended === null && !cancelled && !proactive.length) return null;
  return { routeReason, contextUsed, memoryAppended, cancelled, proactive };
}

export function proactiveSignalText(signal: RecordedProactiveSignal) {
  const label = signal.recurringConcern ? "Recorded recurring-concern signal" : signal.kind;
  const gate = signal.requiresHumanGate ? " Needs a person. Not done." : "";
  return `${label}. ${signal.message}${gate}`;
}
