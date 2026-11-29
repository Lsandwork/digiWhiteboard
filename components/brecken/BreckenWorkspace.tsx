"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, Clock3, History, ImagePlus, MessageCircle, Plus, Sparkles, Upload, Video } from "lucide-react";
import "./brecken.css";
import "./brecken-history.css";

type Result = { id?: string; summary: string; observations: string[]; limitations: string[]; actions: string[]; urgency: "emergency" | "urgent" | "needs_attention" | "monitor" | "unable_to_assess"; followUp: string };
type Assessment = Result & { id: string; concern: string; dogName: string | null; createdAt: string; media: Array<{ signedUrl: string | null; mimeType: string; originalFilename: string | null }> };

export function BreckenWorkspace() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [concern, setConcern] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [tab, setTab] = useState<"scan" | "history">("scan");
  const [history, setHistory] = useState<Assessment[]>([]);
  const [followUp, setFollowUp] = useState("");
  const [followUpReply, setFollowUpReply] = useState("");
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);

  async function analyze() {
    if (busy || (!file && !concern.trim())) return;
    setBusy(true); setError(""); setResult(null);
    try {
      const body = new FormData(); body.set("concern", concern); if (file) body.set("media", file);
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
  useEffect(() => { if (tab === "history") void loadHistory(); }, [tab]);
  async function openAssessment(id: string) {
    const response = await fetch(`/api/brecken/assessments/${id}`, { cache: "no-store" });
    const data = await response.json() as Assessment & { error?: string };
    if (!response.ok) { setError(data.error || "Unable to reopen assessment."); return; }
    setResult(data); setConcern(data.concern); setFile(null); setFollowUpReply(""); setTab("scan");
  }
  async function sendFollowUp() {
    if (!result?.id || !followUp.trim() || busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/brecken/assessments/${result.id}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: followUp }) });
      const data = await response.json() as { reply?: string; error?: string };
      if (!response.ok) throw new Error(data.error || "Unable to save follow-up.");
      setFollowUpReply(data.reply ?? ""); setFollowUp("");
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
      <button className={tab === "scan" ? "is-active" : ""} onClick={() => setTab("scan")}><Camera aria-hidden /> Scan &amp; Analyze</button><button onClick={() => { setFile(null); setConcern(""); setResult(null); setFollowUpReply(""); setTab("scan"); }}><Plus aria-hidden /> New Assessment</button><button className={tab === "history" ? "is-active" : ""} onClick={() => setTab("history")}><History aria-hidden /> Assessment History</button><button disabled title="Compare Progress becomes available after at least two saved assessments for the same dog."><Clock3 aria-hidden /> Compare Progress</button>
    </nav>
    {tab === "history" ? <section className="brecken-card brecken-history"><h3>Assessment History</h3>{history.length ? <ul>{history.map((item) => <li key={item.id}><button onClick={() => void openAssessment(item.id)}><strong>{item.dogName || "Unassigned dog"}</strong><span>{new Date(item.createdAt).toLocaleString()} · {item.urgency.replaceAll("_", " ")}</span><p>{item.summary || item.concern || "Media-only assessment"}</p></button></li>)}</ul> : <p className="brecken-empty-copy">No saved assessments yet. Your assessments are visible only to your authenticated RuffOps account.</p>}</section> : null}
    {tab === "scan" ? <>
    <div className="brecken-grid">
      <section className="brecken-card brecken-input"><h3>Start a Brecken Scan</h3><button className="brecken-drop" onClick={() => input.current?.click()}><Upload aria-hidden /><strong>{file ? file.name : "Drop a photo or video here"}</strong><span>or choose an option below</span></button>
        <input ref={input} className="sr-only" type="file" accept="image/*,video/*" capture="environment" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setResult(null); }} />
        <div className="brecken-media-actions"><button onClick={() => input.current?.click()}><Camera aria-hidden /> Take Photo</button><button onClick={() => input.current?.click()}><Video aria-hidden /> Record Video</button><button onClick={() => input.current?.click()}><ImagePlus aria-hidden /> Upload Media</button></div>
        <label>Tell Brecken what’s going on<textarea value={concern} maxLength={2000} onChange={(event) => setConcern(event.target.value)} placeholder="Describe what you observed, when it began, and anything that changed." /></label>
        <button className="brecken-primary" disabled={busy || (!file && !concern.trim())} onClick={() => void analyze()}>{busy ? "Analyzing…" : "Analyze with Brecken"}</button>
        <p className="brecken-note">Observational guidance only — not a veterinary diagnosis. Do not delay emergency veterinary care to upload media.</p>{error ? <p role="alert" className="brecken-error">{error}</p> : null}
      </section>
      <section className="brecken-card brecken-viewer"><div className="brecken-viewer-title"><img src="/assets/brecken/brecken-avatar.png" alt="" /><div><strong>Assessment media</strong><span>Evidence is shown only when submitted.</span></div></div>{preview ? file?.type.startsWith("video/") ? <video src={preview} controls playsInline /> : <img src={preview} alt="Submitted assessment media" /> : <div className="brecken-empty"><ImagePlus aria-hidden /><p>No media selected</p><span>A text-only concern is welcome.</span></div>}<div className="brecken-urgency" data-level={result?.urgency ?? "unable_to_assess"}>Urgency: {(result?.urgency ?? "unable_to_assess").replaceAll("_", " ")}</div></section>
      <section className="brecken-card brecken-results" aria-live="polite"><div className="brecken-results-title"><MessageCircle aria-hidden /><h3>Brecken’s Assessment</h3></div>{result ? <><p className="brecken-summary">{result.summary}</p><ResultSection title="What I’m seeing" items={result.observations} /><ResultSection title="What I can’t determine" items={result.limitations} /><ResultSection title="Recommended next steps" items={result.actions} emphasis /><div className="brecken-follow"><strong>Follow-up question</strong><p>{result.followUp}</p>{result.id ? <><textarea value={followUp} maxLength={2000} onChange={(event) => setFollowUp(event.target.value)} placeholder="Ask a follow-up question or add context." /><button onClick={() => void sendFollowUp()} disabled={busy || !followUp.trim()}>Save follow-up</button>{followUpReply ? <p>{followUpReply}</p> : null}</> : null}</div></> : <p className="brecken-empty-copy">Findings will appear after Brecken completes a validated assessment.</p>}</section>
    </div>
    </> : null}
  </main>;
}

function ResultSection({ title, items, emphasis = false }: { title: string; items: string[]; emphasis?: boolean }) { return <section className={emphasis ? "brecken-result-section emphasis" : "brecken-result-section"}><h4>{title}</h4><ul>{items.map((item) => <li key={item}>{item}</li>)}</ul></section>; }
