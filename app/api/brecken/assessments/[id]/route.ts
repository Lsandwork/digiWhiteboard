import { NextResponse } from "next/server";
import { isAdminRequest, unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { getBreckenAssessment } from "@/lib/brecken/service";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!isAdminRequest(request)) return unauthorizedAdminResponse();
  try { const item = await getBreckenAssessment((await context.params).id, getAdminSessionFromRequest(request)!); return item ? NextResponse.json(item) : NextResponse.json({ error: "Assessment not found." }, { status: 404 }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to load assessment." }, { status: 400 }); }
}
