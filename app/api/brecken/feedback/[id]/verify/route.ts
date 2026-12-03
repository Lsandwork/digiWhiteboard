import { NextResponse } from "next/server";
import { unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { hasPermission } from "@/lib/admin/permissions";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { getUserAccess } from "@/lib/admin/user-access";
import { BreckenRequestError, breckenUuid } from "@/lib/brecken/assessment-input";
import { verifyBreckenFeedback } from "@/lib/brecken/feedback";
import { resolveBreckenStaffId } from "@/lib/brecken/staff-identity";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Second-staff verification gate. Author cannot verify their own feedback. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = getAdminSessionFromRequest(request);
  if (!session) return unauthorizedAdminResponse();
  try {
    const id = breckenUuid((await context.params).id, "feedback ID");
    if (!id) throw new BreckenRequestError("Invalid feedback ID.");
    const db = getServiceSupabase();
    const userId = await resolveBreckenStaffId(db, session);
    const access = await getUserAccess(db, userId, session.role, session.email);
    if (!hasPermission(access, "manage_ops_tasks")) {
      throw new BreckenRequestError("Your role cannot verify feedback.", 403);
    }
    const result = await verifyBreckenFeedback(db, {
      feedbackId: id,
      verifierUserId: userId
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof BreckenRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to verify feedback." }, { status: 503 });
  }
}
