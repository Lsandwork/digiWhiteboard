import { NextResponse } from "next/server";
import { unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { BreckenRequestError, breckenUuid } from "@/lib/brecken/assessment-input";
import { recordBreckenFeedback } from "@/lib/brecken/feedback";
import { resolveBreckenStaffId } from "@/lib/brecken/staff-identity";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = getAdminSessionFromRequest(request);
  if (!session) return unauthorizedAdminResponse();
  try {
    const id = breckenUuid((await context.params).id, "assessment ID");
    if (!id) throw new BreckenRequestError("Invalid assessment ID.");
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || !("kind" in body) || typeof body.kind !== "string") {
      throw new BreckenRequestError("Choose a feedback kind.");
    }
    const notes = "notes" in body && typeof body.notes === "string" ? body.notes : undefined;
    const db = getServiceSupabase();
    const userId = await resolveBreckenStaffId(db, session);
    const result = await recordBreckenFeedback(db, {
      assessmentId: id,
      userId,
      kind: body.kind,
      notes
    });
    return NextResponse.json(result, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof BreckenRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to record feedback. Try again." }, { status: 503 });
  }
}
