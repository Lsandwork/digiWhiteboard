import { NextResponse } from "next/server";
import { clientIpFromRequest } from "@/lib/admin/rate-limit";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { liveBoardAudienceFromSession } from "@/lib/board-audience";
import { createStaffDisplayCredential, STAFF_DISPLAY_COOKIE, staffDisplayCookieOptions } from "@/lib/staff/staff-display-credential";
import {
  allowUnauthenticatedStaffDisplayEnroll,
  hashStaffDisplaySecret,
  mutateStaffDisplayEnrollmentState,
  presentStaffDisplaySecret,
  readStaffDisplayProof,
  type PresentStaffDisplayOutcome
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
  const secretHash = hashStaffDisplaySecret(proof);

  // Unattended TVs may create pending rows; staff sessions mint enrolled credentials.
  // Ordinary staff sessions are not required for unattended pair — and demo never counts as staff.
  if (!actorEmail) {
    if (!allowUnauthenticatedStaffDisplayEnroll({ clientIp: clientIpFromRequest(request), secretHash })) {
      return NextResponse.json({ ok: false, enrolled: false }, { status: 429, headers: { "cache-control": "no-store" } });
    }
  }

  try {
    const supabase = getServiceSupabase();
    let presented: PresentStaffDisplayOutcome | undefined;
    await mutateStaffDisplayEnrollmentState(supabase, (current) => {
      presented = presentStaffDisplaySecret(current, { secretHash, actorEmail }, Date.now());
      return presented.state;
    });

    if (!presented || presented.outcome === "capacity") {
      return NextResponse.json({ ok: false, enrolled: false }, { status: 503, headers: { "cache-control": "no-store" } });
    }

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
