import { NextResponse } from "next/server";
import { unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { hasPermission } from "@/lib/admin/permissions";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { getUserAccess } from "@/lib/admin/user-access";
import { BreckenRequestError } from "@/lib/brecken/assessment-input";
import { listApprovedKnowledge, listProposedKnowledge, proposeKnowledge } from "@/lib/brecken/knowledge";
import { resolveBreckenStaffId } from "@/lib/brecken/staff-identity";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Default: approved knowledge only (safe for prompts/UI display).
 * `?status=proposed` lists review queue for staff with manage_ops_tasks.
 */
export async function GET(request: Request) {
  const session = getAdminSessionFromRequest(request);
  if (!session) return unauthorizedAdminResponse();
  try {
    const db = getServiceSupabase();
    const userId = await resolveBreckenStaffId(db, session);
    const status = new URL(request.url).searchParams.get("status");
    if (status === "proposed") {
      const access = await getUserAccess(db, userId, session.role, session.email);
      if (!hasPermission(access, "manage_ops_tasks")) {
        throw new BreckenRequestError("Your role cannot view knowledge proposals.", 403);
      }
      const rows = await listProposedKnowledge(db, 50);
      return NextResponse.json({ knowledge: rows }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const rows = await listApprovedKnowledge(db, 50);
    return NextResponse.json({ knowledge: rows }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof BreckenRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to load knowledge." }, { status: 503 });
  }
}

/** Staff may propose knowledge; status stays proposed until human approval. */
export async function POST(request: Request) {
  const session = getAdminSessionFromRequest(request);
  if (!session) return unauthorizedAdminResponse();
  try {
    const db = getServiceSupabase();
    const userId = await resolveBreckenStaffId(db, session);
    const access = await getUserAccess(db, userId, session.role, session.email);
    if (!hasPermission(access, "manage_ops_tasks")) {
      throw new BreckenRequestError("Your role cannot propose knowledge updates.", 403);
    }
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== "object") throw new BreckenRequestError("Provide knowledge proposal fields.");
    const slug = "slug" in body && typeof body.slug === "string" ? body.slug : "";
    const title = "title" in body && typeof body.title === "string" ? body.title : "";
    const content = "body" in body && typeof body.body === "string" ? body.body : "";
    const result = await proposeKnowledge(db, {
      slug,
      title,
      body: content,
      proposedBy: "staff",
      evidence: "evidence" in body && Array.isArray(body.evidence) ? body.evidence : []
    });
    return NextResponse.json(result, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof BreckenRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to store knowledge proposal." }, { status: 503 });
  }
}
