import { NextResponse } from "next/server";
import { unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { hasPermission } from "@/lib/admin/permissions";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { getUserAccess } from "@/lib/admin/user-access";
import { BreckenRequestError, breckenUuid } from "@/lib/brecken/assessment-input";
import { reviewKnowledge } from "@/lib/brecken/knowledge";
import { resolveBreckenStaffId } from "@/lib/brecken/staff-identity";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Human gate: approve or reject a proposed knowledge version. Never auto-called by models. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = getAdminSessionFromRequest(request);
  if (!session) return unauthorizedAdminResponse();
  try {
    const id = breckenUuid((await context.params).id, "knowledge ID");
    if (!id) throw new BreckenRequestError("Invalid knowledge ID.");
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || !("decision" in body)) {
      throw new BreckenRequestError("Choose approved or rejected.");
    }
    const decision = body.decision;
    if (decision !== "approved" && decision !== "rejected") {
      throw new BreckenRequestError("Choose approved or rejected.");
    }
    const db = getServiceSupabase();
    const userId = await resolveBreckenStaffId(db, session);
    const access = await getUserAccess(db, userId, session.role, session.email);
    if (!hasPermission(access, "manage_ops_tasks")) {
      throw new BreckenRequestError("Your role cannot review knowledge proposals.", 403);
    }
    const result = await reviewKnowledge(db, {
      knowledgeId: id,
      reviewerUserId: userId,
      decision
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof BreckenRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to review knowledge proposal." }, { status: 503 });
  }
}
