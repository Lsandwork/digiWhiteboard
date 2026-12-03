"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { BookOpenCheck, Cpu, ShieldCheck } from "lucide-react";

type ModelRow = { id: string; multimodal: boolean; video: boolean; tiers: string[] };
type KnowledgeRow = {
  id: string;
  slug: string;
  version: number;
  title: string;
  body: string;
  status: string;
  proposed_by?: string;
  created_at?: string;
};

class CommandHttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function loadJson<T>(url: string, options?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...options });
  const body = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new CommandHttpError(body.error || "Brecken Command Center request failed.", response.status);
  return body;
}

export function BreckenCommandCenter() {
  const [models, setModels] = useState<ModelRow[]>([]);
  const [approved, setApproved] = useState<KnowledgeRow[]>([]);
  const [proposed, setProposed] = useState<KnowledgeRow[]>([]);
  const [canReviewKnowledge, setCanReviewKnowledge] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [proposing, setProposing] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState("loading");
    setError("");
    try {
      const [modelData, approvedData] = await Promise.all([
        loadJson<{ models: ModelRow[] }>("/api/brecken/models", { signal: controller.signal }),
        loadJson<{ knowledge: KnowledgeRow[] }>("/api/brecken/knowledge", { signal: controller.signal })
      ]);
      if (controller.signal.aborted) return;
      setModels(modelData.models ?? []);
      setApproved(approvedData.knowledge ?? []);

      try {
        const proposedData = await loadJson<{ knowledge: KnowledgeRow[] }>("/api/brecken/knowledge?status=proposed", {
          signal: controller.signal
        });
        if (controller.signal.aborted) return;
        setProposed(proposedData.knowledge ?? []);
        setCanReviewKnowledge(true);
      } catch (cause) {
        if (controller.signal.aborted) return;
        if (cause instanceof CommandHttpError && cause.status === 403) {
          setProposed([]);
          setCanReviewKnowledge(false);
        } else {
          throw cause;
        }
      }
      setState("ready");
    } catch (cause) {
      if (!controller.signal.aborted) {
        setState("failed");
        setError(cause instanceof Error ? cause.message : "Unable to load Command Center.");
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => {
      window.clearTimeout(timer);
      request.current?.abort();
    };
  }, [refresh]);

  async function propose(event: FormEvent) {
    event.preventDefault();
    if (proposing || !slug.trim() || !title.trim() || !body.trim()) return;
    setProposing(true);
    setError("");
    setNotice("");
    try {
      await loadJson("/api/brecken/knowledge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug: slug.trim(), title: title.trim(), body: body.trim() })
      });
      setSlug("");
      setTitle("");
      setBody("");
      setNotice("Knowledge proposal saved as proposed. It will not enter prompts until approved.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to propose knowledge.");
    } finally {
      setProposing(false);
    }
  }

  async function review(id: string, decision: "approved" | "rejected") {
    if (reviewingId) return;
    setReviewingId(id);
    setError("");
    setNotice("");
    try {
      await loadJson(`/api/brecken/knowledge/${encodeURIComponent(id)}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision })
      });
      setNotice(decision === "approved" ? "Knowledge version approved for prompts." : "Knowledge proposal rejected.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to review knowledge.");
    } finally {
      setReviewingId(null);
    }
  }

  return (
    <section className="bk-view bk-command" aria-labelledby="bk-command-heading">
      <h3 id="bk-command-heading"><ShieldCheck />Command Center</h3>
      <p className="bk-muted">Live model registry, approved knowledge, and human-gated proposals. Every control hits a real Brecken API.</p>
      {state === "loading" && <p className="bk-empty" role="status">Loading Command Center…</p>}
      {state === "failed" && (
        <p className="bk-error" role="alert">
          {error || "Unable to load Command Center."}{" "}
          <button type="button" className="bk-link" onClick={() => void refresh()}>Retry</button>
        </p>
      )}
      {state === "ready" && (
        <>
          <section className="bk-result-items">
            <h4><Cpu />Discoverable models</h4>
            {models.length ? (
              <ul className="bk-command-list">
                {models.map((model) => (
                  <li key={model.id}>
                    <strong>{model.id}</strong>
                    <small>
                      tiers: {model.tiers.join(", ") || "none"}
                      {model.multimodal ? " · multimodal" : ""}
                      {model.video ? " · video" : ""}
                    </small>
                  </li>
                ))}
              </ul>
            ) : <p>No models reported.</p>}
          </section>

          <section className="bk-result-items">
            <h4><BookOpenCheck />Approved knowledge</h4>
            {approved.length ? (
              <ul className="bk-command-list">
                {approved.map((row) => (
                  <li key={row.id}>
                    <strong>{row.title}</strong>
                    <small>{row.slug}@v{row.version}</small>
                    <p>{row.body.slice(0, 280)}{row.body.length > 280 ? "…" : ""}</p>
                  </li>
                ))}
              </ul>
            ) : <p>No approved knowledge versions yet.</p>}
          </section>

          {canReviewKnowledge && (
            <section className="bk-result-items">
              <h4>Proposed knowledge (review queue)</h4>
              {proposed.length ? (
                <ul className="bk-command-list">
                  {proposed.map((row) => (
                    <li key={row.id}>
                      <strong>{row.title}</strong>
                      <small>{row.slug}@v{row.version} · by {row.proposed_by || "unknown"}</small>
                      <p>{row.body.slice(0, 280)}{row.body.length > 280 ? "…" : ""}</p>
                      <div className="bk-command-actions">
                        <button
                          type="button"
                          className="bk-primary"
                          disabled={Boolean(reviewingId)}
                          onClick={() => void review(row.id, "approved")}
                        >
                          {reviewingId === row.id ? "Saving…" : "Approve"}
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(reviewingId)}
                          onClick={() => void review(row.id, "rejected")}
                        >
                          Reject
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : <p>No proposals waiting for review.</p>}
            </section>
          )}

          {canReviewKnowledge && (
            <form className="bk-follow bk-result-items" onSubmit={(event) => void propose(event)}>
              <h4>Propose knowledge</h4>
              <p className="bk-muted">Proposals stay proposed until a staff review. They never auto-enter clinical prompts.</p>
              <label className="bk-field">Slug<input value={slug} maxLength={80} disabled={proposing} onChange={(event) => setSlug(event.target.value)} /></label>
              <label className="bk-field">Title<input value={title} maxLength={200} disabled={proposing} onChange={(event) => setTitle(event.target.value)} /></label>
              <label className="bk-field">Body<textarea value={body} maxLength={20000} disabled={proposing} onChange={(event) => setBody(event.target.value)} /></label>
              <button className="bk-primary" type="submit" disabled={proposing || !slug.trim() || !title.trim() || !body.trim()}>
                {proposing ? "Saving proposal…" : "Submit proposal"}
              </button>
            </form>
          )}
        </>
      )}
      {notice && <p className="bk-notice" role="status">{notice}</p>}
      {error && state === "ready" && <p className="bk-error" role="alert">{error}</p>}
    </section>
  );
}
