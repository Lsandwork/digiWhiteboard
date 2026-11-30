import { NextResponse } from "next/server";
import { isAdminRequest, unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { listBreckenAssessments } from "@/lib/brecken/service";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  if (!isAdminRequest(request)) return unauthorizedAdminResponse();
  try { return NextResponse.json({ assessments: await listBreckenAssessments(getAdminSessionFromRequest(request)!) }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to load assessment history." }, { status: 400 }); }
}
