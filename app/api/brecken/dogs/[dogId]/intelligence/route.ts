import { NextResponse } from "next/server";
import { unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { BreckenRequestError } from "@/lib/brecken/assessment-input";
import { buildBreckenDogIntelligenceProfile } from "@/lib/brecken/intelligence-profile";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ dogId: string }> }) {
  const session = getAdminSessionFromRequest(request);
  if (!session) return unauthorizedAdminResponse();
  try {
    const { dogId } = await context.params;
    const profile = await buildBreckenDogIntelligenceProfile(getServiceSupabase(), session, dogId);
    return NextResponse.json({ profile }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof BreckenRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to load canine intelligence profile." }, { status: 503 });
  }
}