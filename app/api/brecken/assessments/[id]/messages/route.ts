import { NextResponse } from "next/server";
import { isAdminRequest, unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { addBreckenMessage } from "@/lib/brecken/service";
export const dynamic = "force-dynamic";
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!isAdminRequest(request)) return unauthorizedAdminResponse();
  try { const body = await request.json() as { content?: unknown }; const result = await addBreckenMessage((await context.params).id, String(body.content ?? ""), getAdminSessionFromRequest(request)!); return result ? NextResponse.json(result) : NextResponse.json({ error: "Assessment not found." }, { status: 404 }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to save follow-up." }, { status: 400 }); }
}
