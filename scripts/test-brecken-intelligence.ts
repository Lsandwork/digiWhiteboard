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
import { BRECKEN_FEEDBACK_KINDS } from "../lib/brecken/feedback";
import { formatApprovedKnowledgeForPrompt, listProposedKnowledge } from "../lib/brecken/knowledge";
import { formatMemoryForPrompt, type BreckenMemoryEntry } from "../lib/brecken/memory";
import { listDiscoverableBreckenModels, selectBreckenRoute } from "../lib/brecken/model-routing";
import { BRECKEN_ORCHESTRATION_PROMPT_VERSION } from "../lib/brecken/orchestration";
import { deriveProactiveSignals, detectRecurringConcern } from "../lib/brecken/proactive";
import { emergencyUrgency } from "../lib/brecken/safety";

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
  assert.match(formatMemoryForPrompt(memory), /Mild limp/);
  assert.match(formatMemoryForPrompt([]), /No prior canine memory/);

  assert.match(
    formatApprovedKnowledgeForPrompt([{ title: "T", slug: "t", version: 1, body: "Body" }]),
    /t@v1/
  );
  assert.equal(typeof listProposedKnowledge, "function");
  assert.ok(BRECKEN_FEEDBACK_KINDS.includes("missed_emergency"));

  // Emergency lexical path stays ahead of orchestration callers.
  assert.equal(emergencyUrgency("Dog is having trouble breathing"), "emergency");
  assert.equal(BRECKEN_ORCHESTRATION_PROMPT_VERSION, "brecken-v4-intelligence");

  const signals = deriveProactiveSignals({
    urgency: "emergency",
    hasMedia: false,
    memoryAppended: false,
    concern: "collapsed"
  });
  assert.ok(signals.some((item) => item.kind === "human_escalation_suggested" && item.requiresHumanGate));

  assert.equal(
    detectRecurringConcern("Mild limp after play today", ["Earlier shift noted mild limp after play in yard."]),
    true
  );
  assert.equal(detectRecurringConcern("Happy and eating", ["Prior vomiting episode noted."]), false);
  const recurringSignals = deriveProactiveSignals({
    urgency: "monitor",
    hasMedia: false,
    memoryAppended: true,
    concern: "limping after play",
    recurringConcern: true
  });
  assert.ok(recurringSignals.some((item) => item.kind === "monitor_trend" && item.requiresHumanGate));

  console.log("Brecken intelligence routing, budgets, memory/knowledge helpers, and proactive gates passed.");
}

void main();
