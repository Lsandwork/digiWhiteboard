"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AgentStationMark } from "@/components/admin/intelligence/AgentStationMark";
import type {
  IntelligenceAgentId,
  IntelligenceAgentRecord,
  IntelligenceCommandCenterView,
  IntelligenceFindingRecord,
  IntelligenceRunRecord
} from "@/lib/intelligence/types";

type Props = {
  onNavigate?: (tab: string) => void;
};

type AskResponse = {
  status: string;
  answer: string | null;
  detail?: string;
  uncertaintyNotes?: string | null;
  evidence?: Array<{ label: string; sourceModule: string; freshnessAt?: string | null }>;
  toolSummaries?: Array<{ tool: string; summary: string; freshnessAt: string | null; unavailable: boolean; stale: boolean }>;
};

const STUDIO_STATIONS: Array<{ id: IntelligenceAgentId; label: string; x: number; y: number }> = [
  { id: "grok_command", label: "Command", x: 50, y: 18 },
  { id: "atlas", label: "Floor", x: 18, y: 42 },
  { id: "scout", label: "Fleet", x: 34, y: 68 },
  { id: "sentinel", label: "SRE", x: 66, y: 68 },
  { id: "harbor", label: "Support", x: 82, y: 42 },
  { id: "meridian", label: "Finance", x: 18, y: 78 },
  { id: "nexus", label: "People", x: 50, y: 86 },
  { id: "pixel", label: "Studio", x: 82, y: 78 }
];

function accentFor(agent: IntelligenceAgentRecord | undefined): string {
  const accent = agent?.visualIdentity?.accent;
  return typeof accent === "string" ? accent : "#67e8f9";
}

function statusLabel(status: string): string {
  return status.split("_").join(" ");
}

export function IntelligenceCommandCenter({ onNavigate }: Props) {
  const [view, setView] = useState<IntelligenceCommandCenterView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState<
    "overview" | "studio" | "findings" | "ask" | "observability" | "config"
  >("overview");
  const [compact, setCompact] = useState(false);
  const [busyAgent, setBusyAgent] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [askResult, setAskResult] = useState<AskResponse | null>(null);
  const [askBusy, setAskBusy] = useState(false);
  const [findingQuery, setFindingQuery] = useState("");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [agentFilter, setAgentFilter] = useState("all");

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await fetch("/api/admin/intelligence?view=command_center", {
        credentials: "include",
        cache: "no-store"
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error || `Failed to load Intelligence (${response.status})`);
      }
      const payload = (await response.json()) as IntelligenceCommandCenterView;
      setView(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Intelligence Command Center.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const agentById = useMemo(() => {
    const map = new Map<string, IntelligenceAgentRecord>();
    for (const agent of view?.agents ?? []) map.set(agent.id, agent);
    return map;
  }, [view]);

  const runByAgent = useMemo(() => {
    const map = new Map<string, IntelligenceRunRecord>();
    for (const run of view?.activeRuns ?? []) {
      if (!map.has(run.agentId)) map.set(run.agentId, run);
    }
    return map;
  }, [view]);

  const filteredFindings = useMemo(() => {
    const rows = view?.criticalFindings ?? [];
    return rows.filter((finding) => {
      if (severityFilter !== "all" && finding.severity !== severityFilter) return false;
      if (agentFilter !== "all" && finding.agentId !== agentFilter) return false;
      if (!findingQuery.trim()) return true;
      const q = findingQuery.trim().toLowerCase();
      return (
        finding.title.toLowerCase().includes(q) ||
        finding.summary.toLowerCase().includes(q) ||
        finding.department.toLowerCase().includes(q)
      );
    });
  }, [view, severityFilter, agentFilter, findingQuery]);

  async function runAgent(agentId: string) {
    setBusyAgent(agentId);
    try {
      const response = await fetch("/api/admin/intelligence", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "run_agent",
          agentId,
          objective: `Manual investigation for ${agentId} from Intelligence Command Center.`
        })
      });
      const payload = (await response.json()) as {
        error?: string;
        view?: IntelligenceCommandCenterView;
      };
      if (!response.ok) throw new Error(payload.error || "Run failed.");
      if (payload.view) setView(payload.view);
      else await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Agent run failed.");
    } finally {
      setBusyAgent(null);
    }
  }

  async function askGrok() {
    if (!question.trim()) return;
    setAskBusy(true);
    setAskResult(null);
    try {
      const response = await fetch("/api/admin/intelligence/ask", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: question.trim() })
      });
      const payload = (await response.json()) as AskResponse & { error?: string };
      if (!response.ok) throw new Error(payload.error || "Ask Grok failed.");
      setAskResult(payload);
      await load();
    } catch (err) {
      setAskResult({
        status: "error",
        answer: null,
        detail: err instanceof Error ? err.message : "Ask Grok failed."
      });
    } finally {
      setAskBusy(false);
    }
  }

  if (loading && !view) {
    return (
      <section className="intel-shell" aria-busy="true">
        <p className="intel-muted">Loading Intelligence Command Center…</p>
      </section>
    );
  }

  if (!view) {
    return (
      <section className="intel-shell">
        <p role="alert" className="intel-error">
          {error || "Intelligence Command Center unavailable."}
        </p>
      </section>
    );
  }

  return (
    <section className={`intel-shell ${compact ? "compact" : ""}`}>
      <header className="intel-hero">
        <div>
          <p className="intel-eyebrow">RuffOps Intelligence</p>
          <h2>Intelligence Command Center</h2>
          <p className="intel-sub">
            Evidence-backed multi-agent operational intelligence. Animations follow real run state only.
          </p>
        </div>
        <div className="intel-hero-meta">
          <div className={`intel-pill health-${view.overallHealth}`}>{statusLabel(view.overallHealth)}</div>
          <div className={`intel-pill provider-${view.provider.status}`}>{statusLabel(view.provider.status)}</div>
          <button type="button" className="intel-btn ghost" onClick={() => setCompact((value) => !value)}>
            {compact ? "Show studio" : "Compact view"}
          </button>
          <button type="button" className="intel-btn" onClick={() => void load()}>
            Refresh
          </button>
        </div>
      </header>

      {!view.schemaReady ? (
        <div className="intel-banner warn" role="status">
          Persistence migration not applied yet. {view.schemaDetail} Runs can execute in-process for verification, but
          are not durable across restarts until migration 118 is approved and applied.
        </div>
      ) : null}

      {view.provider.status === "configuration_required" ? (
        <div className="intel-banner warn" role="status">
          {view.provider.detail}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="intel-error">
          {error}
        </p>
      ) : null}

      <nav className="intel-tabs" aria-label="Intelligence sections">
        {(
          [
            ["overview", "Executive"],
            ["studio", "Agent Studio"],
            ["findings", "Findings"],
            ["ask", "Ask Grok"],
            ["observability", "Observability"],
            ["config", "Configuration"]
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={section === id ? "active" : ""}
            onClick={() => setSection(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {section === "overview" ? (
        <div className="intel-grid overview">
          <article className="intel-card">
            <h3>Operational health</h3>
            <p className="intel-metric">{statusLabel(view.overallHealth)}</p>
            <p className="intel-muted">Generated {new Date(view.generatedAt).toLocaleString()}</p>
          </article>
          <article className="intel-card">
            <h3>Critical findings</h3>
            <p className="intel-metric">{view.criticalFindings.length}</p>
            <p className="intel-muted">{view.unresolvedCount} unresolved total</p>
          </article>
          <article className="intel-card">
            <h3>Active investigations</h3>
            <p className="intel-metric">{view.activeRuns.length}</p>
            <p className="intel-muted">{view.pendingApprovals} pending approvals</p>
          </article>
          <article className="intel-card">
            <h3>AI usage today</h3>
            <p className="intel-metric">
              ${view.usage.estimatedSpendUsd.toFixed(4)}
              <span className="intel-muted"> / ${view.usage.dailyBudgetUsd.toFixed(2)}</span>
            </p>
            <p className="intel-muted">{view.usage.callCount} provider calls · {view.usage.businessDate}</p>
          </article>

          <article className="intel-card wide">
            <h3>Daily executive briefing</h3>
            {view.dailyBriefing.available ? (
              <>
                <p>{view.dailyBriefing.summary}</p>
                <p className="intel-muted">
                  {view.dailyBriefing.generatedAt
                    ? `Generated ${new Date(view.dailyBriefing.generatedAt).toLocaleString()}`
                    : null}
                </p>
              </>
            ) : (
              <p className="intel-muted">
                No completed Grok Command briefing yet. Run Grok Command or wait for the scheduled briefing slot.
              </p>
            )}
            <button type="button" className="intel-btn" disabled={busyAgent === "grok_command"} onClick={() => void runAgent("grok_command")}>
              {busyAgent === "grok_command" ? "Running…" : "Run Grok Command briefing"}
            </button>
          </article>

          <article className="intel-card wide">
            <h3>Recommended next actions</h3>
            {view.recommendedActions.length === 0 ? (
              <p className="intel-muted">No open high-severity recommendations right now.</p>
            ) : (
              <ul className="intel-list">
                {view.recommendedActions.map((action) => (
                  <li key={action.id}>
                    <strong data-severity={action.severity}>{action.severity}</strong> {action.title}
                    <span className="intel-muted"> · {agentById.get(action.agentId)?.displayName ?? action.agentId}</span>
                  </li>
                ))}
              </ul>
            )}
          </article>

          <article className="intel-card wide">
            <h3>Data freshness</h3>
            <ul className="intel-list">
              {view.dataFreshness.map((row) => (
                <li key={row.source}>
                  <strong>{row.source}</strong> — {row.status}
                  {row.freshnessAt ? ` · ${new Date(row.freshnessAt).toLocaleString()}` : ""}
                  <div className="intel-muted">{row.detail}</div>
                </li>
              ))}
            </ul>
          </article>
        </div>
      ) : null}

      {section === "studio" && !compact ? (
        <div className="intel-studio-wrap">
          <div className="intel-studio" role="img" aria-label="Live agent studio reflecting real run states">
            <div className="intel-studio-floor" />
            {STUDIO_STATIONS.map((station) => {
              const agent = agentById.get(station.id);
              const run = runByAgent.get(station.id);
              const visualState = run ? run.status : "idle";
              return (
                <button
                  key={station.id}
                  type="button"
                  className={`intel-agent state-${visualState}`}
                  style={{
                    left: `${station.x}%`,
                    top: `${station.y}%`,
                    ["--agent-accent" as string]: accentFor(agent)
                  }}
                  onClick={() => void runAgent(station.id)}
                  disabled={Boolean(busyAgent)}
                  title={run ? `${agent?.displayName}: ${statusLabel(run.status)}` : `${agent?.displayName}: idle`}
                >
                  <span className="intel-agent-silhouette" aria-hidden>
                    <AgentStationMark agentId={station.id} accent={accentFor(agent)} />
                  </span>
                  <span className="intel-agent-name">{agent?.displayName ?? station.label}</span>
                  <span className="intel-agent-state">{run ? statusLabel(run.status) : "idle"}</span>
                </button>
              );
            })}
          </div>
          <aside className="intel-card studio-side">
            <h3>Agent roster</h3>
            <ul className="intel-list">
              {view.agents.map((agent) => {
                const run = runByAgent.get(agent.id);
                return (
                  <li key={agent.id}>
                    <div className="intel-agent-row">
                      <strong style={{ color: accentFor(agent) }}>{agent.displayName}</strong>
                      <span className="intel-muted">{run ? statusLabel(run.status) : "idle"}</span>
                    </div>
                    <p className="intel-muted">{agent.responsibility}</p>
                    <button
                      type="button"
                      className="intel-btn ghost"
                      disabled={busyAgent === agent.id}
                      onClick={() => void runAgent(agent.id)}
                    >
                      {busyAgent === agent.id ? "Running…" : "Investigate"}
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="intel-muted">
              Studio marks are original department workstation vectors bound to real run state. Rigged
              walk-cycle character packs are still not packaged — do not treat these emblems as full
              figure animation.
            </p>
          </aside>
        </div>
      ) : null}

      {section === "studio" && compact ? (
        <div className="intel-card">
          <h3>Compact agent status</h3>
          <ul className="intel-list">
            {view.agents.map((agent) => (
              <li key={agent.id}>
                <strong>{agent.displayName}</strong> — {runByAgent.get(agent.id)?.status ?? "idle"} · {agent.healthStatus}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {section === "findings" ? (
        <div className="intel-card">
          <div className="intel-filters">
            <input
              value={findingQuery}
              onChange={(event) => setFindingQuery(event.target.value)}
              placeholder="Search findings"
              aria-label="Search findings"
            />
            <select value={severityFilter} onChange={(event) => setSeverityFilter(event.target.value)} aria-label="Severity filter">
              <option value="all">All severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="attention">Attention</option>
              <option value="informational">Informational</option>
            </select>
            <select value={agentFilter} onChange={(event) => setAgentFilter(event.target.value)} aria-label="Agent filter">
              <option value="all">All agents</option>
              {view.agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.displayName}
                </option>
              ))}
            </select>
          </div>
          {filteredFindings.length === 0 ? (
            <p className="intel-muted">No findings match the current filters. Findings appear after real investigations.</p>
          ) : (
            <ul className="intel-findings">
              {filteredFindings.map((finding: IntelligenceFindingRecord) => (
                <li key={finding.id}>
                  <div className="intel-finding-head">
                    <span data-severity={finding.severity}>{finding.severity}</span>
                    <strong>{finding.title}</strong>
                  </div>
                  <p>{finding.summary}</p>
                  <p className="intel-muted">
                    {agentById.get(finding.agentId)?.displayName ?? finding.agentId} · {finding.department} · last seen{" "}
                    {new Date(finding.lastSeenAt).toLocaleString()}
                    {finding.dataFreshnessAt
                      ? ` · data freshness ${new Date(finding.dataFreshnessAt).toLocaleString()}`
                      : ""}
                  </p>
                  {finding.evidenceJson?.length ? (
                    <details>
                      <summary>Evidence ({finding.evidenceJson.length})</summary>
                      <ul>
                        {finding.evidenceJson.map((evidence, index) => (
                          <li key={`${finding.id}-${index}`}>
                            {evidence.label} · {evidence.sourceModule}
                            {evidence.freshnessAt ? ` · ${new Date(evidence.freshnessAt).toLocaleString()}` : ""}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {section === "ask" ? (
        <div className="intel-card ask">
          <h3>Ask Grok</h3>
          <p className="intel-muted">
            Questions use authorized tool evidence. Answers cite freshness and will not invent unavailable metrics.
          </p>
          <textarea
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            rows={4}
            placeholder="Ask about floor exceptions, system health, support backlog, fleet freshness…"
            aria-label="Ask Grok question"
          />
          <button type="button" className="intel-btn" disabled={askBusy || !question.trim()} onClick={() => void askGrok()}>
            {askBusy ? "Investigating…" : "Ask Grok Command"}
          </button>
          {askResult ? (
            <div className="intel-ask-result" aria-live="polite">
              <p className="intel-muted">Status: {statusLabel(askResult.status)}</p>
              {askResult.answer ? <p className="intel-answer">{askResult.answer}</p> : null}
              {askResult.detail ? <p className="intel-muted">{askResult.detail}</p> : null}
              {askResult.uncertaintyNotes ? <p className="intel-banner warn">{askResult.uncertaintyNotes}</p> : null}
              {askResult.toolSummaries?.length ? (
                <ul className="intel-list">
                  {askResult.toolSummaries.map((tool) => (
                    <li key={tool.tool}>
                      <strong>{tool.tool}</strong> — {tool.summary}
                      {tool.freshnessAt ? ` · ${new Date(tool.freshnessAt).toLocaleString()}` : ""}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {section === "observability" ? (
        <div className="intel-grid">
          <article className="intel-card wide">
            <h3>Provider</h3>
            <p>
              {view.provider.model} · {statusLabel(view.provider.status)}
            </p>
            <p className="intel-muted">{view.provider.detail}</p>
          </article>
          <article className="intel-card wide">
            <h3>Integrations</h3>
            {view.integrationHealth.length === 0 ? (
              <p className="intel-muted">Integration probe returned no rows (or was unavailable).</p>
            ) : (
              <ul className="intel-list">
                {view.integrationHealth.map((row) => (
                  <li key={row.name}>
                    <strong>{row.name}</strong> — {row.status}
                    {row.detail ? <div className="intel-muted">{row.detail}</div> : null}
                  </li>
                ))}
              </ul>
            )}
            <div className="intel-actions">
              <button type="button" className="intel-btn ghost" onClick={() => onNavigate?.("ops_system_health")}>
                Open System Health
              </button>
              <button type="button" className="intel-btn ghost" onClick={() => onNavigate?.("ops_command_center")}>
                Open Ops Command Center
              </button>
            </div>
          </article>
        </div>
      ) : null}

      {section === "config" ? (
        <div className="intel-card">
          <h3>Agent configuration</h3>
          <p className="intel-muted">
            Runtime configuration UI writes require migration 118 and manage_intelligence_agents. Current seed values:
          </p>
          <ul className="intel-list">
            {view.agents.map((agent) => (
              <li key={agent.id}>
                <strong>{agent.displayName}</strong> — {agent.enabled ? "enabled" : "disabled"} · every{" "}
                {agent.executionFrequencyMinutes} min · tools: {agent.approvedTools.join(", ")}
              </li>
            ))}
          </ul>
          <p className="intel-muted">
            Env: XAI_API_KEY, XAI_MODEL, XAI_ENABLED, XAI_DAILY_BUDGET_USD, XAI_MAX_CONCURRENT_RUNS,
            XAI_EXTERNAL_SEARCH_ENABLED
          </p>
        </div>
      ) : null}

      <style jsx>{`
        .intel-shell {
          --intel-bg: #07111d;
          --intel-panel: rgba(12, 22, 36, 0.92);
          --intel-line: rgba(148, 163, 184, 0.22);
          --intel-text: #e8eef7;
          --intel-muted: #93a4b8;
          --intel-cyan: #67e8f9;
          --intel-amber: #fbbf24;
          --intel-red: #f87171;
          color: var(--intel-text);
          background:
            radial-gradient(circle at 20% 0%, rgba(56, 189, 248, 0.12), transparent 40%),
            radial-gradient(circle at 80% 10%, rgba(45, 212, 191, 0.1), transparent 35%),
            linear-gradient(180deg, #050b14 0%, #0a1422 100%);
          border: 1px solid var(--intel-line);
          border-radius: 18px;
          padding: 1.25rem;
          min-height: 70vh;
        }
        .intel-hero {
          display: flex;
          justify-content: space-between;
          gap: 1rem;
          align-items: flex-start;
          margin-bottom: 1rem;
        }
        .intel-eyebrow {
          text-transform: uppercase;
          letter-spacing: 0.16em;
          font-size: 0.72rem;
          color: var(--intel-cyan);
          margin: 0 0 0.35rem;
        }
        h2 {
          margin: 0;
          font-size: clamp(1.6rem, 2vw, 2.1rem);
          font-family: "Iowan Old Style", "Palatino Linotype", Palatino, serif;
        }
        .intel-sub,
        .intel-muted {
          color: var(--intel-muted);
        }
        .intel-hero-meta {
          display: flex;
          flex-wrap: wrap;
          gap: 0.5rem;
          justify-content: flex-end;
        }
        .intel-pill {
          border: 1px solid var(--intel-line);
          border-radius: 999px;
          padding: 0.35rem 0.7rem;
          font-size: 0.78rem;
          background: rgba(255, 255, 255, 0.03);
        }
        .health-critical,
        .provider-circuit_open {
          border-color: rgba(248, 113, 113, 0.5);
          color: var(--intel-red);
        }
        .health-attention,
        .health-degraded,
        .provider-budget_exhausted,
        .provider-configuration_required {
          border-color: rgba(251, 191, 36, 0.45);
          color: var(--intel-amber);
        }
        .intel-tabs {
          display: flex;
          flex-wrap: wrap;
          gap: 0.4rem;
          margin: 0.75rem 0 1rem;
        }
        .intel-tabs button,
        .intel-btn {
          border: 1px solid var(--intel-line);
          background: rgba(255, 255, 255, 0.03);
          color: var(--intel-text);
          border-radius: 10px;
          padding: 0.45rem 0.8rem;
          cursor: pointer;
        }
        .intel-tabs button.active,
        .intel-btn:not(.ghost) {
          background: linear-gradient(135deg, rgba(103, 232, 249, 0.18), rgba(45, 212, 191, 0.12));
          border-color: rgba(103, 232, 249, 0.35);
        }
        .intel-btn:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }
        .intel-grid {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 0.85rem;
        }
        .intel-card {
          background: var(--intel-panel);
          border: 1px solid var(--intel-line);
          border-radius: 14px;
          padding: 1rem;
          backdrop-filter: blur(8px);
        }
        .intel-card.wide {
          grid-column: span 2;
        }
        .intel-metric {
          font-size: 1.7rem;
          margin: 0.35rem 0;
        }
        .intel-list,
        .intel-findings {
          list-style: none;
          padding: 0;
          margin: 0;
          display: grid;
          gap: 0.75rem;
        }
        .intel-banner {
          border-radius: 12px;
          padding: 0.75rem 0.9rem;
          margin-bottom: 0.85rem;
          border: 1px solid var(--intel-line);
        }
        .intel-banner.warn {
          border-color: rgba(251, 191, 36, 0.35);
          background: rgba(251, 191, 36, 0.08);
          color: #fde68a;
        }
        .intel-error {
          color: var(--intel-red);
        }
        .intel-studio-wrap {
          display: grid;
          grid-template-columns: 1.6fr 1fr;
          gap: 0.85rem;
        }
        .intel-studio {
          position: relative;
          min-height: 520px;
          border-radius: 16px;
          overflow: hidden;
          border: 1px solid var(--intel-line);
          background:
            linear-gradient(180deg, rgba(8, 18, 32, 0.2), rgba(5, 10, 18, 0.85)),
            radial-gradient(circle at 50% 30%, rgba(103, 232, 249, 0.08), transparent 45%);
        }
        .intel-studio-floor {
          position: absolute;
          inset: auto 8% 8% 8%;
          height: 42%;
          border-radius: 40% 40% 12px 12px;
          background: linear-gradient(180deg, rgba(30, 41, 59, 0.35), rgba(15, 23, 42, 0.8));
          border: 1px solid rgba(148, 163, 184, 0.15);
        }
        .intel-agent {
          position: absolute;
          transform: translate(-50%, -50%);
          width: 108px;
          border: 0;
          background: transparent;
          color: var(--intel-text);
          display: grid;
          gap: 0.25rem;
          justify-items: center;
          cursor: pointer;
        }
        .intel-agent-silhouette {
          display: block;
          width: 54px;
          height: 72px;
          border-radius: 14px;
          overflow: hidden;
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35), inset 0 0 0 1px rgba(255, 255, 255, 0.08);
          transition: transform 280ms ease, filter 280ms ease;
        }
        .intel-agent-silhouette svg {
          display: block;
        }
        .intel-agent-name {
          font-size: 0.78rem;
          font-weight: 650;
        }
        .intel-agent-state {
          font-size: 0.68rem;
          color: var(--intel-muted);
          text-transform: capitalize;
        }
        .intel-agent.state-gathering_data .intel-agent-silhouette,
        .intel-agent.state-analyzing .intel-agent-silhouette,
        .intel-agent.state-reviewing_evidence .intel-agent-silhouette {
          transform: translateY(-6px) scale(1.04);
          filter: drop-shadow(0 0 12px color-mix(in oklab, var(--agent-accent) 55%, transparent));
        }
        .intel-agent.state-failed .intel-agent-silhouette,
        .intel-agent.state-provider_unavailable .intel-agent-silhouette {
          filter: grayscale(0.4) drop-shadow(0 0 10px rgba(248, 113, 113, 0.35));
        }
        .intel-filters {
          display: flex;
          flex-wrap: wrap;
          gap: 0.5rem;
          margin-bottom: 0.85rem;
        }
        .intel-filters input,
        .intel-filters select,
        .intel-card.ask textarea {
          width: 100%;
          max-width: 100%;
          background: rgba(2, 6, 23, 0.55);
          border: 1px solid var(--intel-line);
          color: var(--intel-text);
          border-radius: 10px;
          padding: 0.6rem 0.75rem;
        }
        .intel-filters input,
        .intel-filters select {
          width: auto;
          min-width: 160px;
        }
        .intel-finding-head {
          display: flex;
          gap: 0.55rem;
          align-items: center;
        }
        .intel-finding-head span,
        .intel-list strong[data-severity] {
          text-transform: uppercase;
          font-size: 0.68rem;
          letter-spacing: 0.08em;
        }
        .intel-finding-head span[data-severity="critical"],
        .intel-list strong[data-severity="critical"] {
          color: var(--intel-red);
        }
        .intel-finding-head span[data-severity="high"],
        .intel-finding-head span[data-severity="attention"],
        .intel-list strong[data-severity="high"],
        .intel-list strong[data-severity="attention"] {
          color: var(--intel-amber);
        }
        .intel-answer {
          white-space: pre-wrap;
          line-height: 1.5;
        }
        .intel-actions {
          display: flex;
          flex-wrap: wrap;
          gap: 0.5rem;
          margin-top: 0.75rem;
        }
        .intel-agent-row {
          display: flex;
          justify-content: space-between;
          gap: 0.5rem;
        }
        @media (max-width: 1100px) {
          .intel-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
          .intel-studio-wrap {
            grid-template-columns: 1fr;
          }
        }
        @media (max-width: 720px) {
          .intel-hero {
            flex-direction: column;
          }
          .intel-grid,
          .intel-card.wide {
            grid-template-columns: 1fr;
            grid-column: span 1;
          }
          .intel-studio {
            min-height: 420px;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .intel-agent-silhouette {
            transition: none;
          }
          .intel-agent.state-gathering_data .intel-agent-silhouette,
          .intel-agent.state-analyzing .intel-agent-silhouette,
          .intel-agent.state-reviewing_evidence .intel-agent-silhouette {
            transform: none;
          }
        }
      `}</style>
    </section>
  );
}
