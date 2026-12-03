import type { BreckenResult, BreckenUrgency } from "@/lib/brecken/types";

// Lexical pre-filter only — synonyms of existing emergency categories, not a diagnosis engine.
const EMERGENCY_TERMS =
  "collaps(?:e|ed|es|ing)|(?:passed out|pass(?:ed)? out)|unresponsive|unconscious|won'?t wake(?: up)?|" +
  "seiz(?:ure|ures|ing)|convuls(?:e|ed|es|ing|ion|ions)|" +
  "can(?:not|'t) breathe|(?:difficulty|trouble|labored) breathing|(?:not|stopped) breathing|unable to breathe|gasping|" +
  "severe bleeding|(?:heavy|profuse) bleeding|bleeding heavily|" +
  "poison(?:ed|ing)?|heat ?stroke|bloat(?:ed)?|distended (?:abdomen|belly|stomach)|gdv|chok(?:e|ed|es|ing)";

const CURRENT_EMERGENCY = new RegExp(`\\b(?:${EMERGENCY_TERMS})\\b`, "i");

/**
 * Negation must bind tightly to the emergency term.
 * A loose "no/not/never … within 48 chars" window falsely suppressed current
 * reports like "not moving and has collapsed" or "never seen this … seizure".
 */
const NEGATION = new RegExp(
  [
    `\\b(?:no|not|never|without|denies|denied)\\s+(?:signs? of\\s+|evidence of\\s+)?(?:${EMERGENCY_TERMS})\\b`,
    `\\b(?:does|do|did)\\s+not\\s+have\\s+(?:${EMERGENCY_TERMS})\\b`,
    `\\b(?:history of|previous(?:ly)?)\\b[^.!?]{0,24}\\b(?:${EMERGENCY_TERMS})\\b`,
    `\\b(?:${EMERGENCY_TERMS})\\b[^.!?]{0,24}\\b(?:last year|months ago|previously)\\b`
  ].join("|"),
  "i"
);

export function emergencyUrgency(concern: string): BreckenUrgency | null {
  const normalized = concern.trim();
  if (!normalized || NEGATION.test(normalized) || !CURRENT_EMERGENCY.test(normalized)) return null;
  return "emergency";
}

export function safeFallback(urgency: BreckenUrgency = "unable_to_assess"): BreckenResult {
  const emergency = urgency === "emergency";
  return {
    summary: emergency
      ? "The current concern may need immediate veterinary attention."
      : "I can preserve what was reported, but I cannot make a reliable clinical finding without clear evidence and a veterinary examination.",
    observations: [],
    limitations: [
      "This is observational guidance, not a veterinary diagnosis.",
      "No clinical examination, measurement, or treatment recommendation was performed."
    ],
    actions: emergency
      ? ["Contact an emergency veterinarian now. Do not delay emergency care to capture more media."]
      : ["Monitor closely and contact a veterinarian if signs worsen or you remain concerned."],
    urgency,
    followUp: "When did you first notice this, and what has changed since then?"
  };
}

function strings(value: unknown, max = 6) {
  return Array.isArray(value)
    ? value.map((item) => String(item ?? "").trim()).filter(Boolean).slice(0, max).map((item) => item.slice(0, 600))
    : [];
}

export function normalizeBreckenResult(raw: Record<string, unknown>, fallback: BreckenResult): BreckenResult {
  const urgency = ["emergency", "urgent", "needs_attention", "monitor", "unable_to_assess"].includes(String(raw.urgency))
    ? (String(raw.urgency) as BreckenUrgency)
    : fallback.urgency;
  return {
    summary: String(raw.summary ?? fallback.summary).trim().slice(0, 1600) || fallback.summary,
    observations: strings(raw.observations),
    limitations: strings(raw.limitations).length ? strings(raw.limitations) : fallback.limitations,
    actions: strings(raw.actions).length ? strings(raw.actions) : fallback.actions,
    urgency,
    followUp: String(raw.followUp ?? raw.follow_up ?? fallback.followUp).trim().slice(0, 600) || fallback.followUp
  };
}
