import assert from "node:assert/strict";
import { buildBreckenComparisonGroups } from "../lib/brecken/history";
import type { BreckenAssessmentSummary } from "../lib/brecken/types";

function assessment(id: string, dogName: string | null, createdAt: string, dogExternalId: string | null = null): BreckenAssessmentSummary {
  return {
    id,
    dogName,
    dogExternalId,
    concern: "Observed a concern",
    summary: "Observation summary",
    observations: [],
    limitations: [],
    actions: [],
    urgency: "monitor",
    followUp: "Add context.",
    analysisMode: "text",
    status: "analyzed",
    createdAt,
    media: [],
    messages: []
  };
}

const groups = buildBreckenComparisonGroups([
  assessment("newer", "Milo", "2026-11-30T12:00:00.000Z", "dog-1"),
  assessment("earlier", "milo", "2026-11-29T12:00:00.000Z", "dog-1"),
  assessment("same-name", "Milo", "2026-11-27T12:00:00.000Z", "dog-2"),
  assessment("unverified-a", "Rudy", "2026-11-26T12:00:00.000Z"),
  assessment("unverified-b", "Rudy", "2026-11-25T12:00:00.000Z"),
  assessment("unassigned", null, "2026-11-28T12:00:00.000Z"),
  assessment("single", "Rudy", "2026-11-28T12:00:00.000Z")
]);

assert.equal(groups.length, 1, "only dogs with two saved assessments can be compared");
assert.equal(groups[0]?.label, "Milo");
assert.deepEqual(groups[0]?.assessments.map((item) => item.id), ["earlier", "newer"], "comparison stays chronological");

console.log("Brecken history comparison checks passed.");
