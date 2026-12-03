import { NextResponse } from "next/server";
import { getAdminSessionFromRequest } from "@/lib/admin/session";
import { liveBoardAudienceFromSession } from "@/lib/board-audience";
import {
  confirmStaffDisplayPairing,
  loadStaffDisplayEnrollmentState,
  publicStaffDisplayEnrollment,
  revokeStaffDisplayEnrollment,
  saveStaffDisplayEnrollmentState
} from "@/lib/staff/staff-display-enrollment";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function staffEmail(request: Request) {
  const session = getAdminSessionFromRequest(request);
  if (liveBoardAudienceFromSession(session) !== "staff") return null;
  return session?.email ?? null;
}

export async function GET(request: Request) {
  if (!staffEmail(request)) return NextResponse.json({ ok: false }, { status: 401 });
  const state = await loadStaffDisplayEnrollmentState(getServiceSupabase());
  return NextResponse.json(
    { ok: true, devices: state.devices.map(publicStaffDisplayEnrollment) },
    { headers: { "cache-control": "no-store" } }
  );
}

export async function POST(request: Request) {
  const email = staffEmail(request);
  if (!email) return NextResponse.json({ ok: false }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { action?: string; code?: string; id?: string };
  const supabase = getServiceSupabase();
  const state = await loadStaffDisplayEnrollmentState(supabase);

  if (body.action === "pair") {
    const confirmed = confirmStaffDisplayPairing(state, { code: String(body.code ?? ""), actorEmail: email });
    if (!confirmed.ok) {
      return NextResponse.json({ ok: false, error: confirmed.error }, { status: 404 });
    }
    await saveStaffDisplayEnrollmentState(supabase, confirmed.state);
    return NextResponse.json({ ok: true, device: publicStaffDisplayEnrollment(confirmed.enrollment) });
  }

  if (body.action === "revoke") {
    const id = String(body.id ?? "").trim();
    if (!id) return NextResponse.json({ ok: false }, { status: 400 });
    const next = revokeStaffDisplayEnrollment(state, id);
    await saveStaffDisplayEnrollmentState(supabase, next);
    return NextResponse.json({ ok: true, devices: next.devices.map(publicStaffDisplayEnrollment) });
  }

  return NextResponse.json({ ok: false }, { status: 400 });
}
