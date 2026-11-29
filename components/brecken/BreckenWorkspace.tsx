"use client";

import { useMemo, useRef, useState } from "react";
import { Camera, Clock3, History, ImagePlus, MessageCircle, Plus, Sparkles, Upload, Video } from "lucide-react";
import "./brecken.css";

type Result = { summary: string; observations: string[]; limitations: string[]; actions: string[]; urgency: "emergency" | "urgent" | "needs_attention" | "monitor" | "unable_to_assess"; followUp: string };

export function BreckenWorkspace() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [concern, setConcern] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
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
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Brecken could not complete the assessment."); }
    finally { setBusy(false); }
  }

  return <main className="brecken-workspace">
    <header className="brecken-hero">
      <img src="/assets/brecken/brecken-portrait.png" alt="Brecken, RuffOps' canine care intelligence guide" />
      <div><p className="brecken-eyebrow">Powered by RuffOps</p><h2>Brecken</h2><p className="brecken-subtitle">Canine Care Intelligence</p></div>
      <div className="brecken-welcome"><Sparkles aria-hidden /><div><strong>Hey there! I’m Brecken.</strong><p>Share what you’re noticing. I’ll separate observations, uncertainty, and sensible next steps.</p></div></div>
    </header>
    <nav className="brecken-tabs" aria-label="Brecken workspace">
      <button className="is-active"><Camera aria-hidden /> Scan &amp; Analyze</button><button onClick={() => { setFile(null); setConcern(""); setResult(null); }}><Plus aria-hidden /> New Assessment</button><button disabled title="Assessment history requires the approved persistence migration"><History aria-hidden /> Assessment History</button><button disabled title="Comparison requires saved assessments"><Clock3 aria-hidden /> Compare Progress</button>
    </nav>
    <div className="brecken-grid">
      <section className="brecken-card brecken-input"><h3>Start a Brecken Scan</h3><button className="brecken-drop" onClick={() => input.current?.click()}><Upload aria-hidden /><strong>{file ? file.name : "Drop a photo or video here"}</strong><span>or choose an option below</span></button>
        <input ref={input} className="sr-only" type="file" accept="image/*,video/*" capture="environment" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setResult(null); }} />
        <div className="brecken-media-actions"><button onClick={() => input.current?.click()}><Camera aria-hidden /> Take Photo</button><button onClick={() => input.current?.click()}><Video aria-hidden /> Record Video</button><button onClick={() => input.current?.click()}><ImagePlus aria-hidden /> Upload Media</button></div>
        <label>Tell Brecken what’s going on<textarea value={concern} maxLength={2000} onChange={(event) => setConcern(event.target.value)} placeholder="Describe what you observed, when it began, and anything that changed." /></label>
        <button className="brecken-primary" disabled={busy || (!file && !concern.trim())} onClick={() => void analyze()}>{busy ? "Analyzing…" : "Analyze with Brecken"}</button>
        <p className="brecken-note">Observational guidance only — not a veterinary diagnosis. Do not delay emergency veterinary care to upload media.</p>{error ? <p role="alert" className="brecken-error">{error}</p> : null}
      </section>
      <section className="brecken-card brecken-viewer"><div className="brecken-viewer-title"><img src="/assets/brecken/brecken-avatar.png" alt="" /><div><strong>Assessment media</strong><span>Evidence is shown only when submitted.</span></div></div>{preview ? file?.type.startsWith("video/") ? <video src={preview} controls playsInline /> : <img src={preview} alt="Submitted assessment media" /> : <div className="brecken-empty"><ImagePlus aria-hidden /><p>No media selected</p><span>A text-only concern is welcome.</span></div>}<div className="brecken-urgency" data-level={result?.urgency ?? "unable_to_assess"}>Urgency: {(result?.urgency ?? "unable_to_assess").replaceAll("_", " ")}</div></section>
      <section className="brecken-card brecken-results" aria-live="polite"><div className="brecken-results-title"><MessageCircle aria-hidden /><h3>Brecken’s Assessment</h3></div>{result ? <><p className="brecken-summary">{result.summary}</p><ResultSection title="What I’m seeing" items={result.observations} /><ResultSection title="What I can’t determine" items={result.limitations} /><ResultSection title="Recommended next steps" items={result.actions} emphasis /><div className="brecken-follow"><strong>Follow-up question</strong><p>{result.followUp}</p></div></> : <p className="brecken-empty-copy">Findings will appear after Brecken completes a validated assessment.</p>}</section>
    </div>
  </main>;
}

function ResultSection({ title, items, emphasis = false }: { title: string; items: string[]; emphasis?: boolean }) { return <section className={emphasis ? "brecken-result-section emphasis" : "brecken-result-section"}><h4>{title}</h4><ul>{items.map((item) => <li key={item}>{item}</li>)}</ul></section>; }
