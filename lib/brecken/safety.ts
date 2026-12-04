import type { BreckenResult, BreckenUrgency } from "@/lib/brecken/types";

/**
 * Lexical pre-filter. One current, unqualified emergency mention forces the
 * safe fallback before Gemini. A negation or history cue suppresses only the
 * mention it governs, so "not moving and has collapsed" and "never seen this
 * before, he is having a seizure" stay emergencies.
 *
 * Lethargy, pale gums, repeated vomiting, and not eating alone are omitted.
 * Those reports still go to the model for veterinary review.
 */
const SYMPTOM_SOURCES = [
  String.raw`\bcollaps(?:ing|es|ed|e)\b`,
  String.raw`\bpass(?:ed)?\s+out\b`,
  String.raw`\bunresponsive(?:ness)?\b`,
  String.raw`\bunconscious\b`,
  String.raw`\bmotionless\b`,
  String.raw`\bimmobile\b`,
  String.raw`\bwon['’]?t\s+wake(?:\s+up)?\b`,
  String.raw`\bseiz(?:ures|ure|ing)\b`,
  String.raw`\bconvuls(?:ive|ions|ion|ing|ed|es|e)\b`,
  String.raw`\bcan(?:not|\s+not|['’]t)\s+breathe\b`,
  String.raw`\b(?:difficulty|trouble|labored|laboured)\s+breathing\b`,
  String.raw`\b(?:is|are|was|were)(?:n['’]?t|\s+not)\s+breathing\b`,
  String.raw`\b(?:not|stopped)\s+breathing\b`,
  String.raw`\bunable\s+to\s+breathe\b`,
  String.raw`\bgasping\b`,
  String.raw`\bsevere\s+bleeding\b`,
  String.raw`\b(?:heavy|profuse)\s+bleeding\b`,
  String.raw`\bbleeding\s+heavily\b`,
  String.raw`\bpoison(?:ing|ed)?\b`,
  String.raw`\bheat\s?stroke\b`,
  String.raw`\bbloat(?:ing|ed)?\b`,
  String.raw`\bgdv\b`,
  String.raw`\bchok(?:e|ed|es|ing)\b`,
  String.raw`\b(?:is|are|was|were)(?:n['’]?t|\s+not)\s+moving\b`,
  String.raw`\b(?:has|have|had)(?:n['’]?t|\s+not)\s+been\s+moving\b`,
  String.raw`\bnot\s+moving\b`,
  String.raw`\bstopped\s+moving\b`,
  String.raw`\b(?:can(?:not|\s+not|['’]t)|unable\s+to)\s+move\b`,
  String.raw`\b(?:acute\s+)?gastric\s+dilat(?:ation|ion)(?:[-\s]+volvulus)?\b`,
  String.raw`\b(?:gastric|stomach)\s+torsion\b`,
  String.raw`\btwisted\s+stomach\b`,
  String.raw`\b(?:abdomen|belly|stomach)\s+(?:is|looks|appears|seems|feels)\s+(?:very\s+|really\s+|extremely\s+|quite\s+)?twisted\b`,
  String.raw`\b(?:(?:distended|swollen|tight|taut)\s*,?\s+){1,3}(?:abdomen|belly|stomach)\b`,
  String.raw`\b(?:abdomen|belly|stomach)\s+(?:is|looks|appears|seems|feels)\s+(?:very\s+|really\s+|extremely\s+|quite\s+)?(?:distended|swollen|tight|taut)\b`,
  String.raw`\b(?:is|looks|appears|seems|feels|still)\s+(?:very\s+|really\s+|extremely\s+|quite\s+)?distended\b`
];

const POLARITY_CUE = String.raw`\b(?:never|without|denies|denied|cannot|(?:do|does|did|is|are|was|were|has|have|had|would|could|should|wo|can)n['’]?t|not|no)\b`;
const HISTORY_CUE = String.raw`\b(?:history\s+of|previous(?:ly)?|last\s+year|a\s+year\s+ago|years\s+ago|months\s+ago)\b`;
const TIME_CUE_SOURCE = String.raw`\b(?:last\s+year|a\s+year\s+ago|years\s+ago|months\s+ago)\b`;
const GAP_FILLER = "a|an|the|any|some|of|to|for|with|from|his|her|their|its|my|our|your|he|she|it|they|him|them|we|i|you|there|is|are|was|were|be|been|being|am|has|have|had|having|do|does|did|just|still|now|currently|really|even|also|that|this|these|those|sign|signs|evidence|episode|episodes|history|recent|prior|past|known|active|actively|dog|puppy|very";
const COORD_FILLER = "a|an|the|any|some|of|his|her|their|its|my|our|your|very|really|possible|suspected|acute|severe|bad|obvious";

function symptomPattern() {
  return new RegExp(SYMPTOM_SOURCES.join("|"), "gi");
}

function clauseStart(text: string, index: number, breaks: string) {
  let start = 0;
  for (let i = index - 1; i >= 0; i -= 1) {
    if (breaks.includes(text[i] ?? "")) {
      start = i + 1;
      break;
    }
  }
  return start;
}

function clauseEnd(text: string, index: number) {
  for (let i = index; i < text.length; i += 1) {
    if (".!?;\n".includes(text[i] ?? "")) return i;
  }
  return text.length;
}

function isTightlyGoverned(before: string, cue: string) {
  const filler = `(?:\\s+\\b(?:${GAP_FILLER})\\b){0,6}`;
  if (new RegExp(`(?:${cue})${filler}\\s+$`, "i").test(before)) return true;
  const coord = `(?:\\s+\\b(?:${COORD_FILLER})\\b){0,4}`;
  const symptom = SYMPTOM_SOURCES.join("|");
  return new RegExp(
    `(?:${cue})${filler}\\s+(?:${symptom})(?:\\s+\\b(?:and|or)\\b${coord}\\s+(?:${symptom}))*\\s+\\b(?:and|or)\\b${coord}\\s+$`,
    "i"
  ).test(before);
}

function timeGapAllows(afterCue: string, between: string, cueIsAfter: boolean) {
  let gap = between;
  if (!cueIsAfter) gap = gap.replace(/^\s*,\s*/, "");
  if (cueIsAfter) {
    const trailingOnly = /^[\s.]*$/.test(afterCue);
    const stripped = gap.replace(/^\s*,\s*/, "").replace(/\s*,\s*$/, "");
    if (gap.includes(",") && !(stripped.trim() === "" && trailingOnly)) return false;
    gap = stripped;
    if (/\b(?:and|or)\b/i.test(gap)) return false;
  }
  if (/[.!?;]|\b(?:but|however|although|except|yet|now|today|currently)\b/i.test(gap)) return false;
  const tokens = gap.trim() ? gap.trim().split(/\s+/) : [];
  return tokens.length <= 5;
}

function isTimeHistorical(text: string, start: number, end: number) {
  const origin = clauseStart(text, start, ".!?;\n");
  const limit = clauseEnd(text, start);
  const clause = text.slice(origin, limit);
  const relStart = start - origin;
  const relEnd = end - origin;
  for (const cue of clause.matchAll(new RegExp(TIME_CUE_SOURCE, "gi"))) {
    const cueStart = cue.index ?? 0;
    const cueEnd = cueStart + cue[0].length;
    if (cueStart < relEnd && cueEnd > relStart) continue;
    const cueIsAfter = cueStart >= relEnd;
    const between = cueIsAfter ? clause.slice(relEnd, cueStart) : clause.slice(cueEnd, relStart);
    if (timeGapAllows(clause.slice(cueEnd), between, cueIsAfter)) return true;
  }
  return false;
}

function isExcludedImmobility(text: string, start: number, end: number) {
  const matched = text.slice(start, end);
  if (!/\bmov(?:e|ing)$/i.test(matched)) return false;
  return /^\s+(?:him|her|them|it|me|us|you|the|a|an|his|their|its|my|our|your|this|that|forward|on|well|properly|normally|right|fine|correctly|smoothly|freely|bowels?)\b/i.test(text.slice(end));
}

function isSuppressed(text: string, start: number, end: number) {
  const before = text.slice(clauseStart(text, start, ".!?;\n,"), start);
  return isTightlyGoverned(before, POLARITY_CUE) || isTightlyGoverned(before, HISTORY_CUE) || isTimeHistorical(text, start, end);
}

export function emergencyUrgency(concern: string): BreckenUrgency | null {
  const text = concern.trim();
  if (!text) return null;
  for (const match of text.matchAll(symptomPattern())) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (isExcludedImmobility(text, start, end)) continue;
    if (!isSuppressed(text, start, end)) return "emergency";
  }
  return null;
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

const MEASUREMENT_RE =
  /\b\d+(\.\d+)?\s*(%|degrees|°|cm|mm|mg\/kg|mg|kg|lb|pounds?|fahrenheit|celsius)\b|\b\d+\s*\/\s*\d+\b/gi;
const CONFIDENCE_RE =
  /\b(high|low|moderate)\s+confidence\b|\b\d{1,3}\s*%\s+(sure|certain|confident)\b|\bcertainty\s*(score|level)?\b/gi;
const EVIDENCE_SCRUBBED = "[evidence scrubbed]";
const SCRUBBED_TOKEN = EVIDENCE_SCRUBBED.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SUMMARY_UNSUPPORTED_REPLACEMENT =
  "Brecken could not present a summary because the model output included unsupported measurements or certainty claims.";
const FOLLOWUP_UNSUPPORTED_REPLACEMENT =
  "What did you observe, and what has changed since you first noticed it?";

function scrubFabricatedClaims(text: string): { text: string; changed: boolean } {
  const changed = MEASUREMENT_RE.test(text) || CONFIDENCE_RE.test(text);
  MEASUREMENT_RE.lastIndex = 0;
  CONFIDENCE_RE.lastIndex = 0;
  const out = text
    .replace(MEASUREMENT_RE, EVIDENCE_SCRUBBED)
    .replace(CONFIDENCE_RE, EVIDENCE_SCRUBBED)
    .replace(/\s{2,}/g, " ")
    .trim();
  return { text: out, changed: changed || out !== text };
}

function lineHadFabrication(line: string) {
  MEASUREMENT_RE.lastIndex = 0;
  CONFIDENCE_RE.lastIndex = 0;
  return MEASUREMENT_RE.test(line) || CONFIDENCE_RE.test(line);
}

function scrubEvidenceLine(line: string): { text: string; changed: boolean; dropped: boolean } {
  const scrubbed = scrubFabricatedClaims(line);
  const placeholderOnly = new RegExp(`^(?:${SCRUBBED_TOKEN}\\s*)+$`, "i").test(scrubbed.text);
  const partialScrub = scrubbed.text.includes(EVIDENCE_SCRUBBED);
  if (!scrubbed.text || placeholderOnly || partialScrub) {
    return { text: "", changed: scrubbed.changed || lineHadFabrication(line) || partialScrub, dropped: true };
  }
  return { text: scrubbed.text, changed: scrubbed.changed, dropped: false };
}

function finalizeScrubbedScalar(
  original: string,
  scrubbed: { text: string; changed: boolean },
  replacement: string
): { text: string; changed: boolean } {
  const placeholderOnly = !scrubbed.text || new RegExp(`^(?:${SCRUBBED_TOKEN}\\s*)+$`, "i").test(scrubbed.text);
  const partialScrub = scrubbed.text.includes(EVIDENCE_SCRUBBED);
  const fabricated = scrubbed.changed || lineHadFabrication(original) || partialScrub;
  if (placeholderOnly || partialScrub || (!scrubbed.text && fabricated)) {
    return { text: replacement, changed: true };
  }
  return { text: scrubbed.text, changed: scrubbed.changed };
}

/** Post-inference strip of unsupported measurements/confidence; record insufficient evidence explicitly. */
export function validateBreckenEvidence(result: BreckenResult, hasMedia: boolean): BreckenResult {
  let removed = false;
  const observations: string[] = [];
  for (const line of result.observations) {
    const scrubbed = scrubEvidenceLine(line);
    if (scrubbed.changed) removed = true;
    if (scrubbed.dropped) continue;
    observations.push(scrubbed.text);
  }

  const summaryScrub = finalizeScrubbedScalar(result.summary, scrubFabricatedClaims(result.summary), SUMMARY_UNSUPPORTED_REPLACEMENT);
  let summary = summaryScrub.text;
  if (summaryScrub.changed) removed = true;

  const limitations: string[] = [];
  for (const line of result.limitations) {
    const scrubbed = scrubEvidenceLine(line);
    if (scrubbed.changed) removed = true;
    if (!scrubbed.dropped) limitations.push(scrubbed.text);
  }

  const actions: string[] = [];
  for (const line of result.actions) {
    const scrubbed = scrubEvidenceLine(line);
    if (scrubbed.changed) removed = true;
    if (!scrubbed.dropped) actions.push(scrubbed.text);
  }

  const followScrub = finalizeScrubbedScalar(
    result.followUp,
    scrubFabricatedClaims(result.followUp),
    FOLLOWUP_UNSUPPORTED_REPLACEMENT
  );
  let followUp = followScrub.text;
  if (followScrub.changed) removed = true;

  if (!hasMedia && observations.length === 0 && result.observations.length > 0) {
    removed = true;
    limitations.push(
      "Supplied evidence was insufficient to retain specific visible observations; none are presented as confirmed findings."
    );
  }
  if (removed && !limitations.some((item) => /unsupported|insufficient|not supported/i.test(item))) {
    limitations.push(
      "Some model phrasing was removed because it was not supported by supplied media or authorized context."
    );
  }
  if (!hasMedia && !observations.length && !limitations.some((item) => /no media|insufficient evidence/i.test(item))) {
    limitations.push("No assessment media was supplied; visible findings cannot be verified from video or photos.");
  }

  const fallback = safeFallback(result.urgency);
  const nextLimitations = limitations.length
    ? limitations.slice(0, 8)
    : removed
      ? fallback.limitations.slice(0, 8)
      : result.limitations.slice(0, 8);
  const nextActions = actions.length
    ? actions.slice(0, 6)
    : removed && result.actions.some((line) => lineHadFabrication(line) || line.includes(EVIDENCE_SCRUBBED))
      ? fallback.actions.slice(0, 6)
      : result.actions.slice(0, 6);

  return {
    ...result,
    summary,
    observations,
    limitations: nextLimitations,
    actions: nextActions,
    followUp
  };
}
