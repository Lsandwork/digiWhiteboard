import { NextResponse } from "next/server";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { liveBoardAudienceFromSession } from "@/lib/board-audience";
import {
  createStaffDisplayCredential,
  isStaffTvDocument,
  STAFF_DISPLAY_COOKIE,
  staffDisplayCookieOptions
} from "@/lib/staff/staff-display-credential";

export const dynamic = "force-dynamic";

/**
 * Issues the HttpOnly staff-display cookie for a TV browser that already has a
 * staff session. The token is not returned in the body.
 */
export async function POST(request: Request) {
  const url = new URL(request.url);
  const tv = isStaffTvDocument(
    {
      display: url.searchParams.get("display") ?? undefined,
      castMode: url.searchParams.get("castMode") ?? undefined,
      chromecast: url.searchParams.get("chromecast") ?? undefined
    },
    request.headers.get("user-agent")
  );
  if (!tv) return NextResponse.json({ ok: false }, { status: 403 });

  const session = getAdminSessionFromRequest(request);
  if (session?.mustChangePassword || liveBoardAudienceFromSession(session) !== "staff") {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const token = createStaffDisplayCredential();
  if (!token) return NextResponse.json({ ok: false }, { status: 503 });

  const response = NextResponse.json({ ok: true });
  response.cookies.set(STAFF_DISPLAY_COOKIE, token, staffDisplayCookieOptions(request.headers.get("host")));
  return response;
}
