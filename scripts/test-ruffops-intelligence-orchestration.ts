/**
 * Contract checks for the single intelligence orchestration and persistence path.
 * Does not execute tools, call xAI, or touch production data.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function read(path: string) {
  return readFileSync(path, "utf8");
}

const ask = read("app/api/admin/intelligence/ask/route.ts");
assert.match(ask, /processRun/);
assert.match(ask, /recordConversationExchange/);
assert.doesNotMatch(ask, /createXaiResponse/);
assert.doesNotMatch(ask, /executeIntelligenceTool/);
assert.doesNotMatch(ask, /intelligence_conversations/);
assert.doesNotMatch(ask, /intelligence_conversation_messages/);

const orchestrator = read("lib/intelligence/orchestrator.ts");
assert.match(orchestrator, /export async function processRun/);
assert.match(orchestrator, /executeIntelligenceTool/);
assert.equal((orchestrator.match(/await createXaiResponse\(/g) ?? []).length, 1);

const persistence = read("lib/intelligence/persistence.ts");
assert.match(persistence, /export async function recordConversationExchange/);
assert.match(persistence, /intelligence_conversations/);
assert.match(persistence, /intelligence_conversation_messages/);

const gateway = read("lib/intelligence/tools/gateway.ts");
assert.match(gateway, /export async function executeIntelligenceTool/);
assert.match(gateway, /loadIntelligenceOpsCompact/);
assert.doesNotMatch(gateway, /loadOpsCommandCenterSnapshot/);
assert.doesNotMatch(gateway, /loadBodyCheckRoster/);

const callers = [
  "lib/intelligence/orchestrator.ts",
  "lib/intelligence/command-center.ts",
  "app/api/admin/intelligence/ask/route.ts",
  "app/api/admin/intelligence/route.ts",
  "app/api/cron/intelligence-dispatch/route.ts"
];
for (const path of callers) {
  const source = read(path);
  assert.doesNotMatch(source, /from ["']@\/lib\/ops-command-center\/snapshot["']/);
  assert.doesNotMatch(source, /from ["']@\/lib\/ops-command-center\/live-floor["']/);
  assert.doesNotMatch(source, /loadBodyCheckRoster/);
}

console.log("ruffops intelligence orchestration contract tests passed");
