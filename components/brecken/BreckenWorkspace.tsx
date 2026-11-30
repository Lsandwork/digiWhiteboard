"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, Clock3, History, ImagePlus, MessageCircle, Plus, Sparkles, Upload, Video } from "lucide-react";
import { buildBreckenComparisonGroups } from "@/lib/brecken/history";
import type { BreckenAssessmentSummary, BreckenConversationMessage } from "@/lib/brecken/types";
import "./brecken.css";
import "./brecken-history.css";

type Result = { id?: string; summary: string; observations: string[]; limitations: string[]; actions: string[]; urgency: "emergency" | "urgent" | "needs_attention" | "monitor" | "unable_to_assess"; followUp: string; dogExternalId?: string | null; dogName?: string | null; createdAt?: string; media?: Array<{ signedUrl: string | null; mimeType: string; originalFilename: string | null }>; messages?: BreckenConversationMessage[] };
// The history endpoint returns the complete server-side assessment summary. Keep
// this tied to its shared contract: comparison needs its persisted status and
// analysis mode as well as the user-visible result fields.
type Assessment = BreckenAssessmentSummary;

export function BreckenWorkspace() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [dogName, setDogName] = useState("");
  const [concern, setConcern] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [tab, setTab] = useState<"scan" | "history" | "compare">("scan");
  const [history, setHistory] = useState<Assessment[]>([]);
  const [followUp, setFollowUp] = useState("");
  const [followUpReply, setFollowUpReply] = useState("");
  const [comparisonKey, setComparisonKey] = useState("");
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  const comparisonGroups = useMemo(() => buildBreckenComparisonGroups(history), [history]);
  const comparison = comparisonGroups.find((group) => group.key === comparisonKey) ?? comparisonGroups[0] ?? null;

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  async function analyze() {
    if (busy || (!file && !concern.trim())) return;
    setBusy(true); setError(""); setResult(null);
    try {
      const body = new FormData(); body.set("concern", concern); body.set("dogName", dogName); if (file) body.set("media", file);
      const response = await fetch("/api/brecken/analyze", { method: "POST", body });
      const data = await response.json() as Result & { error?: string };
      if (!response.ok) throw new Error(data.error || "Brecken could not complete the assessment.");
      setResult(data);
      if (data.id) void loadHistory();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Brecken could not complete the assessment."); }
    finally { setBusy(false); }
  }
  async function loadHistory() {
    const response = await fetch("/api/brecken/assessments", { cache: "no-store" });
    const data = await response.json() as { assessments?: Assessment[] };
    if (response.ok) setHistory(data.assessments ?? []);
  }
  useEffect(() => { if (tab === "history" || tab === "compare") void loadHistory(); }, [tab]);
  async function openAssessment(id: string) {
    const response = await fetch(`/api/brecken/assessments/${id}`, { cache: "no-store" });
    const data = await response.json() as Assessment & { error?: string };
    if (!response.ok) { setError(data.error || "Unable to reopen assessment."); return; }
    setResult(data); setConcern(data.concern); setDogName(data.dogName ?? ""); setFile(null); setFollowUpReply(""); setTab("scan");
  }
  async function sendFollowUp() {
    if (!result?.id || !followUp.trim() || busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/brecken/assessments/${result.id}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: followUp }) });
      const data = await response.json() as { reply?: string; error?: string };
      if (!response.ok) throw new Error(data.error || "Unable to save follow-up.");
      setFollowUp("");
      if (result.id) await openAssessment(result.id);
      setFollowUpReply(data.reply ?? "");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save follow-up."); }
    finally { setBusy(false); }
  }

  return <main className="brecken-workspace">
    <header className="brecken-hero">
      <img src="/assets/brecken/brecken-portrait.png" alt="Brecken, RuffOps' canine care intelligence guide" />
      <div><p className="brecken-eyebrow">Powered by RuffOps</p><h2>Brecken</h2><p className="brecken-subtitle">Canine Care Intelligence</p></div>
      <div className="brecken-welcome"><Sparkles aria-hidden /><div><strong>Hey there! I’m Brecken.</strong><p>Share what you’re noticing. I’ll separate observations, uncertainty, and sensible next steps.</p></div></div>
    </header>
    <nav className="brecken-tabs" aria-label="Brecken workspace">
      <button className={tab === "scan" ? "is-active" : ""} onClick={() => setTab("scan")}><Camera aria-hidden /> Scan &amp; Analyze</button><button onClick={() => { setFile(null); setConcern(""); setDogName(""); setResult(null); setFollowUpReply(""); setTab("scan"); }}><Plus aria-hidden /> New Assessment</button><button className={tab === "history" ? "is-active" : ""} onClick={() => setTab("history")}><History aria-hidden /> Assessment History</button><button className={tab === "compare" ? "is-active" : ""} onClick={() => setTab("compare")}><Clock3 aria-hidden /> Compare Progress</button>
    </nav>
    {tab === "history" ? <section className="brecken-card brecken-history"><h3>Assessment History</h3>{history.length ? <ul>{history.map((item) => <li key={item.id}><button onClick={() => void openAssessment(item.id)}><strong>{item.dogName || "Unassigned dog"}</strong><span>{new Date(item.createdAt).toLocaleString()} · {item.urgency.replaceAll("_", " ")}</span><p>{item.summary || item.concern || "Media-only assessment"}</p></button></li>)}</ul> : <p className="brecken-empty-copy">No saved assessments yet. Your assessments are visible only to your authenticated RuffOps account.</p>}</section> : null}
    {tab === "compare" ? <ComparisonPanel comparison={comparison} groups={comparisonGroups} selectedKey={comparisonKey} onSelect={setComparisonKey} /> : null}
    {tab === "scan" ? <>
    <div className="brecken-grid">
      <section className="brecken-card brecken-input"><h3>Start a Brecken Scan</h3><button className="brecken-drop" onClick={() => input.current?.click()}><Upload aria-hidden /><strong>{file ? file.name : "Drop a photo or video here"}</strong><span>or choose an option below</span></button>
        <input ref={input} className="sr-only" type="file" accept="image/*,video/*" capture="environment" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setResult(null); }} />
        <div className="brecken-media-actions"><button onClick={() => input.current?.click()}><Camera aria-hidden /> Take Photo</button><button onClick={() => input.current?.click()}><Video aria-hidden /> Record Video</button><button onClick={() => input.current?.click()}><ImagePlus aria-hidden /> Upload Media</button></div>
        <label>Dog name <input value={dogName} maxLength={160} onChange={(event) => setDogName(event.target.value)} placeholder="Optional — associates this assessment with its history" /></label>
        <label>Tell Brecken what’s going on<textarea value={concern} maxLength={2000} onChange={(event) => setConcern(event.target.value)} placeholder="Describe what you observed, when it began, and anything that changed." /></label>
        <button className="brecken-primary" disabled={busy || (!file && !concern.trim())} onClick={() => void analyze()}>{busy ? "Analyzing…" : "Analyze with Brecken"}</button>
        <p className="brecken-note">Observational guidance only — not a veterinary diagnosis. Do not delay emergency veterinary care to upload media.</p>{error ? <p role="alert" className="brecken-error">{error}</p> : null}
      </section>
      <section className="brecken-card brecken-viewer"><div className="brecken-viewer-title"><img src="/assets/brecken/brecken-avatar.png" alt="" /><div><strong>Assessment media</strong><span>Evidence is shown only when submitted.</span></div></div>{preview ? file?.type.startsWith("video/") ? <video src={preview} controls playsInline /> : <img src={preview} alt="Submitted assessment media" /> : result?.media?.[0]?.signedUrl ? result.media[0].mimeType.startsWith("video/") ? <video src={result.media[0].signedUrl} controls playsInline /> : <img src={result.media[0].signedUrl} alt="Submitted assessment media" /> : <div className="brecken-empty"><ImagePlus aria-hidden /><p>No media selected</p><span>A text-only concern is welcome.</span></div>}<div className="brecken-urgency" data-level={result?.urgency ?? "unable_to_assess"}>Urgency: {(result?.urgency ?? "unable_to_assess").replaceAll("_", " ")}</div></section>
      <section className="brecken-card brecken-results" aria-live="polite"><div className="brecken-results-title"><MessageCircle aria-hidden /><h3>Brecken’s Assessment</h3></div>{result ? <><p className="brecken-summary">{result.summary}</p><ResultSection title="What I’m seeing" items={result.observations} /><ResultSection title="What I can’t determine" items={result.limitations} /><ResultSection title="Recommended next steps" items={result.actions} emphasis /><Conversation messages={result.messages ?? []} /><div className="brecken-follow"><strong>Follow-up question</strong><p>{result.followUp}</p>{result.id ? <><textarea value={followUp} maxLength={2000} onChange={(event) => setFollowUp(event.target.value)} placeholder="Ask a follow-up question or add context." /><button onClick={() => void sendFollowUp()} disabled={busy || !followUp.trim()}>Ask Brecken</button>{followUpReply ? <p>{followUpReply}</p> : null}</> : null}</div></> : <p className="brecken-empty-copy">Findings will appear after Brecken completes a validated assessment.</p>}</section>
    </div>
    </> : null}
  </main>;
}

function ResultSection({ title, items, emphasis = false }: { title: string; items: string[]; emphasis?: boolean }) { return <section className={emphasis ? "brecken-result-section emphasis" : "brecken-result-section"}><h4>{title}</h4><ul>{items.map((item) => <li key={item}>{item}</li>)}</ul></section>; }

function Conversation({ messages }: { messages: BreckenConversationMessage[] }) {
  if (!messages.length) return null;
  return <section className="brecken-conversation"><h4>Conversation</h4>{messages.map((message) => <article key={message.id} data-author={message.authorType}><strong>{message.authorType === "brecken" ? "Brecken" : message.authorType === "reviewer" ? "Reviewer" : "You"}</strong><p>{message.content}</p></article>)}</section>;
}

function ComparisonPanel({ comparison, groups, selectedKey, onSelect }: { comparison: ReturnType<typeof buildBreckenComparisonGroups>[number] | null; groups: ReturnType<typeof buildBreckenComparisonGroups>; selectedKey: string; onSelect: (key: string) => void }) {
  if (!groups.length) return <section className="brecken-card brecken-compare"><h3>Compare Progress</h3><p className="brecken-empty-copy">Save two or more assessments under the same dog name to compare their recorded observations side by side. Brecken does not infer improvement or diagnosis from this view.</p></section>;
  const earlier = comparison!.assessments[0]!;
  const latest = comparison!.assessments.at(-1)!;
  return <section className="brecken-card brecken-compare"><div><h3>Compare Progress</h3><p className="brecken-empty-copy">Chronological record for the same dog in your authorized history.</p></div><label>Dog<select value={selectedKey || comparison!.key} onChange={(event) => onSelect(event.target.value)}>{groups.map((group) => <option key={group.key} value={group.key}>{group.label} · {group.assessments.length} assessments</option>)}</select></label><div className="brecken-compare-grid"><ComparisonRecord label="Earlier assessment" assessment={earlier} /><ComparisonRecord label="Latest assessment" assessment={latest} /></div></section>;
}

function ComparisonRecord({ label, assessment }: { label: string; assessment: Assessment }) {
  return <article className="brecken-compare-record"><span>{label} · {new Date(assessment.createdAt).toLocaleString()}</span><h4>{assessment.summary || "No summary recorded"}</h4><ResultSection title="Recorded observations" items={assessment.observations} /><ResultSection title="Limitations" items={assessment.limitations} /><ResultSection title="Actions" items={assessment.actions} /></article>;
}
