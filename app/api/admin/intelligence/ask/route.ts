import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { isAdminRequest, unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { accessFromLegacyRole, hasPermission } from "@/lib/admin/permissions";
import { buildXaiProviderStatus, pacificBusinessDate } from "@/lib/intelligence/config";
import { enqueueAgentRun, processRun } from "@/lib/intelligence/orchestrator";
import { getUsageForBusinessDate, recordConversationExchange } from "@/lib/intelligence/persistence";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  if (!isAdminRequest(request)) return unauthorizedAdminResponse();
  const session = getAdminSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const access = accessFromLegacyRole(session.adminUserId ?? null, session.email, session.role);
  if (
    !hasPermission(access, "ask_intelligence_grok") &&
    !hasPermission(access, "view_intelligence_command_center")
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question || question.length > 4000) {
    return NextResponse.json(
      { error: "A question between 1 and 4000 characters is required." },
      { status: 400 }
    );
  }

  const usage = await getUsageForBusinessDate(pacificBusinessDate());
  const provider = buildXaiProviderStatus({ estimatedSpendUsd: usage.estimatedSpendUsd });
  if (provider.status === "configuration_required" || provider.status === "disabled") {
    return NextResponse.json({
      status: provider.status,
      answer: null,
      detail: provider.detail,
      evidence: [],
      uncertaintyNotes:
        "Grok is not available until XAI_API_KEY is configured and XAI_ENABLED remains on. A consumer Grok subscription does not include API credits automatically."
    });
  }
  if (provider.status === "budget_exhausted") {
    return NextResponse.json({
      status: "budget_exhausted",
      answer: null,
      detail: provider.detail,
      evidence: [],
      uncertaintyNotes: "Daily AI budget exhausted. Ordinary RuffOps operations are unaffected."
    });
  }

  const correlationId = randomUUID();
  const run = await enqueueAgentRun({
    agentId: "grok_command",
    objective: question,
    triggerType: "conversation",
    correlationId,
    createdByAdminId: session.adminUserId ?? null,
    inputPayload: { question }
  });
  const processed = await processRun(run.run.id);
  const evidence = processed.toolResults.flatMap((tool) => tool.evidence);
  const toolSummaries = processed.toolResults.map((tool) => ({
    tool: tool.tool,
    summary: tool.summary,
    freshnessAt: tool.freshnessAt,
    unavailable: tool.unavailable,
    stale: tool.stale
  }));
  const sourceUncertainty = processed.toolResults.some((tool) => tool.unavailable || tool.stale)
    ? "One or more authorized sources were unavailable or stale — treat conclusions cautiously."
    : null;

  if (!processed.ok) {
    return NextResponse.json({
      status: processed.reason === "not_claimable" ? "in_progress" : "error",
      answer: null,
      detail:
        processed.reason === "not_claimable"
          ? "The orchestrator already claimed this run. No second model call was made."
          : processed.error,
      runId: run.run.id,
      evidence,
      toolSummaries,
      uncertaintyNotes: sourceUncertainty ?? "The run did not complete. No answer was invented."
    });
  }

  if (!processed.synthesis) {
    return NextResponse.json({
      status: processed.providerCode ?? processed.status,
      answer: null,
      detail: processed.resultSummary,
      runId: run.run.id,
      evidence,
      toolSummaries,
      uncertaintyNotes:
        sourceUncertainty ?? "Grok did not return a synthesis. Tool evidence is listed; no answer was invented."
    });
  }

  const recorded = await recordConversationExchange({
    createdByAdminId: session.adminUserId ?? null,
    title: question,
    correlationId,
    question,
    answer: processed.synthesis,
    agentId: "grok_command",
    runId: run.run.id,
    evidence,
    uncertaintyNotes: sourceUncertainty
  });

  return NextResponse.json({
    status: "ok",
    answer: processed.synthesis,
    model: processed.usage?.model ?? null,
    runId: run.run.id,
    conversationId: recorded.conversationId,
    evidence,
    toolSummaries,
    usage: processed.usage,
    uncertaintyNotes: sourceUncertainty,
    schemaReady: recorded.schemaReady
  });
}
