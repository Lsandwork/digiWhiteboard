import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { isAdminRequest, unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { accessFromLegacyRole, hasPermission } from "@/lib/admin/permissions";
import { loadIntelligenceCommandCenterView } from "@/lib/intelligence/command-center";
import { enqueueAgentRun, processQueuedRuns, processRun } from "@/lib/intelligence/orchestrator";
import { isIntelligenceAgentId } from "@/lib/intelligence/agents";
import { listRecentFindings } from "@/lib/intelligence/persistence";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function requireIntelligenceAccess(request: Request) {
  if (!isAdminRequest(request)) return { error: unauthorizedAdminResponse() };
  const session = getAdminSessionFromRequest(request);
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const access = accessFromLegacyRole(session.adminUserId ?? null, session.email, session.role);
  if (!hasPermission(access, "view_intelligence_command_center")) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { session, access };
}

export async function GET(request: Request) {
  const gate = await requireIntelligenceAccess(request);
  if ("error" in gate) return gate.error;

  const url = new URL(request.url);
  const view = url.searchParams.get("view") || "command_center";

  if (view === "findings") {
    const findings = await listRecentFindings(100);
    return NextResponse.json({ findings, generatedAt: new Date().toISOString() });
  }

  const payload = await loadIntelligenceCommandCenterView();
  return NextResponse.json(payload);
}

export async function POST(request: Request) {
  const gate = await requireIntelligenceAccess(request);
  if ("error" in gate) return gate.error;

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const action = typeof body.action === "string" ? body.action : "";

  if (action === "run_agent") {
    const agentId = typeof body.agentId === "string" ? body.agentId : "";
    if (!isIntelligenceAgentId(agentId)) {
      return NextResponse.json({ error: "Unknown agent." }, { status: 400 });
    }
    const objective =
      typeof body.objective === "string" && body.objective.trim()
        ? body.objective.trim()
        : `Manual investigation requested for ${agentId}.`;
    const enqueued = await enqueueAgentRun({
      agentId,
      objective,
      triggerType: "manual",
      createdByAdminId: gate.session.adminUserId ?? null,
      correlationId: randomUUID(),
      idempotencyKey: `manual:${agentId}:${gate.session.adminUserId ?? "anon"}:${Date.now()}`
    });
    const processed = await processRun(enqueued.run.id);
    const view = await loadIntelligenceCommandCenterView();
    return NextResponse.json({ enqueued, processed, view });
  }

  if (action === "process_queue") {
    if (!hasPermission(gate.access, "manage_intelligence_agents")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const processed = await processQueuedRuns(5);
    const view = await loadIntelligenceCommandCenterView();
    return NextResponse.json({ processed, view });
  }

  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
