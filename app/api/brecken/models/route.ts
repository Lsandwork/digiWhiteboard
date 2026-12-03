import { NextResponse } from "next/server";
import { unauthorizedAdminResponse } from "@/lib/admin/api-auth";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { listDiscoverableBreckenModels } from "@/lib/brecken/model-routing";
import { resolveBreckenStaffId } from "@/lib/brecken/staff-identity";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Capability registry from models configured in this codebase. */
export async function GET(request: Request) {
  const session = getAdminSessionFromRequest(request);
  if (!session) return unauthorizedAdminResponse();
  try {
    await resolveBreckenStaffId(getServiceSupabase(), session);
    return NextResponse.json(
      { models: listDiscoverableBreckenModels() },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch {
    return NextResponse.json({ error: "Unable to list models." }, { status: 503 });
  }
}
