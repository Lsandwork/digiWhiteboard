/** Hard bounds for Brecken orchestration — no recursive agent loops. */
export const BRECKEN_MAX_TOOL_CALLS = 4;
export const BRECKEN_MAX_INFERENCE_ATTEMPTS = 2;
export const BRECKEN_MAX_CONTEXT_CHARS = 12_000;
export const BRECKEN_MAX_MEMORY_ENTRIES = 8;
export const BRECKEN_ORG_SCOPE = "ruffops";

export type BreckenOrchestrationBudget = {
  toolCalls: number;
  inferenceAttempts: number;
  cancelled: boolean;
};

export function createOrchestrationBudget(): BreckenOrchestrationBudget {
  return { toolCalls: 0, inferenceAttempts: 0, cancelled: false };
}

export function assertBudgetAllows(
  budget: BreckenOrchestrationBudget,
  kind: "tool" | "inference"
) {
  if (budget.cancelled) throw new Error("Brecken request was cancelled.");
  if (kind === "tool" && budget.toolCalls >= BRECKEN_MAX_TOOL_CALLS) {
    throw new Error("Brecken tool budget exhausted for this request.");
  }
  if (kind === "inference" && budget.inferenceAttempts >= BRECKEN_MAX_INFERENCE_ATTEMPTS) {
    throw new Error("Brecken inference budget exhausted for this request.");
  }
}

export function recordBudgetUse(budget: BreckenOrchestrationBudget, kind: "tool" | "inference") {
  assertBudgetAllows(budget, kind);
  if (kind === "tool") budget.toolCalls += 1;
  else budget.inferenceAttempts += 1;
}

export function clipContext(parts: string[], max = BRECKEN_MAX_CONTEXT_CHARS) {
  const joined = parts.filter(Boolean).join("\n");
  return joined.length <= max ? joined : `${joined.slice(0, max)}\n[context truncated]`;
}
