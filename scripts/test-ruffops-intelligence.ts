import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  agentMayUseTool,
  getAgentSeed,
  isIntelligenceAgentId,
  listAgentSeeds
} from "../lib/intelligence/agents";
import {
  buildXaiProviderStatus,
  estimateXaiCostUsd,
  pacificBusinessDate,
  resolveXaiModel
} from "../lib/intelligence/config";
import { fingerprintFinding, __resetIntelligenceMemoryForTests } from "../lib/intelligence/persistence";
import { __resetXaiCircuitForTests } from "../lib/intelligence/xai-provider";
import { INTELLIGENCE_AGENT_IDS } from "../lib/intelligence/types";

const root = process.cwd();

function read(path: string) {
  return readFileSync(resolve(root, path), "utf8");
}

__resetIntelligenceMemoryForTests();
__resetXaiCircuitForTests();

assert.equal(INTELLIGENCE_AGENT_IDS.length, 8);
assert.ok(isIntelligenceAgentId("atlas"));
assert.equal(isIntelligenceAgentId("not_an_agent"), false);

const seeds = listAgentSeeds();
assert.equal(seeds.length, 8);
assert.ok(seeds.every((agent) => agent.approvedTools.length > 0));
assert.equal(agentMayUseTool("atlas", "get_operations_snapshot"), true);
assert.equal(agentMayUseTool("atlas", "get_revenue_summary"), false);
assert.equal(agentMayUseTool("sentinel", "get_system_health"), true);
assert.equal(agentMayUseTool("pixel", "get_operations_snapshot"), false);

const command = getAgentSeed("grok_command");
assert.match(command.systemInstructions, /Never fabricate consensus/i);

assert.equal(resolveXaiModel(), "grok-4.7");
assert.equal(estimateXaiCostUsd(1_000_000, 0), 2);
assert.equal(estimateXaiCostUsd(0, 1_000_000), 6);

const unconfigured = buildXaiProviderStatus();
assert.equal(unconfigured.status, "configuration_required");
assert.match(unconfigured.detail, /does not automatically include API credits/i);

const date = pacificBusinessDate();
assert.match(date, /^\d{4}-\d{2}-\d{2}$/);

const fp1 = fingerprintFinding({ agentId: "atlas", title: "Ops stale", department: "operations" });
const fp2 = fingerprintFinding({ agentId: "atlas", title: "Ops stale", department: "operations" });
const fp3 = fingerprintFinding({ agentId: "atlas", title: "Different", department: "operations" });
assert.equal(fp1, fp2);
assert.notEqual(fp1, fp3);

const migration = read("supabase/migrations/124_ruffops_intelligence.sql");
assert.match(migration, /120_live_transition_dogs_public_read/);
assert.match(migration, /123_whiteboard_sync_signal/);
assert.match(migration, /create table if not exists public\.intelligence_agents/);
assert.match(migration, /create table if not exists public\.intelligence_runs/);
assert.match(migration, /No public intelligence/);
assert.match(migration, /grok_command/);
assert.match(migration, /sentinel/);

const provider = read("lib/intelligence/xai-provider.ts");
assert.match(provider, /XAI_API_BASE_URL/);
assert.match(provider, /\/responses/);
assert.doesNotMatch(provider, /process\.env\.XAI_API_KEY/);
assert.match(provider, /Authorization: `Bearer \$\{apiKey\}`/);
const config = read("lib/intelligence/config.ts");
assert.match(config, /https:\/\/api\.x\.ai\/v1/);

const gateway = read("lib/intelligence/tools/gateway.ts");
assert.match(gateway, /agentMayUseTool/);
assert.match(gateway, /get_operations_snapshot/);
assert.match(gateway, /unauthorized_tool|not authorized/);
assert.match(gateway, /groomer|misclass|report_type/);
assert.match(gateway, /loadIntelligenceOpsCompact/);
assert.match(gateway, /skipSync:\s*true/);
assert.doesNotMatch(gateway, /loadOpsCommandCenterSnapshot/);
assert.doesNotMatch(gateway, /loadBodyCheckRoster/);
assert.doesNotMatch(gateway, /from ["']@\/lib\/ops-command-center\/live-floor["']/);
assert.doesNotMatch(gateway, /from ["']@\/lib\/ops-command-center\/snapshot["']/);

const opsCompact = read("lib/intelligence/tools/ops-compact.ts");
assert.match(opsCompact, /loadAdminBoardLanes/);
assert.match(opsCompact, /loadCachedMyShiftFacilityFeed/);
assert.doesNotMatch(opsCompact, /from ["']@\/lib\/ops-command-center\/live-floor["']/);
assert.doesNotMatch(opsCompact, /from ["']@\/lib\/ops-command-center\/snapshot["']/);
assert.doesNotMatch(opsCompact, /loadOpsCommandCenterSnapshot/);

const registry = read("lib/intelligence/tools/registry.ts");
assert.match(registry, /INTELLIGENCE_TOOL_ALLOWLIST/);

const dashboard = read("components/admin/AdminDashboard.tsx");
assert.match(dashboard, /intelligence_command_center/);
assert.match(dashboard, /IntelligenceCommandCenter/);
const agentMarks = read("components/admin/intelligence/AgentStationMark.tsx");
assert.match(agentMarks, /grok_command/);
assert.match(agentMarks, /sentinel/);
assert.match(agentMarks, /viewBox:\s*"0 0 96 128"/);

const permissions = read("lib/admin/permissions.ts");
assert.match(permissions, /view_intelligence_command_center/);
assert.match(permissions, /ask_intelligence_grok/);

const nav = read("lib/admin/nav-groups.ts");
assert.match(nav, /Intelligence Command Center|intelligence_command_center/);

const cron = read("app/api/cron/intelligence-dispatch/route.ts");
assert.match(cron, /dispatchScheduledIntelligence/);
assert.match(cron, /America\/Los_Angeles/);

const vercel = read("vercel.json");
assert.match(vercel, /\/api\/cron\/intelligence-dispatch/);

const envExample = read(".env.example");
assert.match(envExample, /XAI_API_KEY=/);
assert.match(envExample, /XAI_MODEL=grok-4\.7/);

console.log("ruffops intelligence foundation tests passed");
