import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

async function main() {
  const workspace = readFileSync("components/brecken/BreckenWorkspace.tsx", "utf8");
  const command = readFileSync("components/brecken/BreckenCommandCenter.tsx", "utf8");
  assert.match(workspace, /Command Center/);
  assert.match(workspace, /BreckenCommandCenter/);
  assert.match(workspace, /AssessmentFeedback/);
  assert.match(workspace, /\/api\/brecken\/assessments\/\$\{encodeURIComponent\(assessmentId\)\}\/feedback/);
  assert.match(command, /\/api\/brecken\/models/);
  assert.match(command, /\/api\/brecken\/knowledge/);
  assert.match(command, /status=proposed/);
  assert.match(command, /\/api\/brecken\/knowledge\/\$\{encodeURIComponent\(id\)\}\/review/);
  assert.doesNotMatch(command, /fake live|mock activity|simulated traffic/i);
  console.log("Brecken Command Center UI wires real models/knowledge/feedback endpoints.");
}

void main();
