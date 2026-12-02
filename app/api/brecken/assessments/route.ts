import { NextResponse } from "next/server";
import { unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { BreckenRequestError } from "@/lib/brecken/assessment-input";
import { listBreckenAssessments } from "@/lib/brecken/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = getAdminSessionFromRequest(request);
  if (!session) return unauthorizedAdminResponse();
  try {
    const query = new URL(request.url).searchParams;
    const offset = Number(query.get("offset") ?? "0");
    const limit = Number(query.get("limit") ?? "50");
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 50 || offset > Number.MAX_SAFE_INTEGER - limit) {
      throw new BreckenRequestError("Invalid assessment history page.");
    }
    return NextResponse.json(await listBreckenAssessments(session, offset, limit), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof BreckenRequestError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Unable to load assessment history. Try again." }, { status: 503 });
  }
}
