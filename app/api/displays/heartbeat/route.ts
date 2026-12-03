import { NextResponse } from "next/server";
import { parseDisplayType, type HeartbeatRequest } from "@/lib/display-keeper";
import { buildHeartbeatResponse, readDisplayDeviceInstall } from "@/lib/display-keeper-server";
import {
  createStaffDisplayCredential,
  shouldIssueInstalledStaffDisplayCookie,
  STAFF_DISPLAY_COOKIE,
  staffDisplayCookieOptions
} from "@/lib/staff/staff-display-credential";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Partial<HeartbeatRequest>;
    const deviceId = body.deviceId?.trim();
    const displayType = parseDisplayType(body.displayType);
    const route = body.route?.trim();

    if (!deviceId || !displayType || !route) {
      return NextResponse.json({ ok: false, error: "Invalid heartbeat payload." }, { status: 400 });
    }

    const supabase = getServiceSupabase();
    const installed = displayType === "staff_whiteboard" ? await readDisplayDeviceInstall(supabase, deviceId) : null;
    const responseBody = await buildHeartbeatResponse(supabase, {
      deviceId,
      displayType,
      route,
      status: body.status,
      wakeLockStatus: body.wakeLockStatus,
      lastDataAt: body.lastDataAt,
      name: body.name
    });

    const response = NextResponse.json(responseBody, {
      headers: { "cache-control": "no-store, max-age=0" }
    });
    if (shouldIssueInstalledStaffDisplayCookie({ displayType, route, installed })) {
      const token = createStaffDisplayCredential();
      if (token) {
        response.cookies.set(STAFF_DISPLAY_COOKIE, token, staffDisplayCookieOptions(request.headers.get("host")));
      }
    }
    return response;
  } catch {
    return NextResponse.json({ ok: false, error: "Heartbeat failed." }, { status: 500 });
  }
}
