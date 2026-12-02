import { NextResponse } from "next/server";
import { unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { BreckenRequestError, breckenUuid } from "@/lib/brecken/assessment-input";
import { recordBreckenReview } from "@/lib/brecken/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = getAdminSessionFromRequest(request);
  if (!session) return unauthorizedAdminResponse();
  try {
    const id = breckenUuid((await context.params).id, "assessment ID");
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || !("notes" in body) || typeof body.notes !== "string") {
      throw new BreckenRequestError("Enter your review notes.");
    }
    const result = id ? await recordBreckenReview(id, body.notes, session) : null;
    return result
      ? NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } })
      : NextResponse.json({ error: "Assessment not found." }, { status: 404 });
  } catch (error) {
    if (error instanceof BreckenRequestError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to save the assessment review. Try again." }, { status: 503 });
  }
}
