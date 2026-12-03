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

export function deriveProactiveSignals(input: {
  urgency: BreckenResult["urgency"];
  hasMedia: boolean;
  memoryAppended: boolean;
  concern: string;
}): BreckenProactiveSignal[] {
  const signals: BreckenProactiveSignal[] = [];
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
