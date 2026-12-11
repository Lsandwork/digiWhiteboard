"use client";

import { useCallback, useEffect, useState } from "react";

type Snapshot = {
  openSupportCount: number;
  urgentSupport: string[];
  openTeamLog: number;
  criticalTeamLog: string[];
  openFollowUps: number;
  openActiveIssues: number;
  criticalIssues: string[];
  fitdogOpenAlerts: number;
  fitdogUrgent: string[];
  agendaHints: string[];
  patternHints: string[];
};

type Payload = {
  settings: {
    enabled: boolean;
    qaMode: boolean;
    qaLabel: string;
    includeGeminiEnrichment: boolean;
  };
  operational: boolean;
  recipient_configured: boolean;
  snapshot: Snapshot;
  gemini_configured: boolean;
  resend_configured: boolean;
};

export function ExecutiveAssistantPanel() {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [draft, setDraft] = useState<{ subject: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/executive-assistant", { cache: "no-store" });
      const body = (await res.json()) as Payload & { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Unable to load assistant.");
      setPayload(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load assistant.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function runAction(action: string, extra?: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/executive-assistant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, ...extra })
      });
      const body = (await res.json()) as { error?: string; draft?: { subject: string; body: string } };
      if (!res.ok) throw new Error(body.error ?? "Request failed.");
      if (body.draft) setDraft(body.draft);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  const settings = payload?.settings;

  return (
    <div className="admin-card p-5 space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Executive Assistant</h2>
        <p className="text-sm text-slate-600 mt-1">
          Read-only management intelligence, email briefings, and draft replies. Nothing here closes cases or sends mail
          without you.
        </p>
      </div>

      {loading ? <p className="text-sm text-slate-500">Loading…</p> : null}
      {error ? <p className="text-sm text-red-700">{error}</p> : null}

      {payload ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-sm">
            <Stat label="Open support" value={payload.snapshot.openSupportCount} />
            <Stat label="Team Log open" value={payload.snapshot.openTeamLog} />
            <Stat label="Active issues" value={payload.snapshot.openActiveIssues} />
            <Stat label="Fitdog alerts" value={payload.snapshot.fitdogOpenAlerts} />
          </div>

          <StatusBanner payload={payload} />

          {settings ? (
            <section className="border border-slate-200 rounded-lg p-4 space-y-3">
              <h3 className="font-medium text-slate-900">Delivery (Super Admin)</h3>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.enabled}
                  disabled={busy}
                  onChange={(e) => void runAction("save_settings", { ...settings, enabled: e.target.checked })}
                />
                Enable production email delivery
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.qaMode}
                  disabled={busy}
                  onChange={(e) => void runAction("save_settings", { ...settings, qaMode: e.target.checked })}
                />
                QA label prefix on subjects
              </label>
              <button
                type="button"
                className="crossover-btn crossover-btn--ghost text-sm"
                disabled={busy || !payload.operational}
                onClick={() => void runAction("send_test")}
              >
                Send labeled test email
              </button>
            </section>
          ) : null}

          <section className="border border-slate-200 rounded-lg p-4 space-y-2">
            <h3 className="font-medium text-slate-900">Agenda hints</h3>
            <ul className="text-sm text-slate-700 list-disc pl-5">
              {payload.snapshot.agendaHints.length ? (
                payload.snapshot.agendaHints.map((h) => <li key={h}>{h}</li>)
              ) : (
                <li>No urgent agenda flags right now.</li>
              )}
            </ul>
          </section>

          <section className="border border-slate-200 rounded-lg p-4 space-y-3">
            <h3 className="font-medium text-slate-900">Ask Assistant</h3>
            <p className="text-xs text-slate-500">Drafts only — copy and send from your own mail client if you choose.</p>
            <textarea
              className="w-full min-h-[100px] rounded border border-slate-300 p-2 text-sm"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="What should I prioritize before noon?"
              disabled={busy || !payload.gemini_configured}
            />
            <button
              type="button"
              className="crossover-btn crossover-btn--primary text-sm"
              disabled={busy || !prompt.trim() || !payload.gemini_configured}
              onClick={() => void runAction("ask", { prompt })}
            >
              Draft reply
            </button>
            {draft ? (
              <div className="rounded bg-slate-50 p-3 text-sm space-y-2">
                <p className="font-medium">{draft.subject}</p>
                <pre className="whitespace-pre-wrap font-sans">{draft.body}</pre>
              </div>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3">
      <p className="text-xs uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-xl font-semibold text-slate-900">{value}</p>
    </div>
  );
}

function StatusBanner({ payload }: { payload: Payload }) {
  if (!payload.recipient_configured) {
    return (
      <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-3">
        Set <code className="text-xs">EXECUTIVE_ASSISTANT_RECIPIENT_EMAIL</code> on the Worker before enabling delivery.
      </p>
    );
  }
  if (!payload.resend_configured) {
    return (
      <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-3">
        Resend is not configured (<code className="text-xs">RESEND_API_KEY</code> / <code className="text-xs">RUFFLY_EMAIL_FROM</code>).
      </p>
    );
  }
  if (payload.operational) {
    return <p className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded p-3">Delivery armed (QA labels {payload.settings.qaMode ? "on" : "off"}).</p>;
  }
  return (
    <p className="text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded p-3">
      Recipient configured. Turn on delivery above when ready for acceptance testing.
    </p>
  );
}