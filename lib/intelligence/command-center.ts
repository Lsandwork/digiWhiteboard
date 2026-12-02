import { getXaiDailyBudgetUsd, pacificBusinessDate } from "@/lib/intelligence/config";
import {
  countPendingApprovals,
  ensureIntelligenceSchemaProbe,
  getLatestBriefingRun,
  getUsageForBusinessDate,
  listActiveRuns,
  listAgentsFromDbOrSeed,
  listRecentFindings
} from "@/lib/intelligence/persistence";
import type { IntelligenceCommandCenterView, IntelligenceSeverity } from "@/lib/intelligence/types";
import { getXaiProviderPublicStatus } from "@/lib/intelligence/xai-provider";
import { executeIntelligenceTool } from "@/lib/intelligence/tools/gateway";

function severityRank(severity: IntelligenceSeverity): number {
  switch (severity) {
    case "critical":
      return 4;
    case "high":
      return 3;
    case "attention":
      return 2;
    default:
      return 1;
  }
}

export async function loadIntelligenceCommandCenterView(): Promise<IntelligenceCommandCenterView> {
  const generatedAt = new Date().toISOString();
  const usage = await getUsageForBusinessDate(pacificBusinessDate());
  const provider = getXaiProviderPublicStatus(usage.estimatedSpendUsd);
  const { agents, schemaReady, schemaDetail } = await listAgentsFromDbOrSeed();
  const schemaProbe = await ensureIntelligenceSchemaProbe();

  const [activeRuns, findings, pendingApprovals] = await Promise.all([
    listActiveRuns(40),
    listRecentFindings(80),
    countPendingApprovals()
  ]);

  const unresolved = findings.filter((finding) =>
    ["open", "acknowledged", "in_progress", "reopened"].includes(finding.status)
  );
  const criticalFindings = unresolved
    .filter((finding) => finding.severity === "critical" || finding.severity === "high")
    .sort(
      (a, b) =>
        severityRank(b.severity) - severityRank(a.severity) || b.lastSeenAt.localeCompare(a.lastSeenAt)
    )
    .slice(0, 20);

  const [opsFreshness, integrationHealth, whiteboardFreshness] = await Promise.all([
    executeIntelligenceTool({ agentId: "atlas", tool: "get_operations_snapshot" }),
    executeIntelligenceTool({ agentId: "sentinel", tool: "get_integration_health" }),
    executeIntelligenceTool({ agentId: "sentinel", tool: "get_whiteboard_freshness" })
  ]);

  const dataFreshness = [
    {
      source: "Operations projection",
      freshnessAt: opsFreshness.freshnessAt,
      status: opsFreshness.unavailable
        ? ("unavailable" as const)
        : opsFreshness.stale
          ? ("stale" as const)
          : opsFreshness.ok
            ? ("fresh" as const)
            : ("unknown" as const),
      detail: opsFreshness.summary
    },
    {
      source: "Whiteboard state",
      freshnessAt: whiteboardFreshness.freshnessAt,
      status: whiteboardFreshness.unavailable
        ? ("unavailable" as const)
        : whiteboardFreshness.ok
          ? ("fresh" as const)
          : ("unknown" as const),
      detail: whiteboardFreshness.summary
    }
  ];

  const integrationRows = Array.isArray(integrationHealth.data.services)
    ? (
        integrationHealth.data.services as Array<{
          name?: string;
          label?: string;
          status?: string;
          detail?: string | null;
          id?: string;
        }>
      ).map((service) => ({
        name: service.label ?? service.name ?? service.id ?? "service",
        status: service.status ?? "unknown",
        detail: service.detail ?? null
      }))
    : [];

  const briefingRun = await getLatestBriefingRun();
  const dailyBriefing = {
    available: Boolean(briefingRun?.resultSummary),
    summary: briefingRun?.resultSummary ?? null,
    generatedAt: briefingRun?.finishedAt ?? null,
    runId: briefingRun?.id ?? null
  };

  let overallHealth: IntelligenceCommandCenterView["overallHealth"] = "healthy";
  if (provider.status === "configuration_required") overallHealth = "configuration_required";
  else if (criticalFindings.some((finding) => finding.severity === "critical")) overallHealth = "critical";
  else if (criticalFindings.length > 0 || dataFreshness.some((row) => row.status === "stale")) {
    overallHealth = "attention";
  } else if (!schemaReady) overallHealth = "degraded";

  return {
    generatedAt,
    provider,
    overallHealth,
    agents: agents.map((agent) =>
      provider.status === "configuration_required" && agent.id === "grok_command"
        ? { ...agent, healthStatus: "configuration_required" }
        : agent
    ),
    activeRuns,
    criticalFindings,
    unresolvedCount: unresolved.length,
    pendingApprovals,
    dataFreshness,
    integrationHealth: integrationRows,
    dailyBriefing,
    recommendedActions: criticalFindings.slice(0, 8).map((finding) => ({
      id: finding.id,
      title: finding.title,
      severity: finding.severity,
      agentId: finding.agentId
    })),
    usage: {
      businessDate: pacificBusinessDate(),
      estimatedSpendUsd: usage.estimatedSpendUsd,
      dailyBudgetUsd: getXaiDailyBudgetUsd(),
      callCount: usage.callCount
    },
    schemaReady: schemaReady && schemaProbe.ready,
    schemaDetail: schemaDetail || schemaProbe.detail
  };
}
