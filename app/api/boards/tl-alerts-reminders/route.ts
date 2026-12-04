import { NextResponse } from "next/server";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { getServiceSupabase } from "@/lib/supabase/server";
import { canReviewTlCare, canViewTlCare } from "@/lib/tl-digi-board/access";
import { buildUnavailableTlBoardSnapshot } from "@/lib/tl-digi-board/board-state";
import { TL_BOARD_PUBLIC_LOAD_TIMEOUT_MS } from "@/lib/tl-digi-board/constants";
import { getTlDigiBoardSnapshot, loadTlDigiBoardPublicPayload } from "@/lib/tl-digi-board/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const responseHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const session = getAdminSessionFromRequest(request);
  if (!canViewTlCare(session)) {
    return NextResponse.json({ error: "Team Lead care access required." }, {
      status: session ? 403 : 401, headers: responseHeaders
    });
  }

  try {
    const supabase = getServiceSupabase({ timeoutMs: TL_BOARD_PUBLIC_LOAD_TIMEOUT_MS });
    const { payload } = await loadTlDigiBoardPublicPayload(supabase);
    return NextResponse.json({ ...payload, canSync: canReviewTlCare(session) }, { headers: responseHeaders });
  } catch {
    return NextResponse.json(
      buildUnavailableTlBoardSnapshot(new Date(), "Unable to verify care status. Check Gingr directly."),
      { status: 503, headers: responseHeaders }
    );
  }
}

export async function POST(request: Request) {
  const session = getAdminSessionFromRequest(request);
  const origin = request.headers.get("origin");
  if (!canReviewTlCare(session) || request.headers.get("sec-fetch-site") === "cross-site" ||
      (origin && origin !== new URL(request.url).origin)) {
    return NextResponse.json({ error: "Management access required." }, {
      status: session ? 403 : 401, headers: responseHeaders
    });
  }

  try {
    const snapshot = await getTlDigiBoardSnapshot(getServiceSupabase({ timeoutMs: 8_000 }));
    return NextResponse.json({ ok: true, meta: snapshot.meta }, { headers: responseHeaders });
  } catch {
    return NextResponse.json({ error: "Unable to verify care status. Check Gingr directly." }, {
      status: 503, headers: responseHeaders
    });
  }
}
