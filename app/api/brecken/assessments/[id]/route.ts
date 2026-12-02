import { NextResponse } from "next/server";
import { unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { BreckenRequestError, breckenUuid } from "@/lib/brecken/assessment-input";
import { getBreckenAssessment } from "@/lib/brecken/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = getAdminSessionFromRequest(request);
  if (!session) return unauthorizedAdminResponse();
  try {
    const id = breckenUuid((await context.params).id, "assessment ID");
    const item = id ? await getBreckenAssessment(id, session) : null;
    return item
      ? NextResponse.json(item, { headers: { "Cache-Control": "private, no-store" } })
      : NextResponse.json({ error: "Assessment not found." }, { status: 404 });
  } catch (error) {
    if (error instanceof BreckenRequestError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load the assessment. Try again." }, { status: 503 });
  }
}
