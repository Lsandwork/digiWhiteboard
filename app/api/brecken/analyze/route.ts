import { NextResponse } from "next/server";
import { isAdminRequest, unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { createBreckenAssessment } from "@/lib/brecken/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(request: Request) {
  if (!isAdminRequest(request) || !getAdminSessionFromRequest(request)) return unauthorizedAdminResponse();
  const form = await request.formData(); const concern = String(form.get("concern") ?? "").trim(); const media = form.get("media");
  try {
    const assessment = await createBreckenAssessment({ session: getAdminSessionFromRequest(request)!, concern, file: media instanceof File ? media : null, dogExternalId: String(form.get("dogExternalId") ?? ""), dogName: String(form.get("dogName") ?? "") });
    return NextResponse.json(assessment, { status: 201 });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Brecken could not complete the assessment." }, { status: 400 }); }
}
