"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

type Enrollment = {
  id: string;
  label: string;
  location: string | null;
  displayType: string | null;
  status: "pending" | "enrolled" | "revoked";
  viewStatus: "pending" | "connected" | "expired" | "revoked";
  pairingExpiresAt: string | null;
  lastCredentialAt: string | null;
  authExpiresAt: string | null;
  enrolledAt: string | null;
  hasSecret: boolean;
};

type Monitor = {
  name: string | null;
  displayType: string;
  route: string | null;
  presence: "online" | "offline";
  lastSeenAt: string;
  lastHeartbeatAt: string | null;
  wakeLock: string | null;
  appVersion: string | null;
};

type AuditEvent = {
  at: string;
  actor: string;
  action: string;
  enrollmentId: string | null;
  detail: string;
};

function when(iso: string | null) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", { timeZone: "America/Los_Angeles", hour12: true });
}

function Status({ value }: { value: string }) {
  const tone =
    value === "connected" || value === "online"
      ? "bg-emerald-500/15 text-emerald-200"
      : value === "pending"
        ? "bg-sky-500/15 text-sky-200"
        : value === "expired"
          ? "bg-amber-500/15 text-amber-100"
          : "bg-slate-500/20 text-slate-300";
  return <span className={`rounded-full px-2.5 py-1 text-xs font-black uppercase ${tone}`}>{value}</span>;
}

export function StaffDisplayEnrollmentPanel() {
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [location, setLocation] = useState("");
  const [displayType, setDisplayType] = useState("staff_whiteboard");
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch("/api/admin/staff-displays", { cache: "no-store" });
    if (!response.ok) {
      setMessage(response.status === 403 ? "Admin access is required." : "Displays could not be loaded.");
      return;
    }
    const body = (await response.json()) as { enrollments?: Enrollment[]; monitors?: Monitor[]; audit?: AuditEvent[] };
    setEnrollments(body.enrollments ?? []);
    setMonitors(body.monitors ?? []);
    setAudit(body.audit ?? []);
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function post(body: Record<string, string>) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/staff-displays", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        setMessage(payload?.error === "expired" ? "That code expired. The TV will show a new one." : payload?.error === "revoke_first" ? "Revoke the display before removing it." : "That action did not complete.");
        return;
      }
      if (body.action === "pair") {
        setCode("");
        setLabel("");
        setLocation("");
        setMessage("Display paired. The TV receives its credential on the next check.");
      }
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <header className="admin-card p-5">
        <h2 className="admin-page-title">Staff-TV Enrollment</h2>
        <p className="admin-page-subtitle">
          Pair the staff whiteboard TV so it can show Fighter and Rotation alerts. This is not the Remote Whiteboard Cast receiver.
        </p>
        <p className="mt-3 text-sm text-admin-muted">
          Enter the short code shown on the staff whiteboard (Admin → System → Remote Cast). Cast Keeper device ids and the
          separate <span className="font-mono">/cast/receiver</span> pairing codes do not enroll a staff TV. Credentials last
          12 hours and can be revoked here.
        </p>
      </header>

      <section className="admin-card p-5">
        <h3 className="text-lg font-black admin-text-emphasis">Pair staff TV</h3>
        <form
          className="mt-4 grid gap-3 md:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void post({ action: "pair", code, label, location, displayType });
          }}
        >
          <label className="block text-sm">
            <span className="admin-label">Pairing code</span>
            <input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} autoComplete="off" spellCheck={false} aria-label="Staff TV pairing code" className="admin-input font-mono tracking-widest" />
          </label>
          <label className="block text-sm">
            <span className="admin-label">Name</span>
            <input value={label} onChange={(event) => setLabel(event.target.value)} className="admin-input" aria-label="Display name" />
          </label>
          <label className="block text-sm">
            <span className="admin-label">Location</span>
            <input value={location} onChange={(event) => setLocation(event.target.value)} className="admin-input" aria-label="Display location" />
          </label>
          <label className="block text-sm">
            <span className="admin-label">Type</span>
            <select value={displayType} onChange={(event) => setDisplayType(event.target.value)} className="admin-input" aria-label="Display type">
              <option value="staff_whiteboard">Staff whiteboard</option>
              <option value="lobby_whiteboard">Lobby whiteboard</option>
              <option value="tl_alerts_reminders">Team lead board</option>
            </select>
          </label>
          <button type="submit" className="admin-btn-primary h-11 px-5" disabled={busy}>Pair display</button>
        </form>
        {message ? <p className="mt-3 text-sm">{message}</p> : null}
      </section>

      <section className="admin-card p-5">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg font-black admin-text-emphasis">Enrolled displays</h3>
          <button type="button" className="admin-btn-secondary inline-flex items-center gap-2" disabled={busy} onClick={() => void post({ action: "refresh" })}>
            <RefreshCw className="h-4 w-4" aria-hidden /> Refresh displays
          </button>
        </div>
        <ul className="mt-4 space-y-3">
          {enrollments.length === 0 ? <li className="text-sm text-admin-muted">No displays have presented a pairing code.</li> : null}
          {enrollments.map((device) => (
            <li key={device.id} className="rounded-xl border border-slate-700/80 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-black">{device.label}</p>
                  <p className="text-sm text-admin-muted">{device.location || "Location not set"} · {device.displayType || "Type not set"}</p>
                </div>
                <Status value={device.viewStatus} />
              </div>
              <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                <div><dt className="text-admin-muted">Auth expiry</dt><dd>{when(device.authExpiresAt)}</dd></div>
                <div><dt className="text-admin-muted">Code expiry</dt><dd>{when(device.pairingExpiresAt)}</dd></div>
                <div><dt className="text-admin-muted">Last credential</dt><dd>{when(device.lastCredentialAt)}</dd></div>
                <div><dt className="text-admin-muted">Secret on file</dt><dd>{device.hasSecret ? "Yes" : "No"}</dd></div>
              </dl>
              <div className="mt-3 flex flex-wrap gap-2">
                {device.status === "enrolled" ? (
                  <button type="button" className="admin-btn-secondary" disabled={busy} onClick={() => void post({ action: "revoke", id: device.id })}>Revoke</button>
                ) : (
                  <button type="button" className="admin-btn-secondary" disabled={busy} onClick={() => void post({ action: "remove", id: device.id })}>Remove</button>
                )}
                <button
                  type="button"
                  className="admin-btn-ghost"
                  disabled={busy}
                  onClick={() => {
                    const next = window.prompt("Display name", device.label);
                    if (next) void post({ action: "rename", id: device.id, label: next, location: device.location ?? "" });
                  }}
                >
                  Rename
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="admin-card p-5">
        <h3 className="text-lg font-black admin-text-emphasis">Heartbeat</h3>
        <ul className="mt-4 space-y-3">
          {monitors.length === 0 ? <li className="text-sm text-admin-muted">No display heartbeats yet.</li> : null}
          {monitors.map((monitor) => (
            <li key={`${monitor.displayType}-${monitor.route}-${monitor.lastSeenAt}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-700/80 p-4">
              <div>
                <p className="font-bold">{monitor.name || monitor.displayType}</p>
                <p className="text-sm text-admin-muted">{monitor.route || "No route"} · wake lock {monitor.wakeLock || "unknown"} · sync {monitor.appVersion || "unknown"}</p>
                <p className="text-sm text-admin-muted">Last heartbeat {when(monitor.lastHeartbeatAt || monitor.lastSeenAt)}</p>
              </div>
              <Status value={monitor.presence} />
            </li>
          ))}
        </ul>
      </section>

      <section className="admin-card p-5">
        <h3 className="text-lg font-black admin-text-emphasis">Audit</h3>
        <ul className="mt-4 space-y-2 text-sm">
          {audit.length === 0 ? <li className="text-admin-muted">No pairing actions yet.</li> : null}
          {audit.map((event) => (
            <li key={`${event.at}-${event.action}-${event.enrollmentId ?? "all"}`}>
              {when(event.at)} · {event.actor} · {event.action} · {event.detail}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
