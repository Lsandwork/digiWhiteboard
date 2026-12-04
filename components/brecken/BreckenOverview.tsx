"use client";

import { AlertTriangle, ClipboardList, Clock3 } from "lucide-react";
import type { BreckenAssessmentSummary } from "@/lib/brecken/types";
import {
  activeConcerns,
  outstandingFollowUps,
  proactiveSignalText,
  processingAssessments,
  readRecordedOrchestration,
  recordedRecommendations,
  urgencyLabel
} from "./intelligence-view";

type HistoryState = "loading" | "ready" | "failed";

export function BreckenOverview({
  assessments,
  state,
  partial,
  onOpen,
  onRetry,
  onLoadOlder
}: {
  assessments: BreckenAssessmentSummary[];
  state: HistoryState;
  partial: boolean;
  onOpen: (id: string) => void;
  onRetry: () => void;
  onLoadOlder: () => void;
}) {
  const concerns = activeConcerns(assessments);
  const waiting = outstandingFollowUps(assessments);
  const processing = processingAssessments(assessments);
  const recommendations = recordedRecommendations(assessments);
  const signals = assessments.flatMap((item) => {
    const recorded = readRecordedOrchestration(item.orchestration);
    if (!recorded) return [];
    return recorded.proactive.map((signal) => ({ id: item.id, dogName: item.dogName, signal }));
  });
  const recent = assessments.slice(0, 5);
  const emergencies = concerns.filter((item) => item.urgency === "emergency");

  return <section className="bk-view" aria-labelledby="bk-overview-heading">
    <h3 id="bk-overview-heading"><ClipboardList />Intelligence overview</h3>
    <p className="bk-muted">Counts come from assessments this sign-in can load. Nothing here is estimated.</p>
    {state === "loading" && <p className="bk-empty" role="status">Loading authorized assessments…</p>}
    {state === "failed" && <p className="bk-error" role="alert">Active concerns are unavailable until assessments load. <button type="button" className="bk-link" onClick={onRetry}>Retry</button></p>}
    {state === "ready" && <>
      {partial && <p className="bk-notice">These counts use the assessments loaded so far. <button type="button" className="bk-link" onClick={onLoadOlder}>Load older assessments</button> before treating the list as complete.</p>}
      {emergencies.length > 0 && <div className="bk-emergency" role="alert">
        <strong>{emergencies.length === 1 ? "1 emergency assessment is in the loaded history." : `${emergencies.length} emergency assessments are in the loaded history.`}</strong>
        <p>Contact a veterinarian or the on-site lead now. Brecken is not a veterinarian and does not create an incident.</p>
        <ul>{emergencies.map((item) => <li key={item.id}><button type="button" onClick={() => onOpen(item.id)}>{item.dogName || "Unassigned dog"} — {item.summary || item.concern || "Open the assessment"}</button></li>)}</ul>
      </div>}
      <div className="bk-metrics">
        <article><span>Active concerns</span><strong>{concerns.length}</strong><small>Emergency, urgent, or needs attention</small></article>
        <article><span>Awaiting review</span><strong>{waiting.length}</strong><small>Attention assessments with no review yet</small></article>
        <article><span>Still processing</span><strong>{processing.length}</strong><small>Draft assessments in the loaded list</small></article>
      </div>
      <section className="bk-result-items">
        <h4><AlertTriangle />Active concerns</h4>
        {concerns.length ? <ul className="bk-plain-list">{concerns.map((item) => <li key={item.id}>
          <button type="button" onClick={() => onOpen(item.id)}>
            <strong>{item.dogName || "Unassigned dog"}</strong>
            <span className="bk-urgency" data-level={item.urgency}>{urgencyLabel(item.urgency)}</span>
            <small>{item.summary || item.concern || "No summary recorded"}</small>
          </button>
        </li>)}</ul> : <p>No emergency, urgent, or needs-attention assessments are in the loaded history.</p>}
      </section>
      <section className="bk-result-items">
        <h4><Clock3 />Recent assessments</h4>
        {recent.length ? <ul className="bk-plain-list">{recent.map((item) => <li key={item.id}>
          <button type="button" onClick={() => onOpen(item.id)}>
            <strong>{item.dogName || "Unassigned dog"}</strong>
            <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
            <small>{item.summary || item.concern || "No summary recorded"}</small>
          </button>
        </li>)}</ul> : <p>No saved assessments yet.</p>}
      </section>
      <section className="bk-result-items">
        <h4>Outstanding follow-ups</h4>
        <p className="bk-muted">These are attention-level assessments that are still analyzed and not reviewed. There is no separate task list.</p>
        {waiting.length ? <ul className="bk-plain-list">{waiting.map((item) => <li key={item.id}>
          <button type="button" onClick={() => onOpen(item.id)}>{item.dogName || "Unassigned dog"} · {urgencyLabel(item.urgency)} · {item.summary || item.concern || "Open assessment"}</button>
        </li>)}</ul> : <p>No unreviewed attention assessments are in the loaded history.</p>}
        {signals.length > 0 && <>
          <h4>Recorded proactive signals</h4>
          <ul>{signals.map((item) => <li key={`${item.id}:${item.signal.kind}:${item.signal.message}`}>
            <button type="button" className="bk-link" onClick={() => onOpen(item.id)}>{item.dogName || "Unassigned dog"}: {proactiveSignalText(item.signal)}</button>
          </li>)}</ul>
        </>}
        {recommendations.length > 0 && <>
          <h4>Recorded recommendations</h4>
          <ul>{recommendations.map((item) => <li key={`${item.assessmentId}:${item.action}`}>
            <button type="button" className="bk-link" onClick={() => onOpen(item.assessmentId)}>{item.dogName || "Unassigned dog"}: {item.action}</button>
          </li>)}</ul>
        </>}
      </section>
    </>}
  </section>;
}
