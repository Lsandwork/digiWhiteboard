import type { BreckenResult } from "@/lib/brecken/types";

/**
 * Deterministic proactive signals from an assessment result.
 * No cron jobs, no historical replay — only in-request triggers.
 */
export type BreckenProactiveSignal = {
  kind: "follow_up_suggested" | "human_escalation_suggested" | "monitor_trend";
  message: string;
  requiresHumanGate: boolean;
};

function concernTokens(concern: string) {
  const stop = new Set(["after", "today", "still", "about", "there", "their", "would", "could", "should"]);
  return concern
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 4 && !stop.has(token));
}

/** Deterministic overlap between current concern and prior memory text (no model). */
export function detectRecurringConcern(concern: string, priorMemoryText: string[]): boolean {
  const tokens = concernTokens(concern);
  if (tokens.length < 1) return false;
  const haystack = priorMemoryText.join(" ").toLowerCase();
  if (!haystack.trim()) return false;
  const matches = tokens.filter((token) => haystack.includes(token));
  return matches.length >= Math.min(2, tokens.length);
}

export function deriveProactiveSignals(input: {
  urgency: BreckenResult["urgency"];
  hasMedia: boolean;
  memoryAppended: boolean;
  concern: string;
  recurringConcern?: boolean;
}): BreckenProactiveSignal[] {
  const signals: BreckenProactiveSignal[] = [];
  if (input.recurringConcern && input.urgency !== "emergency") {
    signals.push({
      kind: "monitor_trend",
      message:
        "Documented staff-verified feedback or staff-attributed notes suggest a similar concern for this Gingr animal. Coordinate follow-up with on-site staff; Brecken does not open incidents automatically.",
      requiresHumanGate: true
    });
  }
  if (input.urgency === "emergency" || input.urgency === "urgent") {
    signals.push({
      kind: "human_escalation_suggested",
      message: "Escalate to on-site lead / emergency veterinarian. Brecken does not create incidents automatically.",
      requiresHumanGate: true
    });
  } else if (input.urgency === "needs_attention") {
    signals.push({
      kind: "follow_up_suggested",
      message: "Schedule a staff follow-up observation within the current shift.",
      requiresHumanGate: true
    });
  } else if (input.urgency === "monitor" && input.memoryAppended) {
    signals.push({
      kind: "monitor_trend",
      message: "Prior memory was updated; continue routine monitoring without automated alerts.",
      requiresHumanGate: false
    });
  }
  if (!input.hasMedia && input.concern.trim().length > 0 && input.urgency !== "emergency") {
    signals.push({
      kind: "follow_up_suggested",
      message: "Consider attaching a photo or short video if the concern persists.",
      requiresHumanGate: false
    });
  }
  return signals;
}
