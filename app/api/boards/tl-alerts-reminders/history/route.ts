import { NextResponse } from "next/server";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { getServiceSupabase } from "@/lib/supabase/server";
import { canReviewTlCare } from "@/lib/tl-digi-board/access";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const session = getAdminSessionFromRequest(request);
  if (!canReviewTlCare(session)) {
    return NextResponse.json({ error: "Management access required." }, { status: session ? 403 : 401, headers });
  }

  const params = new URL(request.url).searchParams;
  const offset = Number(params.get("offset") ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2_147_483_647) {
    return NextResponse.json({ error: "Invalid page offset." }, { status: 400, headers });
  }

  try {
    const supabase = getServiceSupabase({ timeoutMs: 8_000 });
    const { data, error } = await supabase.rpc("tl_care_history_page", {
      p_exceptions: params.get("exceptions") === "1",
      p_offset: offset,
      p_kind: params.get("kind") === "feeding" ? "feeding" : "medication"
    });
    if (error) throw error;
    return NextResponse.json({ rows: data.map((row: { record: unknown }) => row.record) }, { headers });
  } catch {
    return NextResponse.json({ error: "Care history is unavailable." }, { status: 503, headers });
  }
}
