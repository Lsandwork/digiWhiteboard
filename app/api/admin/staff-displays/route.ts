import { NextResponse } from "next/server";
import { signalCastDisplaysHardRefresh } from "@/lib/admin/signal-cast-hard-refresh";
import { listDisplayDevices } from "@/lib/display-keeper-server";
import { blockRemoteCastDemoWrite, requireRemoteCastAdmin } from "@/lib/remote-cast/api-guard";
import {
  appendStaffDisplayAudit,
  confirmStaffDisplayPairing,
  loadStaffDisplayEnrollmentState,
  mutateStaffDisplayEnrollmentState,
  publicStaffDisplayAudit,
  publicStaffDisplayEnrollment,
  removeStaffDisplayEnrollment,
  renameStaffDisplayEnrollment,
  revokeStaffDisplayEnrollment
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
  const nowMs = Date.now();

  if (body.action === "pair") {
    let enrollment: ReturnType<typeof publicStaffDisplayEnrollment> | null = null;
    let error: "not_found" | "expired" | null = null;
    try {
      await mutateStaffDisplayEnrollmentState(
        supabase,
        (state) => {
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
            error = confirmed.error;
            return state;
          }
          enrollment = publicStaffDisplayEnrollment(confirmed.enrollment, nowMs);
          return appendStaffDisplayAudit(
            confirmed.state,
            { actor: email, action: "pair", enrollmentId: confirmed.enrollment.id, detail: "Staff confirmed the pairing code." },
            nowMs
          );
        },
        nowMs
      );
    } catch {
      return NextResponse.json({ ok: false }, { status: 503 });
    }
    if (error) return NextResponse.json({ ok: false, error }, { status: 404 });
    return NextResponse.json({ ok: true, device: enrollment });
  }

  if (body.action === "revoke") {
    const id = clean(body.id, 40);
    if (!id) return NextResponse.json({ ok: false }, { status: 400 });
    try {
      const next = await mutateStaffDisplayEnrollmentState(
        supabase,
        (state) =>
          appendStaffDisplayAudit(
            revokeStaffDisplayEnrollment(state, id, nowMs),
            { actor: email, action: "revoke", enrollmentId: id, detail: "Enrollment revoked." },
            nowMs
          ),
        nowMs
      );
      return NextResponse.json({ ok: true, enrollments: next.devices.map((device) => publicStaffDisplayEnrollment(device, nowMs)) });
    } catch {
      return NextResponse.json({ ok: false }, { status: 503 });
    }
  }

  if (body.action === "rename") {
    let enrollment: ReturnType<typeof publicStaffDisplayEnrollment> | null = null;
    let error: "not_found" | null = null;
    try {
      await mutateStaffDisplayEnrollmentState(
        supabase,
        (state) => {
          const renamed = renameStaffDisplayEnrollment(
            state,
            { id: clean(body.id, 40), label: clean(body.label), location: clean(body.location) },
            nowMs
          );
          if (!renamed.ok) {
            error = renamed.error;
            return state;
          }
          enrollment = publicStaffDisplayEnrollment(renamed.enrollment, nowMs);
          return appendStaffDisplayAudit(
            renamed.state,
            { actor: email, action: "rename", enrollmentId: renamed.enrollment.id, detail: "Display name updated." },
            nowMs
          );
        },
        nowMs
      );
    } catch {
      return NextResponse.json({ ok: false }, { status: 503 });
    }
    if (error) return NextResponse.json({ ok: false, error }, { status: 404 });
    return NextResponse.json({ ok: true, device: enrollment });
  }

  if (body.action === "remove") {
    const id = clean(body.id, 40);
    let error: "not_found" | "revoke_first" | null = null;
    try {
      await mutateStaffDisplayEnrollmentState(
        supabase,
        (state) => {
          const removed = removeStaffDisplayEnrollment(state, id);
          if (!removed.ok) {
            error = removed.error;
            return state;
          }
          return appendStaffDisplayAudit(
            removed.state,
            { actor: email, action: "remove", enrollmentId: id, detail: "Display record removed." },
            nowMs
          );
        },
        nowMs
      );
    } catch {
      return NextResponse.json({ ok: false }, { status: 503 });
    }
    if (error) {
      return NextResponse.json({ ok: false, error }, { status: error === "revoke_first" ? 409 : 404 });
    }
    return NextResponse.json({ ok: true });
  }

  if (body.action === "refresh") {
    const signaled = await signalCastDisplaysHardRefresh(supabase);
    try {
      await mutateStaffDisplayEnrollmentState(
        supabase,
        (state) =>
          appendStaffDisplayAudit(
            state,
            { actor: email, action: "refresh", enrollmentId: null, detail: "Hard refresh signaled to displays." },
            nowMs
          ),
        nowMs
      );
    } catch {
      // Refresh signal already sent; audit write failure should not undo it.
    }
    return NextResponse.json({ ok: true, nonce: signaled.nonce });
  }

  return NextResponse.json({ ok: false }, { status: 400 });
}
