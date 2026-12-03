import { NextResponse } from "next/server";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { liveBoardAudienceFromSession } from "@/lib/board-audience";
import { createStaffDisplayCredential, STAFF_DISPLAY_COOKIE, staffDisplayCookieOptions } from "@/lib/staff/staff-display-credential";
import {
  hashStaffDisplaySecret,
  loadStaffDisplayEnrollmentState,
  presentStaffDisplaySecret,
  readStaffDisplayProof,
  saveStaffDisplayEnrollmentState
} from "@/lib/staff/staff-display-enrollment";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const proof = readStaffDisplayProof(request);
  if (!proof) {
    return NextResponse.json({ ok: false, enrolled: false }, { status: 400, headers: { "cache-control": "no-store" } });
  }

  const session = getAdminSessionFromRequest(request);
  const actorEmail = liveBoardAudienceFromSession(session) === "staff" ? session?.email ?? null : null;

  try {
    const supabase = getServiceSupabase();
    const current = await loadStaffDisplayEnrollmentState(supabase);
    const presented = presentStaffDisplaySecret(
      current,
      { secretHash: hashStaffDisplaySecret(proof), actorEmail },
      Date.now()
    );
    if (presented.state !== current) await saveStaffDisplayEnrollmentState(supabase, presented.state);

    const response = NextResponse.json(
      {
        ok: true,
        enrolled: presented.outcome === "enrolled",
        pairingCode: presented.pairingCode
      },
      { headers: { "cache-control": "no-store" } }
    );
    if (presented.outcome === "enrolled") {
      const token = createStaffDisplayCredential(presented.enrollment.id);
      if (!token) {
        return NextResponse.json({ ok: false, enrolled: false }, { status: 503, headers: { "cache-control": "no-store" } });
      }
      response.cookies.set(STAFF_DISPLAY_COOKIE, token, staffDisplayCookieOptions(request.headers.get("host")));
    }
    return response;
  } catch {
    return NextResponse.json({ ok: false, enrolled: false }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
