"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type StaffDisplayRow = {
  id: string;
  label: string;
  status: "pending" | "enrolled" | "revoked";
  enrolledAt: string | null;
  revokedAt: string | null;
};

export function StaffDisplayEnrollmentPanel() {
  const [code, setCode] = useState("");
  const [devices, setDevices] = useState<StaffDisplayRow[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/admin/staff-displays", { cache: "no-store" });
    if (!response.ok) return;
    const body = (await response.json()) as { devices?: StaffDisplayRow[] };
    setDevices(body.devices ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function pair(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    const response = await fetch("/api/admin/staff-displays", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "pair", code })
    });
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    setMessage(response.ok ? "Staff TV enrolled." : body?.error === "expired" ? "That code expired." : "Code not found.");
    if (response.ok) setCode("");
    await load();
  }

  async function revoke(id: string) {
    await fetch("/api/admin/staff-displays", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "revoke", id })
    });
    await load();
  }

  return (
    <section className="mb-8 rounded-2xl border border-slate-700 bg-slate-950/70 p-5 text-slate-100">
      <h2 className="text-xl font-black">Staff TV enrollment</h2>
      <p className="mt-2 max-w-3xl text-sm text-slate-300">
        Enter the code on the staff whiteboard. The Cast Keeper device id does not grant access. Revoke a lost or retired TV here.
      </p>
      <form className="mt-4 flex flex-wrap items-center gap-3" onSubmit={(event) => void pair(event)}>
        <input
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
          autoComplete="off"
          spellCheck={false}
          aria-label="Staff TV pairing code"
          className="rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 font-mono text-lg tracking-widest"
        />
        <button type="submit" className="rounded-lg bg-sky-600 px-4 py-2 font-bold text-white">
          Enroll TV
        </button>
      </form>
      {message ? <p className="mt-3 text-sm">{message}</p> : null}
      <ul className="mt-4 space-y-2">
        {devices.filter((device) => device.status !== "pending").map((device) => (
          <li key={device.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 px-3 py-2">
            <span>
              {device.label} · {device.status}
            </span>
            {device.status === "enrolled" ? (
              <button type="button" className="text-sm font-bold text-rose-300" onClick={() => void revoke(device.id)}>
                Revoke
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
