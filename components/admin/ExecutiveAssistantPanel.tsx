"use client";

import { useCallback, useEffect, useState } from "react";

type RegisterRow = {
  id: string;
  source: string;
  lifecycle: string;
  status: string;
  title: string;
  summary: string;
  updatedAt: string | null;
  priority: string | null;
  deepLink: string;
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
  approved_recipient_hint: string;
  enrichment_default: boolean;
  register: {
    summary: Record<string, number>;
    outages: string[];
    missingExpectations: string[];
    freshness: Array<{ source: string; ok: boolean; error: string | null }>;
    nextBriefingSlots: Array<{ slot: string; label: string }>;
    lastBriefingAt: string | null;
    rows: RegisterRow[];
    moduleFreshness: Array<{
      module: string;
      lastEventAt: string | null;
      staleWarning: string | null;
      loadError: string | null;
    }>;
  };
  outbox: Array<{
    id: string;
    subject: string;
    kind: string;
    status: string;
    created_at: string;
    delivered_at?: string | null;
    provider_accepted_at?: string | null;
    last_error?: string | null;
  }>;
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
  const [filter, setFilter] = useState<string>("all");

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
  const rows =
    payload?.register.rows.filter((r) => (filter === "all" ? true : r.source === filter)) ?? [];

  return (
    <div className="admin-card p-4 sm:p-5 space-y-4 max-w-5xl">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Executive Assistant</h2>
        <p className="text-sm text-slate-600 mt-1">
          Read-only management register. Production recipient: {payload?.approved_recipient_hint ?? "lonnie@fitdog.com"} (Worker
          secret). Gemini enrichment off by default.
        </p>
      </div>

      {loading ? <p className="text-sm text-slate-500">Loading…</p> : null}
      {error ? <p className="text-sm text-red-700">{error}</p> : null}

      {payload ? (
        <>
          <div className="grid gap-2 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 text-sm">
            <Stat label="Team Log" value={payload.register.summary.openTeamLog ?? 0} />
            <Stat label="Support" value={payload.register.summary.openSupport ?? 0} />
            <Stat label="Issues" value={payload.register.summary.openIssues ?? 0} />
            <Stat label="Follow-ups" value={payload.register.summary.openFollowUps ?? 0} />
            <Stat label="Notices" value={payload.register.summary.activeNotices ?? 0} />
            <Stat label="Fitdog" value={payload.register.summary.openFitdogAlerts ?? 0} />
          </div>

          <StatusBanner payload={payload} />

          {payload.register.moduleFreshness?.length ? (
            <section className="border border-slate-200 rounded-lg p-3 text-xs space-y-1">
              <h3 className="font-medium text-sm">Module freshness (read-only)</h3>
              {payload.register.moduleFreshness.map((m) => (
                <p key={m.module} className={m.staleWarning ? "text-amber-800" : "text-slate-600"}>
                  <span className="font-mono">{m.module}</span> last {m.lastEventAt ?? "—"}
                  {m.staleWarning ? ` — ${m.staleWarning}` : ""}
                  {m.loadError ? ` — ERROR: ${m.loadError}` : ""}
                </p>
              ))}
            </section>
          ) : null}

          {payload.register.outages.length > 0 ? (
            <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <p className="font-medium">Source freshness / outages</p>
              <ul className="list-disc pl-5 mt-1">
                {payload.register.outages.map((o) => (
                  <li key={o}>{o}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <section className="border border-slate-200 rounded-lg p-3 space-y-2">
            <h3 className="font-medium text-sm">Briefings</h3>
            <p className="text-xs text-slate-600">
              Last briefing boundary: {payload.register.lastBriefingAt ?? "none"} · Slots:{" "}
              {payload.register.nextBriefingSlots.map((s) => s.label).join(", ")}
            </p>
            {payload.register.missingExpectations.length ? (
              <ul className="text-xs text-slate-700 list-disc pl-4">
                {payload.register.missingExpectations.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            ) : null}
          </section>

          {settings ? (
            <section className="border border-slate-200 rounded-lg p-3 space-y-2">
              <h3 className="font-medium text-sm">Delivery (Super Admin)</h3>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.enabled}
                  disabled={busy}
                  onChange={(e) => void runAction("save_settings", { ...settings, enabled: e.target.checked })}
                />
                Enable email delivery (deterministic register)
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.qaMode}
                  disabled={busy}
                  onChange={(e) => void runAction("save_settings", { ...settings, qaMode: e.target.checked })}
                />
                QA subject label
              </label>
              <label className="flex items-center gap-2 text-sm opacity-80">
                <input type="checkbox" checked={settings.includeGeminiEnrichment} disabled readOnly />
                Gemini enrichment (owner must enable later)
              </label>
              <button
                type="button"
                className="crossover-btn crossover-btn--ghost text-sm"
                disabled={busy || !payload.operational}
                onClick={() => void runAction("send_test")}
              >
                Send labeled QA test
              </button>
            </section>
          ) : null}

          <section className="border border-slate-200 rounded-lg p-3">
            <div className="flex flex-wrap gap-2 items-center justify-between mb-2">
              <h3 className="font-medium text-sm">Operational register</h3>
              <select
                className="text-xs border rounded px-2 py-1"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="all">All sources</option>
                <option value="team_log">Team Log</option>
                <option value="shift_note">Shift notes</option>
                <option value="owner_follow_up">Follow-ups</option>
                <option value="active_issue">Issues</option>
                <option value="push_notice">Notices</option>
                <option value="fitdog_alert">Fitdog alerts</option>
              </select>
            </div>
            <ul className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto text-sm">
              {rows.slice(0, 80).map((r) => (
                <li key={`${r.source}:${r.id}`} className="py-2">
                  <div className="flex flex-wrap gap-2 text-xs text-slate-500">
                    <span className="uppercase">{r.lifecycle}</span>
                    <span>{r.source}</span>
                    {r.priority ? <span>{r.priority}</span> : null}
                    <span>{r.updatedAt}</span>
                  </div>
                  <p className="font-medium text-slate-900">{r.title}</p>
                  <p className="text-slate-600 text-xs line-clamp-2">{r.summary}</p>
                  <a className="text-xs text-blue-700 underline" href={`https://fitdog.ruffops.com${r.deepLink}`}>
                    Open in portal
                  </a>
                </li>
              ))}
              {!rows.length ? <li className="py-4 text-slate-500 text-sm">No register rows for this filter.</li> : null}
            </ul>
          </section>

          <section className="border border-slate-200 rounded-lg p-3">
            <h3 className="font-medium text-sm mb-2">Alert / email history</h3>
            <p className="text-xs text-slate-500 mb-2">
              provider_accepted ≠ delivered. Delivered requires Resend webhook when configured.
            </p>
            <ul className="text-xs space-y-1 max-h-48 overflow-y-auto">
              {payload.outbox.map((o) => (
                <li key={o.id} className="flex flex-wrap gap-2">
                  <span className="font-mono">{o.status}</span>
                  <span>{o.kind}</span>
                  <span className="truncate flex-1">{o.subject}</span>
                  <span>{o.created_at}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="border border-slate-200 rounded-lg p-3 space-y-2">
            <h3 className="font-medium text-sm">Ask Assistant (draft only)</h3>
            <textarea
              className="w-full min-h-[80px] rounded border border-slate-300 p-2 text-sm"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="What needs my attention before the evening briefing?"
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
              <div className="rounded bg-slate-50 p-3 text-sm space-y-1">
                <p className="font-medium">{draft.subject}</p>
                <pre className="whitespace-pre-wrap font-sans text-xs">{draft.body}</pre>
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
    <div className="rounded-lg bg-slate-50 p-2">
      <p className="text-[10px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-lg font-semibold text-slate-900">{value}</p>
    </div>
  );
}

function StatusBanner({ payload }: { payload: Payload }) {
  if (!payload.recipient_configured) {
    return (
      <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-3">
        Set Worker secret <code className="text-xs">EXECUTIVE_ASSISTANT_RECIPIENT_EMAIL</code> to{" "}
        {payload.approved_recipient_hint} before enable.
      </p>
    );
  }
  if (!payload.resend_configured) {
    return (
      <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-3">
        Resend not configured. Verify domain/sender before production.
      </p>
    );
  }
  if (payload.operational) {
    return (
      <p className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded p-3">
        Delivery armed · deterministic-only (Gemini enrichment {payload.settings.includeGeminiEnrichment ? "on" : "off"}).
      </p>
    );
  }
  return (
    <p className="text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded p-3">
      Secrets present. Enable delivery after labeled QA test.
    </p>
  );
}