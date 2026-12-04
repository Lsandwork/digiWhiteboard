"use client";

import { useEffect, useState, type FormEvent } from "react";
import { BookOpen, Cpu } from "lucide-react";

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

type ModelRow = {
  id: string;
  multimodal: boolean;
  video: boolean;
  tiers: string[];
};

type LoadState = "loading" | "ready" | "failed";

async function readJson(response: Response) {
  return await response.json().catch(() => ({})) as Record<string, unknown> & { error?: string };
}

export function BreckenStatus() {
  const [knowledgeState, setKnowledgeState] = useState<LoadState>("loading");
  const [modelState, setModelState] = useState<LoadState>("loading");
  const [knowledgeError, setKnowledgeError] = useState("");
  const [modelError, setModelError] = useState("");
  const [knowledge, setKnowledge] = useState<KnowledgeRow[]>([]);
  const [proposed, setProposed] = useState<KnowledgeRow[]>([]);
  const [canReviewQueue, setCanReviewQueue] = useState(false);
  const [queueNote, setQueueNote] = useState("");
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [proposing, setProposing] = useState(false);
  const [proposalMessage, setProposalMessage] = useState("");
  const [proposalError, setProposalError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setKnowledgeState("loading");
      setModelState("loading");
    }, 0);
    async function load() {
      try {
        const [knowledgeResponse, modelResponse] = await Promise.all([
          fetch("/api/brecken/knowledge", { signal: controller.signal, cache: "no-store" }),
          fetch("/api/brecken/models", { signal: controller.signal, cache: "no-store" })
        ]);
        if (controller.signal.aborted) return;
        const knowledgePayload = await readJson(knowledgeResponse);
        const modelPayload = await readJson(modelResponse);
        if (!knowledgeResponse.ok) {
          setKnowledgeError(knowledgePayload.error || "Approved knowledge could not be loaded.");
          setKnowledgeState("failed");
        } else {
          const rows = Array.isArray(knowledgePayload.knowledge) ? knowledgePayload.knowledge as KnowledgeRow[] : [];
          setKnowledge(rows.filter((row) => row && typeof row.title === "string" && typeof row.status === "string" && row.status === "approved"));
          setKnowledgeState("ready");
          const proposedResponse = await fetch("/api/brecken/knowledge?status=proposed", { signal: controller.signal, cache: "no-store" });
          if (controller.signal.aborted) return;
          const proposedPayload = await readJson(proposedResponse);
          if (proposedResponse.status === 401 || proposedResponse.status === 403) {
            setProposed([]);
            setCanReviewQueue(false);
            setQueueNote("This sign-in cannot review knowledge proposals.");
          } else if (!proposedResponse.ok) {
            setProposed([]);
            setCanReviewQueue(false);
            setQueueNote(typeof proposedPayload.error === "string" ? proposedPayload.error : "The proposal queue could not be loaded.");
          } else {
            const queue = Array.isArray(proposedPayload.knowledge) ? proposedPayload.knowledge as KnowledgeRow[] : [];
            setProposed(queue.filter((row) => row && row.status === "proposed" && typeof row.title === "string"));
            setCanReviewQueue(true);
            setQueueNote("");
          }
        }
        if (!modelResponse.ok) {
          setModelError(modelPayload.error || "Model status could not be loaded.");
          setModelState("failed");
        } else {
          const rows = Array.isArray(modelPayload.models) ? modelPayload.models as ModelRow[] : [];
          setModels(rows.filter((row) => row && typeof row.id === "string"));
          setModelState("ready");
        }
      } catch {
        if (!controller.signal.aborted) {
          setKnowledgeError("Approved knowledge could not be loaded.");
          setModelError("Model status could not be loaded.");
          setKnowledgeState("failed");
          setModelState("failed");
        }
      }
    }
    void load();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [attempt]);

  async function propose(event: FormEvent) {
    event.preventDefault();
    if (proposing || !slug.trim() || !title.trim() || !body.trim()) return;
    setProposing(true);
    setProposalError("");
    setProposalMessage("");
    try {
      const response = await fetch("/api/brecken/knowledge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug: slug.trim(), title: title.trim(), body: body.trim() })
      });
      const payload = await readJson(response);
      if (!response.ok) throw new Error(payload.error || "The knowledge proposal was not stored.");
      const status = typeof payload.status === "string" ? payload.status : "proposed";
      setProposalMessage(`Stored with status “${status}”. It is not approved and is not added to the approved list.`);
      setSlug("");
      setTitle("");
      setBody("");
      setAttempt((value) => value + 1);
    } catch (cause) {
      setProposalError(cause instanceof Error ? cause.message : "The knowledge proposal was not stored.");
    } finally {
      setProposing(false);
    }
  }

  async function reviewProposal(id: string, decision: "approved" | "rejected") {
    if (reviewingId || !canReviewQueue) return;
    setReviewingId(id);
    setProposalError("");
    setProposalMessage("");
    try {
      const response = await fetch(`/api/brecken/knowledge/${encodeURIComponent(id)}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision })
      });
      const payload = await readJson(response);
      if (response.status === 401 || response.status === 403) {
        setCanReviewQueue(false);
        setProposed([]);
        setQueueNote("This sign-in cannot review knowledge proposals.");
        return;
      }
      if (!response.ok) throw new Error(payload.error || "The knowledge decision was not saved.");
      const status = typeof payload.status === "string" ? payload.status : decision;
      setProposalMessage(`Decision saved as “${status}”. The lists below were reloaded from the knowledge API.`);
      setAttempt((value) => value + 1);
    } catch (cause) {
      setProposalError(cause instanceof Error ? cause.message : "The knowledge decision was not saved.");
    } finally {
      setReviewingId(null);
    }
  }

  const approved = knowledge.filter((row) => row.status === "approved");
  const other = knowledge.filter((row) => row.status !== "approved");

  return <section className="bk-view" aria-labelledby="bk-status-heading">
    <h3 id="bk-status-heading"><BookOpen />Knowledge and status</h3>
    <section className="bk-result-items">
      <h4>Approved knowledge</h4>
      <p className="bk-muted">Only rows the knowledge API returns as approved are listed here.</p>
      {knowledgeState === "loading" && <p role="status">Loading approved knowledge…</p>}
      {knowledgeState === "failed" && <p className="bk-error" role="alert">{knowledgeError} <button type="button" className="bk-link" onClick={() => setAttempt((value) => value + 1)}>Retry</button></p>}
      {knowledgeState === "ready" && (approved.length ? <ul>{approved.map((row) => <li key={row.id}>
        <strong>{row.title}</strong>
        <small> {row.slug} · version {row.version} · {row.status}</small>
        <p>{row.body}</p>
      </li>)}</ul> : <p>No approved knowledge is on file.</p>)}
      {other.length > 0 && <div className="bk-notice"><strong>Not approved</strong><ul>{other.map((row) => <li key={row.id}>{row.title} · status {row.status}</li>)}</ul></div>}
    </section>

    <section className="bk-result-items" aria-label="Proposed knowledge">
      <h4>Proposed knowledge</h4>
      <p className="bk-muted">These rows are proposed. They are not approved and are not used as approved knowledge.</p>
      {queueNote && <p role="status">{queueNote}</p>}
      {canReviewQueue && (proposed.length ? <ul className="bk-command-list">{proposed.map((row) => <li key={row.id} data-status="proposed">
        <strong>{row.title}</strong>
        <small>{row.slug} · version {row.version} · proposed{row.proposed_by ? ` · ${row.proposed_by}` : ""}</small>
        <p>{row.body}</p>
        <div className="bk-command-actions">
          <button type="button" className="bk-primary" disabled={Boolean(reviewingId)} onClick={() => void reviewProposal(row.id, "approved")}>{reviewingId === row.id ? "Saving…" : "Approve"}</button>
          <button type="button" disabled={Boolean(reviewingId)} onClick={() => void reviewProposal(row.id, "rejected")}>Reject</button>
        </div>
      </li>)}</ul> : <p>No proposals are waiting.</p>)}
    </section>

    <form className="bk-follow bk-result-items" onSubmit={(event) => void propose(event)}>
      <h4>Propose a knowledge update</h4>
      <p className="bk-muted">This stores a proposal. It does not approve the text or change what Brecken is allowed to use.</p>
      <label className="bk-field">Slug<input value={slug} maxLength={80} disabled={proposing} onChange={(event) => setSlug(event.target.value)} /></label>
      <label className="bk-field">Title<input value={title} maxLength={200} disabled={proposing} onChange={(event) => setTitle(event.target.value)} /></label>
      <label className="bk-field">Body<textarea value={body} maxLength={20000} disabled={proposing} onChange={(event) => setBody(event.target.value)} /></label>
      <button className="bk-primary" type="submit" disabled={proposing || !slug.trim() || !title.trim() || !body.trim()}>{proposing ? "Saving proposal…" : "Save proposal"}</button>
      {proposalMessage && <p role="status" className="bk-notice">{proposalMessage}</p>}
      {proposalError && <p role="alert" className="bk-error">{proposalError}</p>}
    </form>

    <section className="bk-result-items">
      <h4><Cpu />Model integration</h4>
      {modelState === "loading" && <p role="status">Loading configured models…</p>}
      {modelState === "failed" && <p className="bk-error" role="alert">{modelError} <button type="button" className="bk-link" onClick={() => setAttempt((value) => value + 1)}>Retry</button></p>}
      {modelState === "ready" && (models.length ? <ul>{models.map((model) => <li key={model.id}>
        <strong>{model.id}</strong>
        <span> · photo {model.multimodal ? "supported" : "not supported"} · video {model.video ? "supported" : "not supported"}</span>
        {model.tiers?.length ? <small> · tiers {model.tiers.join(", ")}</small> : null}
      </li>)}</ul> : <p>No configured models were returned.</p>)}
      <p className="bk-muted">A route tier is shown on an assessment when that assessment response includes one.</p>
    </section>

    <section className="bk-result-items">
      <h4>Usage</h4>
      <p>Usage events are recorded by the assessment service. No authorized API returns usage counts, quotas, settings, or cost, so none are shown.</p>
    </section>

    <section className="bk-result-items">
      <h4>Capabilities and limits</h4>
      <ul>
        <li>
          The Profile tab loads Gingr-scoped body checks, labeled canine memory, verified staff feedback, and organization prior assessments when this ops dog is linked and you are authorized for that dog record.
        </li>
        <li>
          Track incidents and incident excerpts in assessments appear only when your sign-in has Track Incidents access (same permission and management-role rules as the admin Track Incidents panel). Dog profile access alone does not include incidents.
        </li>
        <li>Prior assessment lines and AI memory summaries are unverified model interpretations, not confirmed clinical findings.</li>
        <li>The assessment view shows fields stored on each assessment plus orchestration trace metadata; usage counts and cost are not returned by any authorized API.</li>
        <li>Audio upload is outside the supported media policy. There is no activity feed or training-history API.</li>
      </ul>
    </section>
  </section>;
}
