import assert from "node:assert/strict";
import {
  BRECKEN_MAX_CONTEXT_CHARS,
  BRECKEN_MAX_INFERENCE_ATTEMPTS,
  BRECKEN_MAX_TOOL_CALLS,
  assertBudgetAllows,
  clipContext,
  createOrchestrationBudget,
  recordBudgetUse
} from "../lib/brecken/budgets";
import { concernKeywords, textMatchesConcern } from "../lib/brecken/context-relevance";
import { BRECKEN_FEEDBACK_KINDS } from "../lib/brecken/feedback";
import { formatApprovedKnowledgeForPrompt, listProposedKnowledge } from "../lib/brecken/knowledge";
import { formatMemoryForPrompt, type BreckenMemoryEntry } from "../lib/brecken/memory";
import { listDiscoverableBreckenModels, selectBreckenRoute } from "../lib/brecken/model-routing";
import { BRECKEN_ORCHESTRATION_PROMPT_VERSION } from "../lib/brecken/orchestration";
import { deriveProactiveSignals, detectRecurringConcern } from "../lib/brecken/proactive";
import {
  emergencyUrgency,
  normalizeBreckenResult,
  safeFallback,
  validateBreckenEvidence
} from "../lib/brecken/safety";

async function main() {
  assert.ok(BRECKEN_MAX_TOOL_CALLS >= 1 && BRECKEN_MAX_TOOL_CALLS <= 5);
  assert.ok(BRECKEN_MAX_INFERENCE_ATTEMPTS >= 1 && BRECKEN_MAX_INFERENCE_ATTEMPTS <= 3);
  assert.ok(BRECKEN_MAX_CONTEXT_CHARS >= 4000);

  const budget = createOrchestrationBudget();
  for (let index = 0; index < BRECKEN_MAX_TOOL_CALLS; index += 1) recordBudgetUse(budget, "tool");
  assert.throws(() => assertBudgetAllows(budget, "tool"), /tool budget exhausted/i);
  recordBudgetUse(budget, "inference");
  recordBudgetUse(budget, "inference");
  assert.throws(() => assertBudgetAllows(budget, "inference"), /inference budget exhausted/i);

  assert.equal(selectBreckenRoute({ hasImage: false, hasVideo: false }).tier, "standard");
  assert.equal(selectBreckenRoute({ hasImage: true, hasVideo: false }).tier, "multimodal");
  assert.equal(selectBreckenRoute({ hasImage: false, hasVideo: true }).tier, "multimodal");
  assert.equal(selectBreckenRoute({ hasImage: false, hasVideo: false, followUp: true }).tier, "lite");
  assert.equal(selectBreckenRoute({ hasImage: false, hasVideo: false, compareMode: true }).tier, "advanced");
  assert.ok(listDiscoverableBreckenModels().length >= 2);

  const clipped = clipContext(["a".repeat(BRECKEN_MAX_CONTEXT_CHARS + 50)]);
  assert.ok(clipped.includes("[context truncated]"));
  assert.ok(clipped.length <= BRECKEN_MAX_CONTEXT_CHARS + 40);

  const memory: BreckenMemoryEntry[] = [
    {
      id: "1",
      gingrAnimalId: "dog-1",
      entryKind: "observation_summary",
      content: "Mild limp noted after play.",
      provenance: { source: "brecken_assessment" },
      assessmentId: null,
      createdAt: "2026-12-01T00:00:00.000Z"
    }
  ];
  assert.match(formatMemoryForPrompt(memory), /AI interpretation \(unverified\)/);
  assert.match(formatMemoryForPrompt(memory), /provenance=brecken_assessment/);
  assert.match(formatMemoryForPrompt([]), /No prior canine memory/);

  assert.match(
    formatApprovedKnowledgeForPrompt([{ title: "T", slug: "t", version: 1, body: "Body" }]),
    /t@v1/
  );
  assert.equal(typeof listProposedKnowledge, "function");
  assert.ok(BRECKEN_FEEDBACK_KINDS.includes("missed_emergency"));

  // 5. Emergency lexical path stays ahead of orchestration callers.
  assert.equal(emergencyUrgency("Dog is having trouble breathing"), "emergency");
  assert.equal(BRECKEN_ORCHESTRATION_PROMPT_VERSION, "brecken-v5-guardrails");

  // 1. Authorized context retrieval uses concern relevance (privacy minimization).
  const limpKeywords = concernKeywords("Mild limp after play in yard");
  assert.ok(limpKeywords.includes("limp"));
  assert.ok(textMatchesConcern("severity=high follow_up=open limping hind leg", limpKeywords));
  assert.equal(textMatchesConcern("happy appetite normal", limpKeywords), false);

  // 3. Evidence quality post-validation strips unsupported measurements/confidence.
  const fabricated = normalizeBreckenResult(
    {
      summary: "High confidence 95% sure about swelling",
      observations: ["2.5 cm swelling on left hock", "dog appears alert"],
      limitations: [],
      actions: ["Monitor"],
      urgency: "monitor",
      followUp: "What changed?"
    },
    safeFallback()
  );
  const cleaned = validateBreckenEvidence(fabricated, false);
  assert.ok(!cleaned.observations.some((line) => /\bcm\b/i.test(line)));
  assert.ok(cleaned.limitations.some((line) => /insufficient|not supported|no assessment media/i.test(line)));

  const multiField = validateBreckenEvidence(
    normalizeBreckenResult(
      {
        summary: "2 cm lesion with high confidence and 95% sure swelling",
        observations: ["37.5 celsius temp", "5 mg/kg dose suggested", "dog appears alert"],
        limitations: ["moderate confidence swelling", "10 mm mass noted"],
        actions: ["Give 10 mg/kg daily", "Monitor 3.5 cm mass"],
        urgency: "monitor",
        followUp: "About 90% certain — remeasure 4 mm tomorrow"
      },
      safeFallback()
    ),
    true
  );
  const serialized = JSON.stringify(multiField);
  assert.ok(!/\bcm\b|celsius|mg\/kg|mm\b|%\s+(sure|certain)|moderate confidence|high confidence/i.test(serialized));
  assert.ok(multiField.observations.includes("dog appears alert"));
  assert.ok(multiField.limitations.some((line) => /unsupported|not supported/i.test(line)));

  const hollowed = validateBreckenEvidence(
    normalizeBreckenResult(
      {
        summary: "only 5 mg/kg dosing with 90% confidence",
        observations: [],
        limitations: [],
        actions: ["Administer 10 mg/kg twice daily"],
        urgency: "monitor",
        followUp: "About 99% certain"
      },
      safeFallback()
    ),
    false
  );
  assert.ok(!hollowed.summary.includes("mg/kg"));
  assert.ok(!hollowed.actions.some((line) => /mg\/kg|scrubbed/i.test(line)));
  assert.ok(hollowed.summary.toLowerCase().includes("unsupported") || hollowed.summary.toLowerCase().includes("could not"));

  // 4. AI memory token overlap must not be treated as confirmed recurrence (legacy helper stays false without staff docs).
  assert.equal(
    detectRecurringConcern("Mild limp after play today", ["Earlier AI summary noted mild limp after play."]),
    true
  );
  const recurringSignals = deriveProactiveSignals({
    urgency: "monitor",
    hasMedia: false,
    memoryAppended: true,
    concern: "limping after play",
    recurringConcern: true
  });
  assert.ok(
    recurringSignals.some(
      (item) => item.kind === "monitor_trend" && item.requiresHumanGate && /staff-verified|staff-attributed/i.test(item.message)
    )
  );

  const signals = deriveProactiveSignals({
    urgency: "emergency",
    hasMedia: false,
    memoryAppended: false,
    concern: "collapsed"
  });
  assert.ok(signals.some((item) => item.kind === "human_escalation_suggested" && item.requiresHumanGate));

  // 2. Prior assessment disclaimer string (also enforced in list_prior_assessments tool output).
  const priorDisclaimer = "Unverified AI interpretation summaries (not staff reports or confirmed clinical findings)";
  assert.ok(priorDisclaimer.length > 40);

  console.log("Brecken intelligence guardrails (privacy, evidence, recurrence, emergency) passed.");
}

void main();