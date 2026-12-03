import { NextResponse } from "next/server";
import { signalCastDisplaysHardRefresh } from "@/lib/admin/signal-cast-hard-refresh";
import { listDisplayDevices } from "@/lib/display-keeper-server";
import { blockRemoteCastDemoWrite, requireRemoteCastAdmin } from "@/lib/remote-cast/api-guard";
import {
  appendStaffDisplayAudit,
  confirmStaffDisplayPairing,
  loadStaffDisplayEnrollmentState,
  publicStaffDisplayAudit,
  publicStaffDisplayEnrollment,
  removeStaffDisplayEnrollment,
  renameStaffDisplayEnrollment,
  revokeStaffDisplayEnrollment,
  saveStaffDisplayEnrollmentState
} from "@/lib/staff/staff-display-enrollment";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const ONLINE_MS = 20_000;

function clean(value: unknown, max = 80) {
  return String(value ?? "").trim().slice(0, max);
}

function publicMonitor(device: Awaited<ReturnType<typeof listDisplayDevices>>[number], nowMs: number) {
  const seen = Date.parse(device.last_seen_at);
  const online = Number.isFinite(seen) && nowMs - seen <= ONLINE_MS;
  return {
    name: device.name,
    displayType: device.display_type,
    route: device.current_route,
    presence: online ? "online" : "offline",
    lastSeenAt: device.last_seen_at,
    lastHeartbeatAt: device.last_heartbeat_at,
    wakeLock: device.wake_lock_status,
    appVersion: device.app_version
  };
}

export async function GET(request: Request) {
  const admin = requireRemoteCastAdmin(request);
  if (!admin.ok) return admin.response;
  const nowMs = Date.now();
  const supabase = getServiceSupabase();
  const state = await loadStaffDisplayEnrollmentState(supabase);
  const monitors = await listDisplayDevices(supabase).catch(() => []);
  return NextResponse.json(
    {
      ok: true,
      enrollments: state.devices.map((device) => publicStaffDisplayEnrollment(device, nowMs)),
      monitors: monitors.map((device) => publicMonitor(device, nowMs)),
      audit: state.audit.map(publicStaffDisplayAudit)
    },
    { headers: { "cache-control": "no-store" } }
  );
}

export async function POST(request: Request) {
  const admin = requireRemoteCastAdmin(request);
  if (!admin.ok) return admin.response;
  const demo = blockRemoteCastDemoWrite(request);
  if (demo) return demo;
  const email = admin.actorEmail ?? "admin";
  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    code?: string;
    id?: string;
    label?: string;
    location?: string;
    displayType?: string;
  };
  const supabase = getServiceSupabase();
  const state = await loadStaffDisplayEnrollmentState(supabase);
  const nowMs = Date.now();

  if (body.action === "pair") {
    const confirmed = confirmStaffDisplayPairing(
      state,
      {
        code: clean(body.code, 16),
        actorEmail: email,
        label: clean(body.label),
        location: clean(body.location),
        displayType: clean(body.displayType, 40)
      },
      nowMs
    );
    if (!confirmed.ok) {
      return NextResponse.json({ ok: false, error: confirmed.error }, { status: 404 });
    }
    const next = appendStaffDisplayAudit(
      confirmed.state,
      { actor: email, action: "pair", enrollmentId: confirmed.enrollment.id, detail: "Staff confirmed the pairing code." },
      nowMs
    );
    await saveStaffDisplayEnrollmentState(supabase, next);
    return NextResponse.json({ ok: true, device: publicStaffDisplayEnrollment(confirmed.enrollment, nowMs) });
  }

  if (body.action === "revoke") {
    const id = clean(body.id, 40);
    if (!id) return NextResponse.json({ ok: false }, { status: 400 });
    const revoked = revokeStaffDisplayEnrollment(state, id, nowMs);
    const next = appendStaffDisplayAudit(
      revoked,
      { actor: email, action: "revoke", enrollmentId: id, detail: "Enrollment revoked." },
      nowMs
    );
    await saveStaffDisplayEnrollmentState(supabase, next);
    return NextResponse.json({ ok: true, enrollments: next.devices.map((device) => publicStaffDisplayEnrollment(device, nowMs)) });
  }

  if (body.action === "rename") {
    const renamed = renameStaffDisplayEnrollment(
      state,
      { id: clean(body.id, 40), label: clean(body.label), location: clean(body.location) },
      nowMs
    );
    if (!renamed.ok) return NextResponse.json({ ok: false, error: renamed.error }, { status: 404 });
    const next = appendStaffDisplayAudit(
      renamed.state,
      { actor: email, action: "rename", enrollmentId: renamed.enrollment.id, detail: "Display name updated." },
      nowMs
    );
    await saveStaffDisplayEnrollmentState(supabase, next);
    return NextResponse.json({ ok: true, device: publicStaffDisplayEnrollment(renamed.enrollment, nowMs) });
  }

  if (body.action === "remove") {
    const id = clean(body.id, 40);
    const removed = removeStaffDisplayEnrollment(state, id);
    if (!removed.ok) {
      return NextResponse.json({ ok: false, error: removed.error }, { status: removed.error === "revoke_first" ? 409 : 404 });
    }
    const next = appendStaffDisplayAudit(
      removed.state,
      { actor: email, action: "remove", enrollmentId: id, detail: "Display record removed." },
      nowMs
    );
    await saveStaffDisplayEnrollmentState(supabase, next);
    return NextResponse.json({ ok: true });
  }

  if (body.action === "refresh") {
    const signaled = await signalCastDisplaysHardRefresh(supabase);
    const next = appendStaffDisplayAudit(
      state,
      { actor: email, action: "refresh", enrollmentId: null, detail: "Hard refresh signaled to displays." },
      nowMs
    );
    await saveStaffDisplayEnrollmentState(supabase, next);
    return NextResponse.json({ ok: true, nonce: signaled.nonce });
  }

  return NextResponse.json({ ok: false }, { status: 400 });
}
